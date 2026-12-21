'use strict';
(function () {
  const $ = (s) => document.querySelector(s),
    source = $('#source'),
    threading = $('#threading'),
    error = $('#error');
  const core = Weave.core,
    charts = Weave.charts;
  const { formatPattern } = core;
  let current = null,
    formalInput = null,
    projectName = '未命名專案',
    activeTitle = '',
    resizeTimer;
  let operationBusy = false,
    operationController = null;
  let cancelExcelDraftImport = () => {};
  const views = charts.createViews();

  const projectWindows = new Set();
  function rememberChartWindow(popup) {
    for (const old of projectWindows) if (old.closed) projectWindows.delete(old);
    projectWindows.add(popup);
  }
  const chartControls = charts.createControls({
    views,
    getCurrent: () => current,
    rememberWindow: rememberChartWindow,
    showError
  });

  function showError(message, target = error) {
    target.textContent = message;
    target.style.display = 'block';
    return null;
  }
  function hideError(target = error) {
    target.style.display = 'none';
  }

  // The coordinator owns the committed model. Core calculations never modify it.
  function inputSnapshot() {
    return { source: source.value, threading: threading.value, title: activeTitle };
  }

  const positionStatus = $('#formal-dimensions'),
    syncStatus = $('#formal-sync');
  let statusTimer;
  function updateFormalStatus() {
    clearTimeout(statusTimer);
    const inSync =
      current &&
      !importController.needsThreadCorrection() &&
      core.matchesModel(inputSnapshot(), current);
    syncStatus.textContent = current
      ? inSync
        ? '文字與紋版已同步'
        : '文字與紋版未同步'
      : '尚未產生紋版';
    syncStatus.dataset.state = current && !inSync ? 'pending' : '';
  }

  function showPosition(weft = '—', warp = '—', shaft = '—') {
    const label = `緯 ${weft} ／ 經 ${warp} ／ Shaft ${shaft}`;
    if (positionStatus.textContent !== label) positionStatus.textContent = label;
  }
  function bindPosition(canvas, readPosition) {
    const update = (event) => showPosition(...readPosition(event));
    canvas.addEventListener('pointermove', update);
    canvas.addEventListener('wheel', update);
    for (const event of ['pointerleave', 'pointercancel'])
      canvas.addEventListener(event, () => showPosition());
  }

  function confirmAction(message, title = '確認翻面') {
    const dialog = $('#operation-confirm');
    $('#confirm-title').textContent = title;
    $('#confirm-message').textContent = message;
    dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
      dialog.showModal();
    });
  }

  function lockInputs() {
    const elements = document.querySelectorAll('[data-lock-during-busy]:not([data-unlocked])');
    const previous = Array.from(elements).map((element) => [element, element.disabled]);
    previous.forEach(([element]) => (element.disabled = true));
    let locked = true;
    return () => {
      if (locked) {
        locked = false;
        previous.forEach(([element, disabled]) => (element.disabled = disabled));
      }
    };
  }

  function progressOptions(label) {
    return {
      signal: operationController.signal,
      onProgress: (percent) => {
        const box = $('#build-progress');
        box.classList.add('show');
        box.querySelector('progress').value = percent;
        box.querySelector('span').textContent = `${label} ${percent}%`;
      }
    };
  }

  async function runOperation(action = 'generate', { candidate, importJob, yarnUpdate } = {}) {
    if (operationBusy) return false;
    if (!importJob) importController.cancel('已開始處理紋版，先前辨識已取消。');
    operationBusy = true;
    operationController = importJob?.controller || new AbortController();
    const unlock = lockInputs(),
      original = inputSnapshot(),
      input = candidate || original;
    const errorTarget = workspace === 'drawing-panel' ? $('#drawing-error') : error;
    hideError(errorTarget);
    try {
      if (importJob) importController.assertCurrent(importJob);
      if (!candidate && action !== 'reorder' && importController.needsThreadCorrection()) {
        return showError('穿紗無法完整辨識，請修正穿紗後再產生。', errorTarget);
      }
      if (
        !candidate &&
        action !== 'reorder' &&
        importController.hasInvalidThread() &&
        !input.threading.trim()
      ) {
        if (!(await confirmAction('穿紗空白代表順穿，是否以順穿產生？', '確認穿紗'))) return false;
      }
      const unchanged = core.matchesModel(input, current);
      if (action === 'flip' && current && !unchanged) {
        if (!(await confirmAction('文字與目前實際紋版圖不同，是否依目前文字重新產生後翻面？')))
          return false;
      }
      let next = current;
      if (action === 'reorder') {
        if (!current) return showError('請先產生紋版圖。');
        const order = await charts.requestShaftOrder(current, !unchanged, views);
        if (!order) return false;
        next = await core.reorderModel(current, order, progressOptions('軸重排'));
      }
      if (action !== 'reorder' && (action !== 'flip' || !current || !unchanged)) {
        const prepared = core.prepareInput(
          input,
          unchanged && !importJob ? { shaftCount: current.n } : {}
        );
        if (!importJob?.word && prepared.cycle && prepared.rows.length !== prepared.cycle) {
          if (
            !(await confirmAction('紋版行數與標示幾緯一循環不同，是否繼續生成？', '確認循環資訊'))
          )
            return false;
        }
        next = await core.buildModel(prepared, progressOptions('建立紋版'));
      }
      if (action === 'flip') next = await core.flipModel(next, progressOptions('翻面'));
      if (operationController.signal.aborted) return false;
      const latest = inputSnapshot();
      if (importJob) importController.assertCurrent(importJob);
      if (
        latest.source !== original.source ||
        latest.threading !== original.threading ||
        latest.title !== original.title
      ) {
        return showError('處理期間輸入已變更，請重新產生或翻面。');
      }
      const committed =
        action === 'flip' || action === 'reorder'
          ? {
              ...input,
              source: formatPattern(next.rows, next.cycle),
              threading: next.thread.join('.')
            }
          : input;
      const chartState = charts.prepareRestore(next, views);
      let chartStarted = false,
        drawingRefreshStarted = false;
      try {
        yarnUpdate?.apply();
        chartStarted = true;
        charts.updateMain(next, views);
        chartControls.sync();
        if (yarnUpdate) {
          // Refresh derives button states from the new yarn data. Release the old snapshot first.
          unlock();
          yarnUpdate.refresh();
          drawingRefreshStarted = true;
          drawingController.refreshYarn();
        }
      } catch (error) {
        const restore = (step) => {
          try {
            step();
          } catch (rollbackError) {
            console.error(rollbackError);
          }
        };
        if (yarnUpdate) restore(() => yarnUpdate.rollback());
        if (chartStarted)
          restore(() => {
            chartState.rollback();
            chartControls.sync();
          });
        if (drawingRefreshStarted) restore(() => drawingController.refreshYarn());
        throw error;
      }
      if (candidate || action !== 'generate') writeInputs(committed);
      current = next;
      formalInput = inputSnapshot();
      updateFormalStatus();
      projectChanged('formal');
      projectChanged('inputs');
      if (yarnUpdate) {
        projectChanged('yarn');
        yarnUpdate.notify();
      }
      return true;
    } catch (e) {
      if (e.name !== 'AbortError') showError(e.message || '無法建立紋版。', errorTarget);
      return false;
    } finally {
      $('#build-progress').classList.remove('show');
      operationController = null;
      operationBusy = false;
      unlock();
      $('#reorder-shafts').disabled = !current;
    }
  }

  function render() {
    return runOperation('generate');
  }

  async function loadScript(url, name) {
    if (window[name]) return window[name];
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = ok;
      s.onerror = () => fail(new Error(`無法載入 ${name}`));
      document.head.append(s);
    });
    return window[name];
  }
  function writeInputs(input) {
    source.value = input.source;
    threading.value = input.threading;
    activeTitle = input.title;
  }

  async function copyGrid(event, data, type = null) {
    if (!data) return;
    const button = event.currentTarget;
    const cells = data.length * (data[0]?.length || 0);
    if (cells > 300000) return showError('資料量較大，為避免剪貼簿截斷，請使用「匯出完整 XLSX」。');
    const { html, plain } = Weave.excel.buildClipboardContent(data, type);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' })
        })
      ]);
      button.setAttribute('data-copied', '');
      button.title = '已完整複製';
    } catch (_) {
      showError('瀏覽器未允許寫入剪貼簿，請改用「匯出完整 XLSX」。');
    }
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.title = '複製到 Excel';
    }, 1600);
  }
  function exportXlsx(data, name, type = null) {
    if (!data) return;
    hideError();
    const blob = Weave.excel.buildXlsx(data, type);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.xlsx`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  let workspace = 'text-panel',
    fitOpenedCharts = false;
  const collapsedInputs = { 'text-panel': false, 'drawing-panel': false };
  let layoutTimer;
  // Height preferences belong to the current page, independently for each workspace.
  let yarnController = null;
  function createYarnDock() {
    const column = $('.workspace-column'),
      editor = $('#yarn-editor'),
      handle = $('#yarn-height-handle');
    const toggle = $('#yarn-toggle'),
      body = $('#yarn-body'),
      overview = $('#yarn-overview');
    const settings = { 'text-panel': { folded: true }, 'drawing-panel': { folded: true } };
    let state = settings[workspace],
      drag = null;
    function maximum() {
      return Math.max(
        155,
        Math.min(Math.floor(column.clientHeight * .6), column.clientHeight - 300)
      );
    }
    function height(value) {
      state.height = value;
      if (value === undefined) column.style.removeProperty('--dock-height');
      else column.style.setProperty('--dock-height', value + 'px');
      handle.setAttribute('aria-valuenow', String(editor.offsetHeight + handle.offsetHeight));
      handle.setAttribute('aria-valuemin', '155');
      handle.setAttribute('aria-valuemax', String(maximum()));
    }
    function limit(value) {
      height(Math.min(maximum(), Math.max(155, value)));
    }
    function finish(cancel) {
      if (!drag) return;
      const saved = drag;
      drag = null;
      if (cancel) height(saved.previous);
      handle.classList.remove('dragging');
      if (handle.hasPointerCapture(saved.id)) handle.releasePointerCapture(saved.id);
    }
    function show() {
      finish(true);
      state = settings[workspace];
      const folded = state.folded;
      column.classList.toggle('folded', folded);
      body.hidden = handle.hidden = folded;
      overview.hidden = !folded;
      toggle.setAttribute('aria-label', (toggle.title = folded ? '展開排列' : '收合排列'));
      toggle.setAttribute('aria-expanded', String(!folded));
      if (folded) yarnController?.refreshOverview();
      height(state.height === undefined ? undefined : Math.min(state.height, maximum()));
      editor.scrollTop = 0;
    }
    toggle.onclick = () => {
      state.manual = true;
      state.folded = !state.folded;
      show();
    };
    function arrangementChanged(hasCells) {
      const text = settings['text-panel'];
      const folded = !hasCells;
      if (text.manual || text.folded === folded) return;
      text.folded = folded;
      if (state === text) show();
    }
    handle.onpointerdown = (e) => {
      if (e.button !== 0 || drag) return;
      e.preventDefault();
      handle.focus({ preventScroll: true });
      drag = {
        id: e.pointerId,
        y: e.clientY,
        start: editor.offsetHeight + handle.offsetHeight,
        previous: state.height
      };
      handle.setPointerCapture(e.pointerId);
      handle.classList.add('dragging');
    };
    handle.onpointermove = (e) => {
      if (drag?.id === e.pointerId) limit(drag.start + drag.y - e.clientY);
    };
    handle.onpointerup = (e) => {
      if (drag?.id === e.pointerId) finish(false);
    };
    handle.onlostpointercapture = handle.onpointercancel = (e) => {
      if (drag?.id === e.pointerId) finish(true);
    };
    handle.ondblclick = () => height();
    handle.onkeydown = (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      limit(editor.offsetHeight + handle.offsetHeight + (e.key === 'ArrowUp' ? 20 : -20));
    };
    document.addEventListener('keydown', (e) => {
      if (drag && e.key === 'Escape') {
        e.preventDefault();
        finish(true);
      }
    });
    window.addEventListener('blur', () => finish(true));
    new ResizeObserver(() => {
      if (state.height !== undefined) limit(state.height);
    }).observe(column);
    show();
    return { show, arrangementChanged };
  }
  const yarnDock = createYarnDock();
  function updateInputLayout() {
    const collapsed = collapsedInputs[workspace];
    $('#app-main').classList.toggle('collapsed', collapsed);
    $('#input-panel').inert = collapsed;
    for (const button of document.querySelectorAll('[data-collapse-input]')) {
      const drawing = button.id === 'collapse-drawing-input';
      const home = $(drawing ? '.draft-heading' : '#text-panel h2');
      const target = collapsed ? '#app-main' : null;
      (target ? $(target) : home).append(button);
      button.setAttribute('aria-label', (button.title = collapsed ? '展開輸入區' : '收合輸入區'));
      button.setAttribute('aria-expanded', String(!collapsed));
      button.hidden = (button.id === 'collapse-drawing-input') !== (workspace === 'drawing-panel');
    }
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      if (workspace === 'drawing-panel') drawingController.resize();
      else
        for (const view of Object.values(views))
          if (view.canvas.clientWidth && view.canvas.clientHeight) view.fit();
    }, 220);
  }
  function resetResultScroll() {
    $('.result-panel').scrollTop = 0;
  }
  function switchWorkspace(id) {
    drawingController.leave();
    showPosition();
    workspace = id;
    yarnController?.setDrawing(id === 'drawing-panel');
    const draw = id === 'drawing-panel';
    for (const button of document.querySelectorAll('[data-tab]')) {
      const active = button.dataset.tab === id;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    $('#text-panel').hidden = draw;
    $('#drawing-input-panel').hidden = !draw;
    $('#result-content').hidden = draw;
    $('#drawing-panel').hidden = !draw;
    yarnDock.show();
    updateInputLayout();
    resetResultScroll();
    if (draw) drawingController.enter();
    else if (current)
      setTimeout(() => {
        if (workspace !== 'text-panel') return;
        const fit = fitOpenedCharts;
        fitOpenedCharts = false;
        for (const view of Object.values(views))
          if (view.canvas.clientWidth && view.canvas.clientHeight) fit ? view.fit() : view.resize();
      }, 0);
  }

  const yarnBridge = {
    thread: (axis, index) => yarnController?.thread(axis, index),
    edit: (axis, index) => yarnController?.editThread(axis, index),
    resize: (w, h) => {
      yarnController?.resize(w, h);
      projectChanged('yarn');
    },
    snapshot: () => yarnController?.snapshot(),
    restoreSize: (saved, w, h) => {
      yarnController?.restoreSize(saved, w, h);
      projectChanged('yarn');
    },
    hasOutside: (w, h) => yarnController?.hasOutside(w, h),
    prepareGenerate: () => yarnController?.prepareGenerate()
  };
  const drawingController = Weave.drawing.createController(document, {
    onProjectChange: () => projectChanged('drawing'),
    onReturnToTop: resetResultScroll,
    getCurrentMatrix: () => current?.actualMatrix || null,
    openPatternCheck: (data) => {
      const preview = charts.openPatternCheck(data);
      rememberChartWindow(preview.window);
      return preview;
    },
    yarn: yarnBridge,
    onExcelStart: () => importController.cancel('已開始讀取 Excel 草稿，先前辨識已取消。'),
    openExcelWorkbook: async (file) => {
      if (file.size > 50000000) throw Error('XLSX 檔案超過 50 MB 讀取上限。');
      const JSZip = await loadScript(
        'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
        'JSZip'
      );
      return Weave.excel.openWorkbook(await file.arrayBuffer(), JSZip);
    },
    isBusy: () => operationBusy || !!yarnController?.isBusy(),
    onComplete: async (output, transaction) => {
      if (operationBusy) return;
      const success = await runOperation('generate', {
        candidate: { ...output, title: '' },
        yarnUpdate: transaction
      });
      if (success) {
        fitOpenedCharts = true;
        switchWorkspace('text-panel');
      }
      return success;
    }
  });
  cancelExcelDraftImport = drawingController.cancelExcel;
  // Applied yarn data is separate from current and drawingController.
  yarnController = Weave.yarn.createController(document, {
    onArrangement: yarnDock.arrangementChanged,
    onProjectChange: () => projectChanged('yarn'),
    isBusy: () => operationBusy,
    onChange: ({ applied = false } = {}) => {
      projectChanged('yarn');
      drawingController.refreshYarn();
      if (applied && !operationBusy) chartControls.refreshYarnColors();
    },
    onApply: (detail) => {
      document.dispatchEvent(new CustomEvent('weave:yarn-applied', { detail }));
    }
  });
  Weave.yarnData = Object.freeze({
    getApplied: yarnController.getApplied,
    iterateApplied: yarnController.iterateApplied,
    expandApplied: yarnController.expandApplied,
    catalog: yarnController.catalog,
    pending: yarnController.pending
  });
  const projectParts = {
    name: () => projectName,
    inputs: inputSnapshot,
    formal: () => Weave.project.formalData(current, formalInput),
    drawing: () => drawingController.projectSnapshot(),
    yarn: () => yarnController.projectSnapshot()
  };
  const projectKeys = {};
  const pendingProjectParts = new Set();
  let projectBaseline = null,
    projectCheckTimer;
  function projectChanged(part) {
    pendingProjectParts.add(part);
    projectFiles?.watchChanges();
    clearTimeout(projectCheckTimer);
    projectCheckTimer = setTimeout(refreshProjectStatus, 100);
  }
  function captureProject() {
    const parts = Object.fromEntries(
      Object.entries(projectParts).map(([key, read]) => [key, read()])
    );
    const keys = Object.fromEntries(
      Object.entries(parts).map(([key, value]) => [key, Weave.project.contentKey(key, value)])
    );
    return { parts, keys };
  }
  function refreshProjectStatus() {
    clearTimeout(projectCheckTimer);
    for (const part of pendingProjectParts)
      projectKeys[part] = Weave.project.contentKey(part, projectParts[part]());
    pendingProjectParts.clear();
    const dirty =
      !projectBaseline ||
      Object.keys(projectParts).some((key) => projectKeys[key] !== projectBaseline[key]);
    $('#project-dirty').hidden = !dirty;
    projectFiles?.syncReminder();
    return dirty;
  }
  function setProjectBaseline(baseline, currentKeys) {
    Object.assign(projectKeys, currentKeys);
    pendingProjectParts.clear();
    projectBaseline = baseline;
    refreshProjectStatus();
  }

  let projectFiles;

  const projectNameInput = $('#project-name');
  function commitProjectName() {
    if (projectNameInput.value === projectName.replace(/[\r\n]/g, '')) return;
    const name = projectNameInput.value.trim();
    if (!name || Array.from(name).length > 120) {
      projectNameInput.value = projectName;
      Weave.help.project('專案名稱須為 1～120 個字元。', 'error');
      return;
    }
    projectName = name;
    projectNameInput.value = name;
    Weave.help.project('', 'error');
    projectChanged('name');
  }
  projectNameInput.addEventListener('change', commitProjectName);
  projectNameInput.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      commitProjectName();
      projectNameInput.blur();
    }
    if (event.key === 'Escape') {
      projectNameInput.value = projectName;
      projectNameInput.blur();
    }
  });
  document.addEventListener('input', (event) => {
    if (event.target.matches('#warp-count,#weft-count,[name="thread-mode"]'))
      projectChanged('drawing');
  });
  function replaceProject(next, isNew = false) {
    if (operationBusy || yarnController.isBusy()) throw Error('請先完成正在處理的紋版或紗線操作。');
    const steps = [
      yarnController.prepareRestore(next.yarn),
      drawingController.prepareRestore(next.drawing),
      charts.prepareRestore(next.model, views)
    ];
    const previous = { inputs: inputSnapshot(), current, formalInput, projectName };
    const started = [];
    let keys;
    try {
      for (const step of steps) {
        started.push(step);
        step.apply();
      }
      current = next.model;
      formalInput = next.formalInput;
      projectName = next.name;
      source.value = next.inputs.source;
      threading.value = next.inputs.threading;
      activeTitle = next.inputs.title;
      chartControls.sync();
      $('#reorder-shafts').disabled = !current;
      keys = captureProject().keys;
    } catch (error) {
      ({ current, formalInput, projectName } = previous);
      source.value = previous.inputs.source;
      threading.value = previous.inputs.threading;
      activeTitle = previous.inputs.title;
      for (const step of started.reverse()) {
        try {
          step.rollback();
        } catch (rollbackError) {
          console.error(rollbackError);
        }
      }
      chartControls.sync();
      $('#reorder-shafts').disabled = !current;
      throw error;
    }
    importController.resetForProject();
    drawingController.finishProjectRestore();
    for (const popup of projectWindows) if (!popup.closed) popup.close();
    projectWindows.clear();
    fitOpenedCharts = !!current && workspace === 'drawing-panel';
    hideError();
    projectNameInput.value = projectName;
    setProjectBaseline(isNew ? null : keys, keys);
    updateFormalStatus();
  }
  projectFiles = Weave.projectFile.create({
    commitProjectName,
    refreshProjectStatus,
    captureProject,
    setProjectBaseline,
    replaceProject,
    getFormal: () => ({ current, formalInput }),
    getName: () => projectName,
    isBusy: () => operationBusy || yarnController.isBusy()
  });
  Weave.demo.init(projectFiles.openDemo);
  const initialProject = captureProject().keys;
  setProjectBaseline(initialProject, initialProject);
  $('#reorder-shafts').onclick = () => runOperation('reorder');
  $('#draw').onclick = render;
  $('#flip').onclick = () => runOperation('flip');
  $('#cancel-build').onclick = () => operationController?.abort();
  document.querySelectorAll('[data-collapse-input]').forEach(
    (button) =>
      (button.onclick = () => {
        collapsedInputs[workspace] = !collapsedInputs[workspace];
        updateInputLayout();
      })
  );
  $('.tabs').onclick = (e) => {
    const b = e.target.closest('.tab');
    if (b) switchWorkspace(b.dataset.tab);
  };
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      Object.values(views).forEach((v) => v.resize());
      drawingController.resize();
    }, 120);
  });
  const importController = Weave.imports.createController(document, {
    getInput: inputSnapshot,
    writeInputs,
    loadScript,
    resetResultScroll,
    isBusy: () => operationBusy,
    getWorkspace: () => workspace,
    cancelExcelDraftImport: () => cancelExcelDraftImport(),
    generate: (candidate, job) => runOperation('generate', { candidate, importJob: job }),
    onInputsChanged: () => {
      updateFormalStatus();
      projectChanged('inputs');
    }
  });
  for (const [type, view] of Object.entries(views)) {
    bindPosition(view.canvas, (event) => {
      const cell = view.cellAtPointer(event);
      if (!cell) return [];
      const { row, col } = cell;
      if (type === 'shaft') return [row + 1, '—', view.order?.[col] ?? col + 1];
      return [row + 1, col + 1, current?.thread[col] ?? '—'];
    });
  }
  bindPosition($('#drawing-grid'), (event) => {
    const cell = drawingController.cellAtPointer(event);
    return cell ? [cell.r + 1, cell.c + 1] : [];
  });
  window.addEventListener('blur', () => showPosition());
  for (const input of [source, threading])
    input.addEventListener('input', () => {
      projectChanged('inputs');
      importController.cancel('輸入已變更，先前辨識已取消。');
      clearTimeout(statusTimer);
      statusTimer = setTimeout(updateFormalStatus, 120);
    });

  for (const type of ['front', 'back']) {
    $('#copy-' + type).onclick = (e) => copyGrid(e, current?.actualMatrix, type);
    $('#xlsx-' + type).onclick = () =>
      exportXlsx(current?.actualMatrix, type === 'front' ? '模擬圖－正面' : '模擬圖－背面', type);
  }
  $('#copy-actual').onclick = (e) => copyGrid(e, current?.actualMatrix);
  $('#copy-shaft').onclick = (e) => copyGrid(e, current?.shaftMatrix);
  $('#xlsx-actual').onclick = () => exportXlsx(current?.actualMatrix, '實際紋版圖');
  $('#xlsx-shaft').onclick = () => exportXlsx(current?.shaftMatrix, '原始紋版圖');
})();
