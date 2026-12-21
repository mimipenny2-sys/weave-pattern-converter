// Owns the editable draft and view state; never commits or mutates a formal model.
(function (root) {
  'use strict';
  const { matrix, clone, formatRows } = root.Weave.core;
  const YARN_LEFT = 110,
    YARN_FOOT = 58;
  const COLORS = { mark: '#1F2B3B', grid: '#C3CAD2', label: '#DDE2E7', text: '#2F3640' };

  // callbacks: getCurrentMatrix() -> read-only matrix|null, isBusy() -> boolean,
  // onComplete({source,threading}) -> Promise. No draft references cross this boundary.
  function createController(document, callbacks) {
    const notifyProject = () => callbacks.onProjectChange?.();
    const window = document.defaultView || root;
    const $ = (s) => document.querySelector(s);
    const drawing = {
      matrix: null,
      width: 0,
      height: 0,
      mode: 'toggle',
      undo: [],
      redo: [],
      painting: null,
      anchor: null,
      preview: [],
      pan: null,
      inspection: false,
      canvasLocked: false,
      pointer: null,
      marks: new Map(),
      markColor: '#ffff00',
      marksVisible: true,
      marking: null
    };
    function showError(message, target = $('#drawing-error')) {
      target.textContent = message;
      target.style.display = 'block';
      return null;
    }
    function hideError(target = $('#drawing-error')) {
      target.style.display = 'none';
    }

    // Color preference history is independent of draft data and edit undo/redo.
    function createColorPicker() {
      const presets = new Set(['#ffff00', '#ff0000', '#00aaff', '#00ff00']);
      const storageKey = 'weave.markColorHistory.v1';
      const panel = $('#mark-color-panel'),
        button = $('#custom-mark-color'),
        input = $('#mark-color');
      const sv = $('#mark-color-sv'),
        hue = $('#mark-color-hue'),
        sat = $('#mark-color-saturation'),
        value = $('#mark-color-value');
      let history = [],
        h = 60,
        s = 100,
        v = 100,
        drag = null;
      const normalize = (color) =>
        typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null;
      try {
        const saved = JSON.parse(window.localStorage.getItem(storageKey));
        if (Array.isArray(saved))
          history = [...new Set(saved.map(normalize).filter((c) => c && !presets.has(c)))].slice(
            0,
            8
          );
      } catch {} // Direct-file use and private browsing may deny local storage.
      function remember() {
        const color = drawing.markColor;
        if (presets.has(color)) return;
        history = [color, ...history.filter((c) => c !== color)].slice(0, 8);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(history));
        } catch {}
      }
      function sync() {
        $('#mark-color-preview').style.backgroundColor = drawing.markColor;
        button.title = '目前顏色 ' + drawing.markColor.toUpperCase();
        document
          .querySelectorAll('#mark-presets [data-color], #mark-color-history [data-color]')
          .forEach((b) =>
            b.setAttribute('aria-pressed', String(b.dataset.color === drawing.markColor))
          );
        input.value = drawing.markColor.toUpperCase();
        input.removeAttribute('aria-invalid');
        hue.value = h;
        sat.value = s;
        value.value = v;
        sv.style.background = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent),hsl(${h} 100% 50%)`;
        sv.firstElementChild.style.left = s + '%';
        sv.firstElementChild.style.top = 100 - v + '%';
      }
      function select(color) {
        color = normalize(color);
        if (!color) return false;
        drawing.markColor = color;
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255),
          max = Math.max(r, g, b),
          min = Math.min(r, g, b),
          delta = max - min;
        if (delta)
          h =
            ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) *
              60 +
              360) %
            360;
        s = max ? (delta / max) * 100 : 0;
        v = max * 100;
        sync();
        notifyProject();
        return true;
      }
      function fromHSV() {
        const saturation = s / 100,
          brightness = v / 100;
        const component = (n) => {
          const k = (n + h / 60) % 6;
          return Math.round(
            255 * brightness * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1)))
          )
            .toString(16)
            .padStart(2, '0');
        };
        drawing.markColor = '#' + component(5) + component(3) + component(1);
        sync();
        notifyProject();
      }
      function renderHistory() {
        const group = $('#mark-color-history');
        group.replaceChildren();
        for (const color of history) {
          const swatch = document.createElement('button');
          swatch.dataset.lockDuringBusy = '';
          swatch.type = 'button';
          swatch.className = 'color-swatch';
          swatch.dataset.color = color;
          swatch.style.setProperty('--swatch', color);
          swatch.title = color.toUpperCase();
          swatch.setAttribute('aria-label', '歷史用色 ' + color.toUpperCase());
          swatch.setAttribute('aria-pressed', String(color === drawing.markColor));
          group.append(swatch);
        }
        $('#mark-color-empty').hidden = history.length > 0;
      }
      function position() {
        if (panel.hidden) return;
        const anchor = button.getBoundingClientRect(),
          width = panel.offsetWidth,
          height = panel.offsetHeight;
        panel.style.left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)) + 'px';
        panel.style.top =
          Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - height - 8)) + 'px';
      }
      function stopDrag() {
        if (drag !== null && sv.hasPointerCapture?.(drag)) sv.releasePointerCapture(drag);
        drag = null;
      }
      function close(save = true) {
        if (panel.hidden) return;
        stopDrag();
        if (save) remember();
        sync();
        panel.hidden = true;
        button.setAttribute('aria-expanded', 'false');
      }
      button.onclick = () => {
        if (!panel.hidden) {
          close();
          return;
        }
        renderHistory();
        sync();
        panel.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        position();
        input.focus({ preventScroll: true });
      };
      $('#mark-presets').onclick = (e) => {
        const swatch = e.target.closest('[data-color]');
        if (swatch) {
          close();
          select(swatch.dataset.color);
        }
      };
      $('#mark-color-history').onclick = (e) => {
        const swatch = e.target.closest('[data-color]');
        if (!swatch) return;
        select(swatch.dataset.color);
        close();
        button.focus({ preventScroll: true });
      };
      input.oninput = () => {
        if (!select(input.value)) input.setAttribute('aria-invalid', 'true');
      };
      for (const control of [hue, sat, value])
        control.oninput = () => {
          h = +hue.value;
          s = +sat.value;
          v = +value.value;
          fromHSV();
        };
      function pick(e) {
        const box = sv.getBoundingClientRect();
        s = Math.max(0, Math.min(100, ((e.clientX - box.left) / box.width) * 100));
        v = Math.max(0, Math.min(100, 100 - ((e.clientY - box.top) / box.height) * 100));
        fromHSV();
      }
      sv.onpointerdown = (e) => {
        if (e.button !== 0 || drag !== null) return;
        e.preventDefault();
        drag = e.pointerId;
        sv.setPointerCapture(drag);
        pick(e);
      };
      sv.onpointermove = (e) => {
        if (e.pointerId === drag) pick(e);
      };
      sv.onpointerup = sv.onpointercancel = sv.onlostpointercapture = stopDrag;
      document.addEventListener('pointerdown', (e) => {
        if (!panel.contains(e.target) && !button.contains(e.target)) close();
      });
      document.addEventListener('focusin', (e) => {
        if (!panel.contains(e.target) && !button.contains(e.target)) close();
      });
      panel.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
          button.focus({ preventScroll: true });
        }
      });
      window.addEventListener('resize', position);
      window.addEventListener('scroll', position, true);
      window.addEventListener('blur', stopDrag);
      window.addEventListener('pagehide', close);
      sync();
      return { close, select };
    }
    const colorPicker = createColorPicker();

    // Each history entry owns one domain. Mark undo must never restore a matrix.
    function snapshot(kind) {
      const data = kind === 'marks' ? new Map(drawing.marks) : clone(drawing.matrix);
      const yarn = kind !== 'marks' ? callbacks.yarn?.snapshot?.() : undefined;
      const yarnWeight = yarn
        ? Object.values(yarn).reduce((sum, item) => sum + item.entries.length * 48, 0)
        : 0;
      const weight =
        (kind === 'marks'
          ? 32 + data.size * 64
          : 32 + data.reduce((sum, row) => sum + row.length, 0)) + yarnWeight;
      return {
        kind,
        data,
        weight,
        marks: kind === 'size' ? new Map(drawing.marks) : undefined,
        yarn
      };
    }
    function pushHistory(kind = 'organization') {
      cancelExcel();
      if (!drawing.matrix || (drawing.inspection && kind !== 'marks')) return;
      drawing.undo.push(snapshot(kind));
      drawing.redo = [];
      let weight = drawing.undo.reduce((sum, item) => sum + item.weight, 0);
      while (drawing.undo.length > 1 && weight > 32000000) weight -= drawing.undo.shift().weight;
      historyButtons();
    }
    function allowed(entry) {
      return !!entry && (!drawing.inspection || entry.kind === 'marks');
    }
    function historyButtons() {
      const busy = !!(drawing.painting || drawing.marking),
        blocked = [];
      for (const [id, stack, label] of [
        ['undo', drawing.undo, '復原'],
        ['redo', drawing.redo, '重做']
      ]) {
        const top = stack.at(-1),
          button = $('#' + id);
        button.disabled = busy || !allowed(top);
        const reason =
          drawing.inspection && top?.kind === 'organization'
            ? '退出檢查模式後可繼續' + label + '組織修改'
            : '';
        button.title = reason || (id === 'undo' ? '復原 (Ctrl+Z)' : '重做 (Ctrl+Y / Ctrl+Shift+Z)');
        if (reason) blocked.push(reason);
      }
      // Without a reserved blank row, defer hint reflow until the pointer gesture ends.
      if (!busy)
        $('#drawing-history-status').textContent = blocked.length
          ? '退出檢查模式後，可繼續復原／重做組織修改。'
          : '';
      $('#clear-marks').disabled = !drawing.marks.size || busy;
    }
    function historyStep(from, to) {
      cancelExcel();
      if (!drawing.matrix || !allowed(from.at(-1))) return;
      drawingView.finish();
      const entry = from.pop();
      to.push(snapshot(entry.kind));
      if (entry.kind === 'marks') drawing.marks = entry.data;
      else {
        const changed =
          drawing.height !== entry.data.length || drawing.width !== entry.data[0].length;
        if (entry.kind === 'size') drawing.marks = entry.marks;
        drawing.matrix = entry.data;
        drawing.height = drawing.matrix.length;
        drawing.width = drawing.matrix[0].length;
        if (changed) {
          syncSize();
          callbacks.yarn?.restoreSize?.(entry.yarn, drawing.width, drawing.height);
        }
      }
      drawing.anchor = null;
      drawing.preview = [];
      drawingView.draw();
      historyButtons();
      notifyProject();
    }
    function setInspection(enabled) {
      cancelExcel();
      drawingView.finish();
      drawing.inspection = enabled;
      drawing.anchor = null;
      drawing.preview = [];
      drawing.pointer = null;
      syncInspection();
      drawingView.draw();
      notifyProject();
    }
    function syncInspection() {
      const enabled = drawing.inspection;
      document
        .querySelectorAll(
          '#warp-count, #weft-count, #create-drawing, #load-current, #excel-paste, #choose-excel-file, .draw-tools [data-mode], #clear-all, #fill-all, [name="thread-mode"], #generate-text, #generate-compact'
        )
        .forEach((element) => (element.disabled = enabled));
      const button = $('#inspection-mode');
      button.textContent = enabled ? '退出檢查模式' : '開啟檢查模式';
      button.setAttribute('aria-pressed', String(enabled));
      $('#inspection-status').textContent = enabled ? '檢查模式' : '編輯模式';
      drawingView.canvas.style.cursor = enabled ? 'grab' : '';
      historyButtons();
    }
    class DrawingCanvas {
      constructor(canvas) {
        this.canvas = canvas;
        this.cell = 24;
        this.ox = 112;
        this.bottom = canvas.clientHeight - 64;
        this.bind();
        this.resize();
      }
      point(e) {
        const b = this.canvas.getBoundingClientRect();
        return { x: e.clientX - b.left, y: e.clientY - b.top };
      }
      cellAt(p) {
        if (!drawing.matrix) return null;
        if (p.x < 0 || p.y < 0 || p.x >= this.canvas.clientWidth || p.y >= this.canvas.clientHeight)
          return null;
        if (
          p.x < Math.max(YARN_LEFT, this.ox) ||
          p.y >= Math.min(this.canvas.clientHeight - YARN_FOOT, this.bottom)
        )
          return null;
        const c = Math.floor((p.x - this.ox) / this.cell),
          r = Math.floor((this.bottom - p.y) / this.cell);
        return c >= 0 && c < drawing.width && r >= 0 && r < drawing.height ? { r, c } : null;
      }
      bind() {
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        this.canvas.addEventListener(
          'wheel',
          (e) => {
            if (!drawing.matrix) return;
            e.preventDefault();
            const p = this.point(e),
              old = this.cell,
              next = Math.max(3, Math.min(80, old * (e.deltaY < 0 ? 1.16 : 1 / 1.16)));
            this.ox = p.x - ((p.x - this.ox) * next) / old;
            this.bottom = p.y + ((this.bottom - p.y) * next) / old;
            this.cell = next;
            this.fittedHeight = 0;
            drawing.pointer = p;
            this.draw();
          },
          { passive: false }
        );
        this.canvas.addEventListener('pointerdown', (e) => this.down(e));
        this.canvas.addEventListener('pointermove', (e) => this.move(e));
        this.canvas.addEventListener('pointerup', () => this.finish());
        this.canvas.addEventListener('pointercancel', () => {
          drawing.pointer = null;
          this.finish();
          this.draw();
        });
        this.canvas.addEventListener('lostpointercapture', () => this.finish());
        window.addEventListener('blur', () => {
          drawing.pointer = null;
          this.finish();
          this.draw();
        });
        this.canvas.addEventListener('pointerleave', () => {
          drawing.pointer = null;
          this.draw();
        });
        window.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            drawing.preview = [];
            drawing.anchor = null;
            this.draw();
          }
        });
      }
      resize() {
        const r = this.canvas.getBoundingClientRect(),
          d = window.devicePixelRatio || 1;
        this.canvas.width = Math.max(1, Math.round(r.width * d));
        this.canvas.height = Math.max(1, Math.round(r.height * d));
        const height = this.canvas.clientHeight;
        if (
          height &&
          this.fittedHeight &&
          (height !== this.fittedHeight || window.innerWidth !== this.fittedWidth) &&
          !this.canvas.parentElement.style.height &&
          !this.canvas.closest('.drawing-frame').style.width
        )
          this.fit();
        else this.draw();
      }
      fit() {
        if (!drawing.matrix) return;
        const W = this.canvas.clientWidth,
          H = this.canvas.clientHeight;
        if (!W || !H) return;
        this.fittedHeight = H;
        this.fittedWidth = window.innerWidth;
        this.cell = Math.max(4, Math.min(34, (W - 122) / drawing.width, (H - 74) / drawing.height));
        this.ox = 112 + (W - 122 - drawing.width * this.cell) / 2;
        this.bottom = H - 61 - (H - 74 - drawing.height * this.cell) / 2;
        this.draw();
      }
      down(e) {
        if (
          !drawing.matrix ||
          drawing.painting ||
          drawing.marking ||
          drawing.pan ||
          callbacks.isBusy()
        )
          return;
        drawing.pointer = this.point(e);
        const yarnHit = this.yarnAt(drawing.pointer);
        if (e.button === 0 && !e.altKey && yarnHit) {
          e.preventDefault();
          this.finish();
          void callbacks.yarn?.edit?.(yarnHit.axis, yarnHit.index);
          return;
        }
        const cell = this.cellAt(drawing.pointer);
        if (e.button === 1 || e.altKey || (drawing.inspection && e.button === 0)) {
          e.preventDefault();
          drawing.pan = { x: e.clientX, y: e.clientY, ox: this.ox, bottom: this.bottom };
          this.capture(e);
          this.draw();
          return;
        }
        // Right-button marking precedes Shift-line drawing and the inspection edit guard.
        if (e.button === 2 && cell) {
          e.preventDefault();
          drawing.anchor = null;
          drawing.preview = [];
          drawing.marking = {
            add: !drawing.marks.has(cell.r + ':' + cell.c),
            color: drawing.markColor,
            seen: new Set(),
            saved: false,
            last: drawing.pointer
          };
          this.mark(cell);
          this.capture(e);
          this.draw();
          return;
        }
        if (drawing.inspection || e.button !== 0 || !cell) {
          this.draw();
          return;
        }
        e.preventDefault();
        if (e.shiftKey && drawing.anchor) {
          const points = this.line(drawing.anchor, cell),
            value = drawing.mode === 'erase' ? 0 : 1;
          if (points.some((q) => drawing.matrix[q.r][q.c] !== value) || this.willExtend(cell)) {
            pushHistory();
            for (const q of points) drawing.matrix[q.r][q.c] = value;
            this.extend(cell);
            notifyProject();
          }
          drawing.anchor = cell;
          drawing.preview = [];
          this.draw();
          return;
        }
        const old = drawing.matrix[cell.r][cell.c],
          value = drawing.mode === 'paint' ? 1 : drawing.mode === 'erase' ? 0 : old ? 0 : 1;
        drawing.painting = { value, seen: new Set(), saved: false };
        this.paint(cell);
        drawing.anchor = cell;
        this.capture(e);
      }
      capture(e) {
        this.activePointer = e.pointerId;
        this.canvas.setPointerCapture?.(e.pointerId);
      }
      move(e) {
        drawing.pointer = this.point(e);
        const hit = this.yarnAt(drawing.pointer),
          info = hit ? callbacks.yarn?.thread?.(hit.axis, hit.index) : null;
        this.canvas.title = hit
          ? (hit.axis === 'warp' ? '經' : '緯') +
            '紗第 ' +
            (hit.index + 1) +
            ' 根：' +
            (info?.code || '未設定') +
            (info ? ' ' + info.color.toUpperCase() : '') +
            '（點擊修改）'
          : '';
        if (drawing.pan) {
          this.fittedHeight = 0;
          this.ox = drawing.pan.ox + e.clientX - drawing.pan.x;
          this.bottom = drawing.pan.bottom + e.clientY - drawing.pan.y;
          this.draw();
          return;
        }
        if (drawing.marking) {
          if (!(e.buttons & 2)) {
            this.finish();
            this.draw();
            return;
          }
          this.markPath(drawing.pointer);
          this.draw();
          return;
        }
        if (drawing.inspection) {
          this.draw();
          return;
        }
        const cell = this.cellAt(drawing.pointer);
        if (drawing.painting && cell) this.paint(cell);
        else if (e.shiftKey && drawing.anchor && cell) {
          drawing.preview = this.line(drawing.anchor, cell);
          this.draw();
        } else if (drawing.preview.length) {
          drawing.preview = [];
          this.draw();
        }
      }
      finish() {
        if (drawing.painting?.saved || drawing.marking?.saved) notifyProject();
        drawing.painting = null;
        drawing.marking = null;
        drawing.pan = null;
        const pointer = this.activePointer;
        this.activePointer = null;
        if (pointer != null && this.canvas.hasPointerCapture?.(pointer))
          this.canvas.releasePointerCapture(pointer);
        historyButtons();
      }
      mark(cell) {
        const gesture = drawing.marking,
          key = cell.r + ':' + cell.c;
        if (!gesture || gesture.seen.has(key)) return;
        gesture.seen.add(key);
        if (gesture.add === drawing.marks.has(key)) return;
        if (!gesture.saved) {
          pushHistory('marks');
          gesture.saved = true;
        }
        if (gesture.add) drawing.marks.set(key, gesture.color);
        else drawing.marks.delete(key);
      }
      markPath(point) {
        const gesture = drawing.marking,
          start = gesture.last;
        // Sample the unsnapped pointer segment so fast drags do not skip intermediate cells.
        const steps = Math.max(
          1,
          Math.ceil(
            (Math.max(Math.abs(point.x - start.x), Math.abs(point.y - start.y)) * 2) / this.cell
          )
        );
        for (let i = 1; i <= steps; i++) {
          const cell = this.cellAt({
            x: start.x + ((point.x - start.x) * i) / steps,
            y: start.y + ((point.y - start.y) * i) / steps
          });
          if (cell) this.mark(cell);
        }
        gesture.last = point;
      }
      willExtend(cell) {
        return (
          !drawing.canvasLocked && (cell.c >= drawing.width - 2 || cell.r >= drawing.height - 2)
        );
      }
      paint(cell) {
        if (drawing.inspection) return;
        const gesture = drawing.painting,
          key = cell.r + ':' + cell.c;
        if (gesture.seen.has(key)) return;
        gesture.seen.add(key);
        if (drawing.matrix[cell.r][cell.c] !== gesture.value || this.willExtend(cell)) {
          if (!gesture.saved) {
            pushHistory();
            gesture.saved = true;
          }
          drawing.matrix[cell.r][cell.c] = gesture.value;
          this.extend(cell);
        }
        this.draw();
      }
      extend(cell) {
        if (!this.willExtend(cell)) return;
        const dc = cell.c >= drawing.width - 2 ? 16 : 0,
          dr = cell.r >= drawing.height - 2 ? 16 : 0;
        if (dc) {
          drawing.matrix = drawing.matrix.map((row) => {
            const n = new Uint8Array(drawing.width + dc);
            n.set(row);
            return n;
          });
          drawing.width += dc;
          $('#warp-count').value = drawing.width;
        }
        if (dr) {
          for (let i = 0; i < dr; i++) drawing.matrix.push(new Uint8Array(drawing.width));
          drawing.height += dr;
          $('#weft-count').value = drawing.height;
        }
        if (dc || dr) callbacks.yarn?.resize?.(drawing.width, drawing.height);
      }
      line(a, b) {
        let dx = b.c - a.c,
          dy = b.r - a.r,
          ax = Math.abs(dx),
          ay = Math.abs(dy);
        if (ax > ay * 2) dy = 0;
        else if (ay > ax * 2) dx = 0;
        else {
          const n = Math.max(ax, ay);
          dx = Math.sign(dx) * n;
          dy = Math.sign(dy) * n;
        }
        const steps = Math.max(Math.abs(dx), Math.abs(dy)),
          out = [];
        for (let i = 0; i <= steps; i++) {
          const c = a.c + (steps ? Math.round((dx * i) / steps) : 0),
            r = a.r + (steps ? Math.round((dy * i) / steps) : 0);
          if (r >= 0 && r < drawing.height && c >= 0 && c < drawing.width) out.push({ r, c });
        }
        return out;
      }
      yarnAt(p) {
        if (!drawing.matrix) return null;
        const left = Math.max(YARN_LEFT, this.ox),
          bottom = Math.min(this.canvas.clientHeight - YARN_FOOT, this.bottom),
          s = this.cell;
        if (p.x < 0 || p.y < 0 || p.x >= this.canvas.clientWidth || p.y >= this.canvas.clientHeight)
          return null;
        if (p.x >= left - 110 && p.x < left - 46 && p.y < bottom) {
          const r = Math.floor((this.bottom - p.y) / s);
          if (r >= 0 && r < drawing.height) return { axis: 'weft', index: r };
        }
        if (p.x >= left && p.y >= bottom + 26 && p.y < bottom + 58) {
          const c = Math.floor((p.x - this.ox) / s);
          if (c >= 0 && c < drawing.width) return { axis: 'warp', index: c };
        }
        return null;
      }
      drawYarn(ctx, W, H, left, bottom, c0, c1, r0, r1) {
        const s = this.cell;
        function box(axis, index, x, y, w, h) {
          const info = callbacks.yarn?.thread?.(axis, index),
            background = info?.color || '#e3e7ef';
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          ctx.fillStyle = background;
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.fill();
          ctx.strokeStyle = '#9ca9be';
          ctx.lineWidth = 1;
          ctx.stroke();
          if (w >= 12 && h >= 10) {
            const rgb = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
            ctx.fillStyle =
              rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114 > 145 ? '#172033' : '#ffffff';
            ctx.font = Math.min(12, h - 2) + 'px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            let label = info?.code || '—';
            const max = Math.max(0, w - 4);
            if (ctx.measureText(label).width > max) {
              let lo = 0,
                hi = label.length;
              while (lo < hi) {
                const m = Math.ceil((lo + hi) / 2);
                if (ctx.measureText(label.slice(0, m) + '…').width <= max) lo = m;
                else hi = m - 1;
              }
              label = label.slice(0, lo) + '…';
            }
            ctx.fillText(label, x + w / 2, y + h / 2);
          }
          ctx.restore();
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.clip();
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, Math.max(0, bottom));
        ctx.clip();
        for (let r = r0; r < r1; r++) box('weft', r, left - 110, this.bottom - (r + 1) * s, 64, s);
        ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, bottom + 26, Math.max(0, W - left), 32);
        ctx.clip();
        for (let c = c0; c < c1; c++) box('warp', c, this.ox + c * s, bottom + 26, s, 32);
        ctx.restore();
        ctx.restore();
      }

      draw() {
        const ctx = this.canvas.getContext('2d'),
          d = window.devicePixelRatio || 1,
          W = this.canvas.width / d,
          H = this.canvas.height / d;
        ctx.setTransform(d, 0, 0, d, 0, 0);
        ctx.clearRect(0, 0, W, H);
        if (!drawing.matrix) return;
        const s = this.cell,
          gridLeft = Math.max(YARN_LEFT, this.ox),
          gridBottom = Math.min(H - YARN_FOOT, this.bottom),
          c0 = Math.max(0, Math.floor((gridLeft - this.ox) / s)),
          c1 = Math.min(drawing.width, Math.ceil((W - this.ox) / s)),
          r0 = Math.max(0, Math.floor((this.bottom - gridBottom) / s)),
          r1 = Math.min(drawing.height, Math.ceil(this.bottom / s));
        ctx.save();
        ctx.beginPath();
        ctx.rect(gridLeft, 0, Math.max(0, W - gridLeft), Math.max(0, gridBottom));
        ctx.clip();
        for (let r = r0; r < r1; r++)
          for (let c = c0; c < c1; c++) {
            const x = this.ox + c * s,
              y = this.bottom - (r + 1) * s;
            ctx.fillStyle = drawing.matrix[r][c] ? COLORS.mark : '#fff';
            ctx.fillRect(x, y, s, s);
            if (s >= 4) {
              ctx.strokeStyle = COLORS.grid;
              ctx.strokeRect(x, y, s, s);
            }
          }
        ctx.fillStyle = 'rgba(36,87,214,.35)';
        for (const q of drawing.preview)
          ctx.fillRect(this.ox + q.c * s, this.bottom - (q.r + 1) * s, s, s); // The crosshair is a view overlay, never a matrix value or undo entry.
        if (drawing.inspection && drawing.pointer) {
          const q = this.cellAt(drawing.pointer);
          if (q) {
            const x = this.ox + q.c * s,
              y = this.bottom - (q.r + 1) * s;
            ctx.fillStyle = 'rgba(255,190,0,.24)';
            ctx.fillRect(this.ox, y, drawing.width * s, s);
            ctx.fillRect(x, this.bottom - drawing.height * s, s, (drawing.height - q.r - 1) * s);
            ctx.fillRect(x, y + s, s, q.r * s);
          }
        }
        // Draw reminders last, inside each cell, so crosshair overlays cannot hide them.
        if (drawing.marksVisible) {
          ctx.save();
          ctx.lineWidth = Math.min(3, Math.max(1, s / 5));
          const inset = ctx.lineWidth / 2;
          for (let r = r0; r < r1; r++)
            for (let c = c0; c < c1; c++) {
              const color = drawing.marks.get(r + ':' + c);
              if (!color) continue;
              ctx.strokeStyle = color;
              ctx.strokeRect(
                this.ox + c * s + inset,
                this.bottom - (r + 1) * s + inset,
                s - 2 * inset,
                s - 2 * inset
              );
            }
          ctx.restore();
        }
        ctx.restore();
        ctx.fillStyle = COLORS.label;
        ctx.fillRect(gridLeft - 46, 0, 46, Math.max(0, gridBottom));
        ctx.fillRect(gridLeft - 46, gridBottom, Math.max(0, W - gridLeft + 46), 26);
        ctx.fillStyle = COLORS.text;
        ctx.font = '11px sans-serif';
        const rowStep = root.Weave.charts.axisLabelLayout(ctx, s, r1);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let r = r0; r < r1; r += rowStep)
          ctx.fillText(r + 1, gridLeft - 5, this.bottom - (r + .5) * s);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        root.Weave.charts.columnLabels(ctx, {
          pitch: s,
          start: c0,
          end: c1,
          origin: this.ox,
          y: gridBottom + 5,
          valueAt: (column) => column + 1,
          drawText: (text, x, y) => ctx.fillText(text, x, y)
        });
        this.drawYarn(ctx, W, H, gridLeft, gridBottom, c0, c1, r0, r1);
      }
    }
    let excelSerial = 0,
      excelJob = null;
    function cancelExcel() {
      excelSerial++;
      excelJob = null;
      $('#excel-sheet-choice').hidden = true;
      root.Weave.notices.update($('#excel-import-status'), '');
      $('#excel-import-cancel').hidden = true;
      $('#excel-sheets').replaceChildren();
    }
    function excelAllowed() {
      if (drawing.inspection) {
        showError('請先退出檢查模式，再貼上或讀取 Excel 組織。');
        return false;
      }
      if (callbacks.isBusy()) {
        showError('目前正在處理紋版，請稍後再讀取 Excel 組織。');
        return false;
      }
      return true;
    }
    function replaceDraft(data) {
      if (!excelAllowed()) return false;
      root.Weave.excel.validate(data);
      createDrawing(data[0].length, data.length, data);
      $('#warp-count').value = data[0].length;
      $('#weft-count').value = data.length;
      root.Weave.notices.update($('#excel-import-status'), '已取代繪製草稿；尚未更新正式紋版。');
      return true;
    }
    function pasteExcel(event) {
      event.preventDefault();
      if (!excelAllowed()) return;
      callbacks.onExcelStart();
      try {
        const data = root.Weave.excel.parseHtml(event.clipboardData?.getData('text/html') || '');
        replaceDraft(data);
      } catch (error) {
        showError(error.message);
      }
    }
    $('#excel-paste').addEventListener('paste', pasteExcel);
    $('#drawing-grid').addEventListener('paste', pasteExcel);
    $('#drawing-grid').addEventListener('pointerdown', () =>
      $('#drawing-grid').focus({ preventScroll: true })
    );
    $('#excel-import-cancel').onclick = () => {
      cancelExcel();
      root.Weave.notices.update($('#excel-import-status'), '已取消 Excel 讀取，草稿保持原狀。');
    };
    $('#choose-excel-file').onclick = () => {
      if (excelAllowed()) $('#excel-file').click();
    };
    async function applySheet(job, index) {
      if (!excelAllowed() || job !== excelJob) return;
      $('#excel-sheet-choice').hidden = true;
      root.Weave.notices.update($('#excel-import-status'), '正在解析工作表…', true);
      try {
        const data = await job.book.readSheet(index);
        if (job !== excelJob) return;
        if (!excelAllowed()) {
          cancelExcel();
          return;
        }
        replaceDraft(data);
      } catch (error) {
        if (job === excelJob) {
          cancelExcel();
          showError(error.message);
        }
      }
    }
    $('#excel-sheet-read').onclick = () => {
      if (excelJob) void applySheet(excelJob, +$('#excel-sheets').value);
    };
    $('#excel-file').onchange = async (event) => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file || !excelAllowed()) return;
      callbacks.onExcelStart();
      cancelExcel();
      hideError();
      const job = { id: excelSerial, book: null };
      excelJob = job;
      root.Weave.notices.update($('#excel-import-status'), '正在讀取 XLSX…', true);
      $('#excel-import-cancel').hidden = false;
      try {
        if (!/\.xlsx$/i.test(file.name)) throw Error('請選擇 .xlsx 檔案。');
        job.book = await callbacks.openExcelWorkbook(file);
        if (job !== excelJob) return;
        if (!excelAllowed()) {
          cancelExcel();
          return;
        }
        if (job.book.sheets.length === 1) {
          await applySheet(job, 0);
          return;
        }
        for (const [i, sheet] of job.book.sheets.entries()) {
          const option = document.createElement('option');
          option.value = i;
          option.textContent = sheet.name;
          $('#excel-sheets').append(option);
        }
        $('#excel-sheet-choice').hidden = false;
        root.Weave.notices.update(
          $('#excel-import-status'),
          '請選擇要讀取的工作表；尚未修改草稿。',
          true
        );
      } catch (error) {
        if (job === excelJob) {
          cancelExcel();
          showError(error.message || '無法讀取 XLSX 檔案。');
        }
      }
    };
    let drawingView,
      needsProjectFit = false;
    function createDrawing(w, h, data = null) {
      if (drawing.inspection) return;
      const target = $('#drawing-error');
      hideError(target);
      if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1)
        return showError('起始經數與緯數必須是大於 0 的整數。', target);
      const next = data ? clone(data) : matrix(h, w);
      cancelExcel();
      drawingView.finish();
      drawing.marks = new Map();
      drawing.pointer = null;
      drawing.width = w;
      drawing.height = h;
      drawing.matrix = next;
      drawing.undo = [];
      drawing.redo = [];
      drawing.anchor = null;
      drawing.preview = [];
      callbacks.yarn?.resize?.(w, h);
      historyButtons();
      $('#drawing-grid').nextElementSibling.hidden = true;
      drawingView.fit();
      notifyProject();
    }
    function syncSize() {
      $('#warp-count').value = drawing.width;
      $('#weft-count').value = drawing.height;
    }
    function applySize() {
      if (drawing.inspection || callbacks.isBusy()) return;
      const w = Number($('#warp-count').value),
        h = Number($('#weft-count').value);
      if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w * h > 4000000)
        return showError('經緯數必須是正整數，且畫布不得超過 4,000,000 格。');
      if (!drawing.matrix) {
        createDrawing(w, h);
        callbacks.onReturnToTop?.();
        return;
      }
      if (w === drawing.width && h === drawing.height) {
        callbacks.onReturnToTop?.();
        return;
      }
      const outside = (key) => {
        const [r, c] = key.split(':').map(Number);
        return r >= h || c >= w;
      };
      const loss =
        drawing.matrix.some((row, r) => row.some((v, c) => v && (r >= h || c >= w))) ||
        [...drawing.marks.keys()].some(outside) ||
        !!callbacks.yarn?.hasOutside?.(w, h);
      if (
        loss &&
        !window.confirm('調整畫布會裁掉右側或上方的組織點、提醒標記或單根紗線修改，是否繼續？')
      )
        return;
      const next = matrix(h, w);
      for (let r = 0; r < Math.min(h, drawing.height); r++)
        next[r].set(drawing.matrix[r].subarray(0, w));
      drawingView.finish();
      pushHistory('size');
      drawing.matrix = next;
      drawing.width = w;
      drawing.height = h;
      drawing.marks = new Map([...drawing.marks].filter(([key]) => !outside(key)));
      drawing.anchor = null;
      drawing.preview = [];
      drawing.pointer = null;
      syncSize();
      callbacks.yarn?.resize?.(w, h);
      hideError();
      drawingView.draw();
      historyButtons();
      notifyProject();
      callbacks.onReturnToTop?.();
    }
    function cropDrawing() {
      let minR = Infinity,
        maxR = -1,
        minC = Infinity,
        maxC = -1;
      for (let r = 0; r < drawing.height; r++)
        for (let c = 0; c < drawing.width; c++)
          if (drawing.matrix[r][c]) {
            minR = Math.min(minR, r);
            maxR = Math.max(maxR, r);
            minC = Math.min(minC, c);
            maxC = Math.max(maxC, c);
          }
      if (maxR < 0) return null;
      return Array.from({ length: maxR - minR + 1 }, (_, r) =>
        drawing.matrix[minR + r].slice(minC, maxC + 1)
      );
    }
    function drawingOutput(data, mode) {
      const h = data.length,
        w = data[0].length;
      if (mode === 'straight')
        return {
          thread: Array.from({ length: w }, (_, i) => i + 1),
          rows: Array.from({ length: h }, (_, r) =>
            Array.from(data[r], (v, c) => (v ? c + 1 : 0)).filter(Boolean)
          )
        };
      const { thread, representatives } = root.Weave.core.groupPatternColumns(data);
      return {
        thread,
        rows: Array.from({ length: h }, (_, r) =>
          representatives.flatMap((c, i) => (data[r][c] ? [i + 1] : []))
        )
      };
    }

    function leave() {
      cancelExcel();
      colorPicker.close();
      drawingView.finish();
      drawing.pointer = null;
      drawing.anchor = null;
      drawing.preview = [];
      drawingView.draw();
    }
    function enter() {
      if (!drawing.matrix) createDrawing(+$('#warp-count').value, +$('#weft-count').value);
      window.setTimeout(resize, 0);
    }
    drawingView = new DrawingCanvas($('#drawing-grid'));
    const lockButton = $('#canvas-lock');
    function syncCanvasLock() {
      lockButton.setAttribute('aria-pressed', String(drawing.canvasLocked));
      lockButton.title = drawing.canvasLocked ? '畫布已上鎖' : '畫布已解鎖';
    }
    lockButton.onclick = () => {
      if (callbacks.isBusy()) return;
      drawingView.finish();
      drawing.canvasLocked = !drawing.canvasLocked;
      syncCanvasLock();
      notifyProject();
    };

    const resizeHandle = $('#drawing-resize');
    const drawingFrame = resizeHandle.parentElement;
    const drawingViewport = drawingView.canvas.parentElement;
    let resizeGesture = null;
    function setViewportSize(width, height, dx, dy) {
      if (dx) {
        const available = drawingFrame.parentElement.clientWidth;
        const limit = Math.min(available, width + dx);
        drawingFrame.style.width = Math.max(Math.min(240, available), limit) + 'px';
      }
      if (dy) {
        drawingView.fittedHeight = 0;
        drawingViewport.style.height = Math.max(160, Math.min(1600, height + dy)) + 'px';
      }
    }
    resizeHandle.onpointerdown = (e) => {
      if (e.button !== 0 || resizeGesture) return;
      e.preventDefault();
      resizeHandle.focus({ preventScroll: true });
      resizeGesture = {
        fittedHeight: drawingView.fittedHeight,
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        width: drawingFrame.offsetWidth,
        height: drawingViewport.offsetHeight,
        originalWidth: drawingFrame.style.width,
        originalHeight: drawingViewport.style.height
      };
      resizeHandle.classList.add('dragging');
      resizeHandle.setPointerCapture(e.pointerId);
    };
    resizeHandle.onpointermove = (e) => {
      if (resizeGesture?.id !== e.pointerId) return;
      const { width, height, x, y } = resizeGesture;
      const dx = e.clientX - x,
        dy = e.clientY - y;
      if (!dx) drawingFrame.style.width = resizeGesture.originalWidth;
      if (!dy) drawingViewport.style.height = resizeGesture.originalHeight;
      setViewportSize(width, height, dx, dy);
    };
    function finishResize(cancel) {
      if (!resizeGesture) return;
      const saved = resizeGesture;
      resizeGesture = null;
      if (cancel) {
        drawingFrame.style.width = saved.originalWidth;
        drawingViewport.style.height = saved.originalHeight;
        drawingView.fittedHeight = saved.fittedHeight;
      }
      resizeHandle.classList.remove('dragging');
      if (resizeHandle.hasPointerCapture(saved.id)) resizeHandle.releasePointerCapture(saved.id);
    }
    resizeHandle.onpointerup = (e) => {
      if (resizeGesture?.id === e.pointerId) finishResize(false);
    };
    resizeHandle.onpointercancel = resizeHandle.onlostpointercapture = (e) => {
      if (resizeGesture?.id === e.pointerId) finishResize(true);
    };
    resizeHandle.ondblclick = () => {
      drawingFrame.style.width = '';
      drawingViewport.style.height = '';
      drawingView.fit();
    };
    document.addEventListener('keydown', (e) => {
      if (resizeGesture && e.key === 'Escape') {
        e.preventDefault();
        finishResize(true);
      }
    });
    window.addEventListener('blur', () => finishResize(true));
    resizeHandle.onkeydown = (e) => {
      const delta = {
        ArrowLeft: [-20, 0],
        ArrowRight: [20, 0],
        ArrowUp: [0, -20],
        ArrowDown: [0, 20]
      }[e.key];
      if (!delta) return;
      e.preventDefault();
      setViewportSize(drawingFrame.offsetWidth, drawingViewport.offsetHeight, ...delta);
    };
    new ResizeObserver(() => {
      if (drawingView.canvas.clientWidth) resize();
    }).observe(drawingView.canvas);
    $('#check-pattern').onclick = async () => {
      if (callbacks.isBusy() || generating) return;
      if (!drawing.matrix) return showError('請先建立繪製草稿，再檢查花穿。');
      let preview;
      try {
        // Trim the snapshot only. An all-white canvas keeps its dimensions and zero Shafts.
        const data = cropDrawing() || clone(drawing.matrix);
        preview = callbacks.openPatternCheck(data);
        const analysis = await root.Weave.core.analyzePattern(data, {
          signal: preview.signal,
          onProgress: (percent) => preview.progress(percent)
        });
        preview.show(analysis);
      } catch (error) {
        if (error.name === 'AbortError') return;
        if (preview) preview.fail(error);
        else showError(error.message);
      }
    };
    $('#inspection-mode').onclick = () => setInspection(!drawing.inspection);
    $('#create-drawing').onclick = applySize;
    $('#load-current').onclick = () => {
      if (drawing.inspection || callbacks.isBusy()) return;
      const data = callbacks.getCurrentMatrix();
      if (!data) return showError('請先由文字產生一份紋版。');
      createDrawing(data[0].length, data.length, data);
      syncSize();
      callbacks.onReturnToTop?.();
    };
    function syncTools() {
      for (const button of document.querySelectorAll('.draw-tools [data-mode]')) {
        const selected = button.dataset.mode === drawing.mode;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      }
    }
    $('.draw-tools').onclick = (e) => {
      const button = e.target.closest('[data-mode]');
      if (!button || button.disabled || drawing.inspection) return;
      drawing.mode = button.dataset.mode;
      notifyProject();
      syncTools();
    };
    const shortcuts = {
      t: '[data-mode="toggle"]',
      b: '[data-mode="paint"]',
      e: '[data-mode="erase"]'
    };
    document.addEventListener('keydown', (e) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        e.metaKey ||
        $('#drawing-panel').hidden
      )
        return;
      if (
        e.target.closest?.('input,textarea,select,[contenteditable],#yarn-editor') ||
        document.querySelector('dialog[open],[role="dialog"]:not([hidden])')
      )
        return;
      if (
        callbacks.isBusy() ||
        generating ||
        resizeGesture ||
        drawing.painting ||
        drawing.marking ||
        drawing.pan
      )
        return;
      const key = e.key.toLowerCase();
      let selector;
      if (e.ctrlKey) {
        if (key === 'z') selector = e.shiftKey ? '#redo' : '#undo';
        if (key === 'y' && !e.shiftKey) selector = '#redo';
      } else if (!e.shiftKey && Object.hasOwn(shortcuts, key)) selector = shortcuts[key];
      if (!selector) return;
      const button = $(selector);
      if (button.disabled) return;
      e.preventDefault();
      button.click();
    });
    $('#undo').onclick = () => historyStep(drawing.undo, drawing.redo);
    $('#redo').onclick = () => historyStep(drawing.redo, drawing.undo);
    $('#clear-all').onclick = () => fillOrganization(0);
    $('#fill-all').onclick = () => fillOrganization(1);
    $('#drawing-fit').onclick = () => drawingView.fit();
    function fillOrganization(value) {
      if (drawing.inspection || !drawing.matrix) return;
      drawingView.finish();
      if (!drawing.matrix.some((row) => row.some((cell) => cell !== value))) return;
      pushHistory();
      drawing.matrix.forEach((row) => row.fill(value));
      drawingView.draw();
      notifyProject();
    }
    $('#toggle-marks').onclick = () => {
      drawing.marksVisible = !drawing.marksVisible;
      $('#toggle-marks').textContent = drawing.marksVisible ? '隱藏標記' : '顯示標記';
      $('#toggle-marks').setAttribute('aria-pressed', String(drawing.marksVisible));
      drawingView.draw();
      notifyProject();
    };
    $('#clear-marks').onclick = () => {
      drawingView.finish();
      if (!drawing.marks.size) return;
      pushHistory('marks');
      drawing.marks.clear();
      historyButtons();
      drawingView.draw();
      notifyProject();
      callbacks.onReturnToTop?.();
    };
    historyButtons();
    let generating = false;
    $('#generate-compact').onclick = $('#generate-text').onclick = async () => {
      if (generating || drawing.inspection || callbacks.isBusy()) return;
      if (!drawing.matrix) return showError('請先建立並繪製紋版。');
      const cropped = cropDrawing();
      if (!cropped) return showError('紋版目前沒有填色格，無法判斷經緯範圍。');
      generating = true;
      try {
        const transaction = await callbacks.yarn?.prepareGenerate?.();
        if (transaction === false) return;
        const out = drawingOutput(
          cropped,
          document.querySelector('[name="thread-mode"]:checked').value
        );
        await callbacks.onComplete(
          { source: formatRows(out.rows), threading: out.thread.join('.') },
          transaction
        );
      } catch (error) {
        if (error.name !== 'AbortError') showError(error.message);
      } finally {
        generating = false;
      }
    };
    function resize() {
      drawingView.resize();
      if (needsProjectFit && drawingView.canvas.clientWidth) {
        needsProjectFit = false;
        drawingView.fit();
      }
    }
    function prepareRestore(data) {
      const previous = { ...drawing };
      const view = {
        cell: drawingView.cell,
        ox: drawingView.ox,
        bottom: drawingView.bottom,
        fittedWidth: drawingView.fittedWidth,
        fittedHeight: drawingView.fittedHeight
      };
      const savedFit = needsProjectFit;
      const sizeInput = { warp: $('#warp-count').value, weft: $('#weft-count').value };
      const mode = document.querySelector('[name="thread-mode"]:checked').value;
      function sync(inputs, threadMode) {
        $('#warp-count').value = inputs.warp;
        $('#weft-count').value = inputs.weft;
        document
          .querySelectorAll('[name="thread-mode"]')
          .forEach((input) => (input.checked = input.value === threadMode));
        syncTools();
        colorPicker.select(drawing.markColor);
        $('#toggle-marks').textContent = drawing.marksVisible ? '隱藏標記' : '顯示標記';
        $('#toggle-marks').setAttribute('aria-pressed', String(drawing.marksVisible));
        drawingView.canvas.nextElementSibling.hidden = !!drawing.matrix;
        syncInspection();
        syncCanvasLock();
      }
      return {
        apply() {
          const { width, height, matrix, marks, settings } = data;
          Object.assign(drawing, {
            width,
            height,
            matrix,
            marks,
            mode: settings.tool,
            inspection: settings.inspection,
            markColor: settings.markColor,
            marksVisible: settings.marksVisible,
            canvasLocked: settings.canvasLocked,
            undo: [],
            redo: [],
            painting: null,
            anchor: null,
            preview: [],
            pan: null,
            pointer: null,
            marking: null
          });
          sync(data.sizeInput, settings.threadMode);
          needsProjectFit = !!matrix;
          Object.assign(drawingView, {
            cell: 24,
            ox: 112,
            bottom: drawingView.canvas.clientHeight - 64,
            fittedHeight: 0
          });
          resize();
        },
        rollback() {
          Object.assign(drawing, previous);
          Object.assign(drawingView, view);
          needsProjectFit = savedFit;
          sync(sizeInput, mode);
          drawingView.draw();
        }
      };
    }
    function finishProjectRestore() {
      colorPicker.close(false);
      drawingView.finish();
      hideError();
    }
    function projectSnapshot() {
      return {
        width: drawing.width,
        height: drawing.height,
        rows: drawing.matrix?.map((row) => row.join('')) ?? null,
        marks: [...drawing.marks].map(([key, color]) => {
          const [row, column] = key.split(':').map(Number);
          return { row, column, color };
        }),
        sizeInput: { warp: $('#warp-count').value, weft: $('#weft-count').value },
        settings: {
          threadMode: document.querySelector('[name="thread-mode"]:checked').value,
          tool: drawing.mode,
          inspection: drawing.inspection,
          markColor: drawing.markColor,
          marksVisible: drawing.marksVisible,
          canvasLocked: drawing.canvasLocked
        }
      };
    }
    return Object.freeze({
      enter,
      leave,
      replaceDraft,
      cancelExcel,
      projectSnapshot,
      prepareRestore,
      finishProjectRestore,
      resize,
      cellAtPointer: (event) => drawingView.cellAt(drawingView.point(event)),
      refreshYarn: () => drawingView.draw()
    });
  }
  root.Weave.drawing = Object.freeze({ createController });
})(globalThis);
