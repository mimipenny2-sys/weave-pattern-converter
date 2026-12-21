(function (root) {
  'use strict';

  function create({
    commitProjectName,
    refreshProjectStatus,
    captureProject,
    setProjectBaseline,
    replaceProject,
    getFormal,
    getName,
    isBusy
  }) {
    const $ = (selector) => document.querySelector(selector);
    const projectFile = $('#project-file'),
      nameInput = $('#project-name'),
      label = $('#current-file');
    const saveButton = $('#save-project'),
      saveAsButton = $('#save-project-as');
    const notify = (message, kind) => Weave.help.project(message, kind);
    const supported = () =>
      typeof root.showOpenFilePicker === 'function' &&
      typeof root.showSaveFilePicker === 'function' &&
      typeof root.FileSystemFileHandle?.prototype.createWritable === 'function';
    const types = [{ description: '紋版專案 JSON', accept: { 'application/json': ['.json'] } }];
    let request = 0,
      saving = false,
      binding = null;

    function bind(handle, bytes, projectName) {
      binding = handle ? { handle, bytes, projectName } : null;
      label.textContent = '目前檔案：' + (handle?.name || '未指定');
      label.title = label.textContent;
    }
    function needsReminder() {
      return (
        saving ||
        !$('#project-dirty').hidden ||
        nameInput.value !== getName().replace(/[\r\n]/g, '')
      );
    }
    function beforeLeave(event) {
      if (!saving) refreshProjectStatus();
      if (!needsReminder()) return;
      event.preventDefault();
      event.returnValue = true;
    }
    function watchChanges() {
      root.addEventListener('beforeunload', beforeLeave);
    }
    function syncReminder() {
      if (needsReminder()) watchChanges();
      else root.removeEventListener('beforeunload', beforeLeave);
    }
    nameInput.addEventListener('input', watchChanges);

    function confirmProjectReplacement(action) {
      commitProjectName();
      return (
        !refreshProjectStatus() ||
        root.confirm('目前有尚未儲存的變更。' + action + '將取代目前工作，是否繼續？')
      );
    }
    function checkBusy() {
      if (isBusy()) throw Error('請先完成正在處理的紋版或紗線操作。');
    }
    async function open(file, demo = false) {
      if (saving) return;
      const ticket = ++request;
      try {
        let handle = null;
        if (!file) {
          [handle] = await root.showOpenFilePicker({ types, multiple: false });
          file = await handle.getFile();
        }
        if (ticket !== request) return;
        notify('正在檢查專案檔…', 'busy');
        const next = await Weave.project.prepareOpen(file);
        const bytes = handle ? new Uint8Array(await file.arrayBuffer()) : null;
        if (ticket !== request) return;
        checkBusy();
        if (!confirmProjectReplacement(demo ? '載入範例' : '開啟其他專案')) {
          notify('已取消開啟專案。', 'brief');
          return;
        }
        replaceProject(next);
        bind(handle, bytes, next.name);
        notify(demo ? '已載入範例。' : '已開啟專案。', 'brief');
      } catch (error) {
        if (ticket !== request) return;
        if (error.name === 'AbortError') notify('已取消開啟專案。', 'brief');
        else notify('無法開啟專案。' + error.message, 'error');
      }
    }
    $('#open-project').onclick = () => {
      if (saving) return;
      if (supported()) return open();
      projectFile.click();
    };
    projectFile.onchange = () => {
      const file = projectFile.files[0];
      projectFile.value = '';
      if (file) return open(file);
    };
    $('#new-project').onclick = () => {
      if (saving) return;
      try {
        checkBusy();
        if (!confirmProjectReplacement('建立新專案')) {
          notify('已取消建立新專案。', 'brief');
          return;
        }
        replaceProject(Weave.project.emptyProject(), true);
        request++;
        bind(null);
        notify('已建立新專案。', 'brief');
      } catch (error) {
        notify('無法建立新專案。' + error.message, 'error');
      }
    };

    function download(filename, json) {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
      const link = document.createElement('a');
      try {
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
    }
    async function changed(handle, bytes) {
      const file = await handle.getFile();
      if (file.size !== bytes.length) return true;
      const actual = new Uint8Array(await file.arrayBuffer());
      return actual.some((value, i) => value !== bytes[i]);
    }
    async function save(asNew) {
      if (saving || (asNew ? saveAsButton : saveButton).disabled) return;
      saving = true;
      request++;
      watchChanges();
      let writing = false;
      try {
        commitProjectName();
        const { parts, keys } = captureProject();
        const { filename, json } = Weave.project.serialize({
          name: parts.name,
          inputs: parts.inputs,
          ...getFormal(),
          drawing: parts.drawing,
          yarn: parts.yarn
        });
        if (!supported()) {
          download(filename, json);
          notify('已觸發下載，請確認檔案已保存', 'brief');
          return;
        }
        const renamed = binding && parts.name !== binding.projectName;
        const handle =
          asNew || !binding || renamed
            ? await root.showSaveFilePicker({ types, suggestedName: filename })
            : binding.handle;
        writing = true;
        const same =
          binding && (handle === binding.handle || (await handle.isSameEntry(binding.handle)));
        const external = same && (await changed(handle, binding.bytes));
        const warning = external
          ? '原檔已被其他程式修改。確定要覆蓋目前磁碟上的檔案嗎？'
          : '將會覆蓋此檔案，是否確認？';
        if (same && (renamed || external) && !root.confirm(warning)) {
          notify('已取消覆蓋，原檔未變更。', 'brief');
          return;
        }
        const bytes = new TextEncoder().encode(json);
        const stream = await handle.createWritable();
        try {
          await stream.write(bytes);
          await stream.close();
        } catch (error) {
          try {
            await stream.abort();
          } catch {}
          throw error;
        }
        bind(handle, bytes, parts.name);
        setProjectBaseline(keys, captureProject().keys);
        notify('已儲存專案。', 'brief');
      } catch (error) {
        if (!writing && error.name === 'AbortError') notify('已取消儲存專案。', 'brief');
        else {
          const reason =
            {
              NotAllowedError: '檔案存取權限遭拒，請允許存取或另存新檔。',
              NotFoundError: '找不到原檔，請另存新檔。',
              NoModificationAllowedError: '檔案可能被占用或為唯讀，請關閉其他程式或另存新檔。'
            }[error.name] || error.message;
          notify((writing ? '無法儲存專案。' : '無法匯出專案。') + reason, 'error');
        }
      } finally {
        saving = false;
        refreshProjectStatus();
      }
    }
    saveButton.onclick = () => save(false);
    saveAsButton.onclick = () => save(true);
    document.addEventListener('keydown', (event) => {
      if (!event.ctrlKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's')
        return;
      event.preventDefault();
      if (!event.repeat && !event.isComposing) save(false);
    });
    return { watchChanges, syncReminder, openDemo: (file) => open(file, true) };
  }
  root.Weave.projectFile = Object.freeze({ create });
})(window);
