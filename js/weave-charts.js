// Chart rendering and controls. Treat supplied matrices as read-only snapshots.
(function (root) {
  'use strict';
  const COLORS = { mark: '#1F2B3B', grid: '#C3CAD2', label: '#DDE2E7', text: '#2F3640' };
  const escapeHtml = (v) =>
    String(v).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const countMarks = root.Weave.core.countMarks;
  // The base canvas keeps the weave and labels. Mouse movement only paints this overlay.
  class YarnHints {
    constructor(view) {
      this.view = view;
      const canvas = view.canvas;
      const track = (event) => {
        if (event.pointerType !== 'mouse' || !view.yarnColors || view.drag) return;
        this.pointer = { clientX: event.clientX, clientY: event.clientY };
        this.updateHover();
      };
      canvas.addEventListener('pointermove', track);
      canvas.addEventListener('pointerup', track);
      for (const type of ['pointerleave', 'pointerdown', 'pointercancel']) {
        canvas.addEventListener(type, () => {
          this.pointer = null;
          this.updateHover();
        });
      }
    }
    refresh(ctx, width, left, bottom, firstRow, lastRow, firstCol, lastCol) {
      const view = this.view,
        colors = view.yarnColors;
      if (!colors) {
        this.grid = null;
        this.pointer = null;
        this.updateHover();
        return;
      }
      const { x, y, pitch, cell } = view;
      const right = Math.min(width, x + view.cols * pitch),
        top = Math.max(view.bodyTop, y);
      this.grid = { left, right, top, bottom };
      if (right > left && bottom > top) {
        ctx.save();
        ctx.strokeStyle = '#637088';
        ctx.lineWidth = .8;
        ctx.beginPath();
        ctx.rect(left - 45, top, 9, bottom - top);
        ctx.rect(left, top - 7 - 1, right - left, 7);
        ctx.clip();
        if (view.repeats && cell < 1) {
          // At overview scale the canvas can only resolve one yarn sample per pixel.
          for (let py = Math.floor(top); py < bottom; py++) {
            const row = Math.max(0, Math.floor((py - y) / cell));
            this.swatch(ctx, view.weftColor(row), left - 44, py, 7, 1);
          }
          for (let px = Math.floor(left); px < right; px++) {
            this.swatch(
              ctx,
              view.warpColor(Math.max(0, Math.floor((px - x) / pitch))),
              px,
              top - 7,
              1,
              5
            );
          }
        } else {
          for (let r = firstRow; r < lastRow; r++) {
            this.swatch(ctx, view.weftColor(r), left - 44, y + r * cell, 7, cell);
          }
          for (let c = firstCol; c < lastCol; c++) {
            this.swatch(ctx, view.warpColor(c), x + c * pitch, top - 7, pitch, 5);
          }
        }
        ctx.restore();
      }
      // A redraw can change geometry or the palette even if the mouse has stayed put.
      this.cellKey = null;
      this.updateHover();
    }
    swatch(ctx, color, x, y, w, h) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      if (w >= 2 && h >= 2) ctx.strokeRect(x + .4, y + .4, w - .8, h - .8);
    }
    updateHover() {
      const view = this.view,
        grid = this.grid;
      let hit = null;
      if (this.pointer && grid) {
        const { x, y } = view.point(this.pointer);
        if (x >= grid.left && x < grid.right && y >= grid.top && y < grid.bottom) {
          hit = {
            col: Math.floor((x - view.x) / view.pitch),
            row: Math.floor((y - view.y) / view.cell)
          };
        }
      }
      if (!hit) {
        if (this.overlay) this.overlay.style.display = 'none';
        this.cellKey = null;
        return;
      }
      const { row, col } = hit,
        key = row + ':' + col;
      if (key === this.cellKey) return;
      this.cellKey = key;
      if (!this.overlay) {
        const overlay = view.canvas.ownerDocument.createElement('canvas');
        overlay.className = 'yarn-hover-layer';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.style.cssText =
          'position:absolute;inset:0;width:100%;height:calc(100% - var(--tools-height,0px));pointer-events:none';
        view.canvas.after(overlay);
        this.overlay = overlay;
      }
      const overlay = this.overlay,
        d = view.win.devicePixelRatio || 1;
      if (overlay.width !== view.canvas.width) overlay.width = view.canvas.width;
      if (overlay.height !== view.canvas.height) overlay.height = view.canvas.height;
      overlay.style.display = 'block';
      const ctx = overlay.getContext('2d');
      view.setTransform(ctx);
      ctx.clearRect(0, 0, overlay.width / d, overlay.height / d);
      this.paintHover(ctx, grid, row, col);
    }
    paintHover(ctx, { left, right, top, bottom }, row, col) {
      const view = this.view,
        { pitch, cell } = view;
      const x = view.x + col * pitch,
        y = view.y + row * cell;
      const inset = Math.min(2, cell * .15),
        line = Math.min(2, cell * .18);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, right - left, bottom - top);
      ctx.clip();
      // Edges carry the yarn colors while the center of each weave cell stays visible.
      ctx.beginPath();
      ctx.moveTo(left, y + inset);
      ctx.lineTo(right, y + inset);
      ctx.moveTo(left, y + cell - inset);
      ctx.lineTo(right, y + cell - inset);
      this.stroke(ctx, view.weftColor(row), line);
      ctx.beginPath();
      ctx.moveTo(x + inset, top);
      ctx.lineTo(x + inset, bottom);
      ctx.moveTo(x + pitch - inset, top);
      ctx.lineTo(x + pitch - inset, bottom);
      this.stroke(ctx, view.warpColor(col), line);
      ctx.beginPath();
      ctx.rect(x + inset, y + inset, pitch - 2 * inset, cell - 2 * inset);
      this.stroke(ctx, '#fff', line);
      ctx.restore();
    }
    stroke(ctx, color, line) {
      ctx.strokeStyle = '#283650';
      ctx.lineWidth = line * 2.25;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.stroke();
    }
  }

  const mainLabelFont = 'Arial, sans-serif';

  // Keep individual labels while their measured text still fits the cell.
  function axisLabelLayout(
    ctx,
    pitch,
    largestLabel,
    horizontal = false,
    fontFamily = 'sans-serif'
  ) {
    const size = Math.min(11, Math.max(9, Math.floor(pitch - 3)));
    ctx.font = size + 'px ' + fontFamily;
    const required = horizontal ? ctx.measureText(String(largestLabel)).width + 1 : size + 1;
    return Math.max(1, Math.ceil(required / pitch));
  }

  function columnLabels(
    ctx,
    { pitch, start, end, origin, y, valueAt, drawText, fontFamily, compact = false }
  ) {
    const step = axisLabelLayout(ctx, pitch, '0', true, fontFamily);
    let rightEdge = -Infinity;
    for (let column = start; column < end; column += step) {
      const value = valueAt(column),
        text = String(value),
        x = origin + (column + .5) * pitch;
      const measured = ctx.measureText(text).width;
      const width =
        compact && pitch >= 7 && text.length <= 2 ? Math.min(pitch - 1, measured) : measured;
      if (x - width / 2 < rightEdge + 1 - 1e-6) continue;
      drawText(value, x, y, column, width < measured ? width : undefined);
      rightEdge = x + width / 2;
    }
  }

  // Use the full-height fit for the decision. A reduced fit must not toggle
  // the padding back off during the next ResizeObserver delivery.
  function crossesTools(view, x, pitch) {
    const { canvas, toolBar } = view;
    if (!toolBar || !toolBar.offsetWidth || !view.data) return false;
    const width = canvas.clientWidth;
    const left = Math.max(46, x);
    // Include the weft number column and the caption at the warp axis.
    const labelWidth = Math.max(view.pair ? 32 : 0, 5 + String(view.rows).length * 7);
    const first = left - labelWidth,
      last = x + view.cols * pitch;
    const start = view.rotated ? width - last : first,
      end = view.rotated ? width - first : last;
    const barLeft = toolBar.offsetLeft;
    return end > barLeft && start < barLeft + toolBar.offsetWidth;
  }
  function reserveTools(view, needed) {
    const wrap = view.canvas.parentElement;
    if (wrap.classList.contains('tools-below') === needed) return false;
    wrap.classList.toggle('tools-below', needed);
    return true;
  }
  class MatrixCanvas {
    constructor(canvas, type) {
      this.canvas = canvas;
      this.type = type;
      this.data = null;
      this.thread = null;
      this.cell = 12;
      this.x = 46;
      this.y = 10;
      this.drag = null;
      this.manualView = false;
      this.rotated = false;
      this.bind();
      if (type === 'actual') this.yarnHints = new YarnHints(this);
      this.resize();
    }
    get pitch() {
      return this.cell;
    }
    get bottom() {
      return this.pair || this.thread ? 18 : 28;
    }
    get warpLabelOffset() {
      return this.pair ? 2 : 5;
    }
    get shaftLabelOffset() {
      return this.pair ? 20 : 25;
    }
    get reverseRows() {
      return this.type === 'actual'
        ? this.rotated
        : this.type === 'shaft' && this.pair?.reverseRows;
    }
    get mirrorOnly() {
      return this.type === 'actual' && this.rotated;
    }
    get threadHeight() {
      return this.threadBand(this.canvas.clientHeight);
    }
    threadBand(available) {
      if (!this.thread || !this.usage || this.threadCollapsed) return 0;
      const n = this.usage.n;
      const h = n <= 8 ? 14 : n <= 16 ? 10 : n <= 24 ? 8 : 6;
      const scale = this.manualView && this.fitCell ? Math.max(1, this.cell / this.fitCell) : 1;
      // Reserve a readable row pitch when a compact threading band still fits.
      const band = available - this.bottom - 16 - this.rows * 7;
      const limit = this.pair && !this.manualView && band >= n * 6 ? band : Infinity;
      return Math.min(limit, Math.floor(available * .35), Math.round(n * Math.min(16, h * scale)));
    }
    get headerBottom() {
      return this.pair ? this.pair.headerBottom : this.threadHeight + 2;
    }
    get bodyTop() {
      return this.pair || this.thread ? this.headerBottom + 10 : 0;
    }
    get win() {
      return this.canvas.ownerDocument.defaultView || window;
    }
    get unitRows() {
      return this.data?.length || 0;
    }
    get unitCols() {
      return this.data?.[0]?.length || 0;
    }
    get rows() {
      return this.unitRows * (this.repeats?.vertical ?? 1);
    }
    get cols() {
      return this.unitCols * (this.repeats?.horizontal ?? 1);
    }
    setRepeats(horizontal, vertical) {
      if (this.repeats?.horizontal === horizontal && this.repeats.vertical === vertical) return;
      this.repeats = { horizontal, vertical };
      this.fit();
    }
    bind() {
      this.canvas.addEventListener('pointerdown', (e) => {
        if (!this.data || this.editing || e.button !== 0) return;
        this.drag = { x: e.clientX, y: e.clientY, ox: this.x, oy: this.y };
        this.canvas.setPointerCapture?.(e.pointerId);
      });
      this.canvas.addEventListener('pointermove', (e) => {
        if (
          !this.drag ||
          (!this.drag.moved && Math.hypot(e.clientX - this.drag.x, e.clientY - this.drag.y) <= 4)
        )
          return;
        this.drag.moved = true;
        this.manualView = true;
        const dir = this.rotated ? -1 : 1;
        if (!this.fixedColumns) this.x = this.drag.ox + dir * (e.clientX - this.drag.x);
        this.y = this.drag.oy + (this.mirrorOnly ? 1 : dir) * (e.clientY - this.drag.y);
        if (this.pair) this.pair.alignFrom(this);
        else if (this.toolBar) this.resize();
        else this.draw();
      });
      this.canvas.addEventListener('pointerup', () => (this.drag = null));
      this.canvas.addEventListener('pointercancel', () => (this.drag = null));
    }
    point(e) {
      const r = this.canvas.getBoundingClientRect();
      const x = e.clientX - r.left,
        y = e.clientY - r.top;
      if (!this.rotated) return { x, y };
      const d = this.win.devicePixelRatio || 1;
      return { x: this.canvas.width / d - x, y: this.mirrorOnly ? y : this.canvas.height / d - y };
    }
    setTransform(ctx) {
      const d = this.win.devicePixelRatio || 1;
      if (this.mirrorOnly) ctx.setTransform(-d, 0, 0, d, this.canvas.width, 0);
      else if (this.rotated) ctx.setTransform(-d, 0, 0, -d, this.canvas.width, this.canvas.height);
      else ctx.setTransform(d, 0, 0, d, 0, 0);
    }
    labelText(ctx, text, x, y, width) {
      if (!this.rotated) {
        ctx.fillText(text, x, y, width ?? 1e4);
        return;
      }
      // Keep the characters readable at their rotated anchors.
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(-1, this.mirrorOnly ? 1 : -1);
      if (ctx.textAlign === 'right') ctx.textAlign = 'left';
      if (!this.mirrorOnly && ctx.textBaseline === 'top') ctx.textBaseline = 'bottom';
      ctx.fillText(text, 0, 0, width ?? 1e4);
      ctx.restore();
    }
    setData(data, opt = {}) {
      this.data = data;
      this.thread = opt.thread || null;
      this.yarnColors = opt.yarnColors || null;
      this.rotated = !!opt.rotated;
      this.repeats = opt.repeats || null;
      this.fit();
    }
    syncTools() {
      if (!this.toolBar || this.pair || !this.canvas.clientWidth) return;
      const W = this.canvas.clientWidth,
        H = this.canvas.parentElement.clientHeight;
      const pitch = this.manualView
        ? this.pitch
        : Math.max(.08, Math.min(30, (W - 48) / this.cols, (H - this.bottom - 4) / this.rows));
      const x = this.manualView ? this.x : 46 + (W - 46 - this.cols * pitch) / 2;
      reserveTools(this, crossesTools(this, x, pitch));
    }
    resize() {
      this.syncTools();
      const r = this.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const d = this.win.devicePixelRatio || 1,
        w = Math.max(1, Math.round(r.width * d)),
        h = Math.max(1, Math.round(r.height * d));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      this.draw();
    }
    fit() {
      this.manualView = false;
      if (this.pair) {
        this.pair.fit();
        return;
      }
      if (!this.data || !this.canvas.clientWidth || !this.canvas.clientHeight) return;
      this.resize();
      const W = this.canvas.clientWidth,
        H = this.canvas.clientHeight,
        bottom = this.bottom,
        top = this.bodyTop;
      this.cell = Math.max(
        this.repeats ? 1e-8 : .08,
        Math.min(
          30,
          (W - 48 - (this.thread ? 26 : 0)) / this.cols,
          (H - top - bottom - 4) / this.rows
        )
      );
      this.fitCell = this.cell;
      this.x = 46 + (W - 46 - (this.thread ? 26 : 0) - this.cols * this.cell) / 2;
      this.y =
        top + 2 + (this.threadHeight ? 0 : (H - top - bottom - 2 - this.rows * this.cell) / 2);
      this.draw();
    }
    zoom(
      f,
      cx = this.canvas.clientWidth / 2,
      cy = this.pair || this.thread ? this.bodyTop + 2 : this.canvas.clientHeight / 2
    ) {
      if (!this.data) return;
      this.manualView = true;
      const old = this.cell,
        oldTop = this.bodyTop;
      const next = Math.max(this.repeats ? 1e-8 : .05, Math.min(80, old * f));
      if (!this.fixedColumns) this.x = cx - ((cx - this.x) * next) / old;
      this.cell = next;
      this.y = cy - ((cy - this.y) * next) / old;
      if (this.pair) this.pair.alignFrom(this, oldTop);
      else {
        this.y += this.bodyTop - oldTop;
        if (this.toolBar) this.resize();
        else this.draw();
      }
    }
    cellAtPointer(event) {
      if (!this.data) return null;
      const { x, y } = this.point(event);
      if (
        x < 46 ||
        x >= this.canvas.clientWidth ||
        y < this.bodyTop ||
        y >= this.canvas.clientHeight - this.bottom
      )
        return null;
      const col = Math.floor((x - this.x) / this.pitch),
        row = Math.floor((y - this.y) / this.cell);
      return col >= 0 && col < this.cols && row >= 0 && row < this.rows
        ? { row: this.dataRow(row), col }
        : null;
    }
    dataRow(vr) {
      return this.type === 'back' || this.reverseRows ? vr : this.rows - 1 - vr;
    }
    get anchorColumn() {
      return Math.floor(((this.repeats?.horizontal ?? 1) - 1) / 2) * this.unitCols;
    }
    get anchorVisualRow() {
      const middle = ((this.repeats?.vertical ?? 1) - 1) / 2;
      return (this.reverseRows ? Math.ceil(middle) : Math.floor(middle)) * this.unitRows;
    }
    warpColor(col) {
      return this.yarnColors.warp(col - this.anchorColumn);
    }
    weftColor(vr) {
      // Weft 1 is at the top of the anchor tile on the back, and at the bottom elsewhere.
      const anchorRow =
        this.anchorVisualRow + (this.type === 'back' || this.reverseRows ? 0 : this.unitRows - 1);
      return this.yarnColors.weft(this.dataRow(vr) - this.dataRow(anchorRow));
    }
    draw() {
      const ctx = this.canvas.getContext('2d'),
        d = this.win.devicePixelRatio || 1;
      const W = this.canvas.width / d,
        H = this.canvas.height / d;
      const rightEdge = W - (this.threadHeight ? 26 : 0);
      this.setTransform(ctx);
      ctx.clearRect(0, 0, W, H);
      if (!this.data) return;
      const { cell: s, pitch: sx, x: x0, y: y0, bottom, unitRows, unitCols } = this;
      const topEdge = this.bodyTop;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, topEdge - 8, rightEdge, H);
      ctx.clip();
      const gridBottom = Math.min(H - bottom, y0 + this.rows * s),
        gridLeft = Math.max(46, x0);
      const vr0 = Math.max(0, Math.floor((topEdge - y0) / s)),
        vr1 = Math.min(this.rows, Math.ceil((gridBottom - y0) / s));
      const c0 = Math.max(0, Math.floor((gridLeft - x0) / sx)),
        c1 = Math.min(this.cols, Math.ceil((W - x0) / sx));
      const back = this.type === 'back',
        sim = this.type === 'front' || back;
      const palette = sim ? this.yarnColors : null;
      const useThreadTexture = sim && (!this.repeats || s >= 4);
      ctx.save();
      ctx.beginPath();
      ctx.rect(gridLeft, topEdge, Math.max(0, W - gridLeft), Math.max(0, gridBottom - topEdge));
      ctx.clip();
      // Wrap the weave index at the unit size. Yarn colors use the full preview index.
      if (s < 1) {
        const xa = Math.max(gridLeft, Math.floor(x0)),
          xb = Math.min(W, Math.ceil(x0 + this.cols * sx));
        const ya = Math.max(topEdge, Math.floor(y0)),
          yb = Math.min(gridBottom, Math.ceil(y0 + this.rows * s));
        for (let py = ya; py < yb; py++) {
          const vr = Math.max(0, Math.min(this.rows - 1, Math.floor((py - y0) / s)));
          const rowIndex = this.dataRow(vr),
            row = this.data[rowIndex % unitRows];
          const weft = palette ? this.weftColor(vr) : '#fff';
          for (let px = xa; px < xb; px++) {
            const col = Math.min(this.cols - 1, Math.floor((px - x0) / sx));
            const mark = !!row[this.order ? this.order[col] - 1 : col % unitCols];
            ctx.fillStyle = mark !== back ? (palette ? this.warpColor(col) : COLORS.mark) : weft;
            ctx.fillRect(px, py, 1, 1);
          }
        }
      } else {
        for (let vr = vr0; vr < vr1; vr++) {
          const rowIndex = this.dataRow(vr),
            row = this.data[rowIndex % unitRows];
          const weft = palette ? this.weftColor(vr) : '#fff',
            y = y0 + vr * s;
          for (let col = c0; col < c1; col++) {
            const mark = !!row[this.order ? this.order[col] - 1 : col % unitCols];
            const warpOnTop = mark !== back,
              x = x0 + col * sx;
            const warp =
              palette && (useThreadTexture || warpOnTop) ? this.warpColor(col) : COLORS.mark;
            if (useThreadTexture) {
              this.drawSimulationCell(ctx, x, y, s, warpOnTop, warp, weft);
            } else {
              ctx.fillStyle = warpOnTop ? warp : weft;
              ctx.fillRect(x, y, sx + .2, s + .2);
              if (!sim && s >= 4) {
                ctx.strokeStyle = COLORS.grid;
                ctx.lineWidth = .6;
                ctx.strokeRect(x, y, sx, s);
              }
            }
          }
        }
      }
      if (this.type === 'shaft' && !this.editing && this.pair?.selectedShaft) {
        const top = Math.max(0, y0);
        if (gridBottom > top)
          shaftOutline(ctx, x0 + (this.pair.selectedShaft - 1) * sx, top, sx, gridBottom);
      }
      if (this.usage) highlightShaft(this, ctx, this.usage, this.selectedShaft);
      if (this.repeats) this.drawUnitFrame(ctx);
      ctx.restore();
      this.labels(ctx, W, H, s, c0, c1, bottom);
      this.yarnHints?.refresh(ctx, rightEdge, gridLeft, gridBottom, vr0, vr1, c0, c1);
      if (this.onDraw) this.onDraw(ctx);
      ctx.restore();
      if (this.threadHeight) this.drawThread(ctx, W, d);
    }
    drawSimulationCell(ctx, x, y, s, warpOnTop, warp, weft) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, s, s);
      ctx.clip();
      ctx.fillStyle = '#f4f6fa';
      ctx.fillRect(x, y, s, s);
      const shadowOffset = (this.rotated ? -1 : 1) * Math.max(.3, s * .04);
      const horizontal = () => {
        ctx.fillStyle = weft;
        ctx.shadowColor = '#1F2B3B30';
        ctx.shadowBlur = Math.max(.4, s * .08);
        ctx.shadowOffsetY = shadowOffset;
        ctx.fillRect(x - s * .02, y + s * .05, s * 1.04, s * .9);
      };
      const vertical = () => {
        ctx.fillStyle = warp;
        ctx.shadowColor = '#1F2B3B60';
        ctx.shadowBlur = Math.max(.4, s * .08);
        ctx.shadowOffsetX = shadowOffset;
        ctx.fillRect(x + s * .05, y - s * .02, s * .9, s * 1.04);
      };
      if (warpOnTop) {
        horizontal();
        vertical();
      } else {
        vertical();
        horizontal();
      }
      ctx.restore();
    }
    drawUnitFrame(ctx) {
      // The frame and color origins share the same upper/left center tile at 0°.
      const w = this.unitCols * this.pitch,
        h = this.unitRows * this.cell;
      const x = this.x + this.anchorColumn * this.pitch;
      const y = this.y + this.anchorVisualRow * this.cell;
      const line = Math.min(1, Math.min(w, h) / 4);
      ctx.strokeStyle = '#283650';
      ctx.lineWidth = 2 * line;
      ctx.strokeRect(x, y, w, h);
      ctx.strokeStyle = '#f4bd4b';
      ctx.lineWidth = line;
      ctx.strokeRect(x, y, w, h);
    }
    drawThread(ctx, W, d) {
      const n = this.usage.n,
        height = this.threadHeight,
        h = height / n,
        bottom = this.headerBottom;
      const pitch = this.pitch,
        selected = this.selectedShaft,
        blue = '#2457d6';
      // Work in screen coordinates so the shaft numbers always stay on the right.
      const center = (c) =>
        this.rotated ? W - this.x - (c + .5) * pitch : this.x + (c + .5) * pitch;
      const left = Math.max(
        this.rotated ? 26 : 46,
        this.rotated ? W - this.x - this.cols * pitch : this.x
      );
      const right = Math.min(
        W - (this.rotated ? 46 : 26),
        this.rotated ? W - this.x : this.x + this.cols * pitch
      );
      if (right <= left) return;
      const first = Math.max(0, Math.floor(((this.rotated ? W - right : left) - this.x) / pitch));
      const end = Math.min(
        this.cols,
        Math.ceil(((this.rotated ? W - left : right) - this.x) / pitch)
      );
      ctx.save();
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, bottom - height, right - left, height);
      ctx.clip();
      ctx.fillStyle = '#f5f7fa';
      ctx.fillRect(left, bottom - height, right - left, height);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = .6;
      ctx.beginPath();
      if (h >= 1)
        for (let i = 0; i <= n; i++) {
          const y = bottom - i * h;
          ctx.moveTo(left, y);
          ctx.lineTo(right, y);
        }
      for (let c = first; c < end; ) {
        const axis = this.thread[c % this.unitCols],
          x = center(c) - pitch / 2;
        ctx.fillStyle = axis === selected ? blue : '#47596e';
        ctx.fillRect(x, bottom - axis * h, pitch, h);
        if (pitch >= 2) {
          ctx.moveTo(x, bottom - height);
          ctx.lineTo(x, bottom);
          ctx.moveTo(x + pitch, bottom - height);
          ctx.lineTo(x + pitch, bottom);
        }
        // Bound rendering time for very large repeated previews.
        c += Math.max(1, Math.floor(1 / pitch));
      }
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = COLORS.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.font = '10px sans-serif';
      ctx.fillText('穿紗', left - 5, bottom - height / 2);
      const step = n <= 16 ? 1 : Math.max(1, Math.ceil(9 / h));
      const size = Math.min(11, n <= 16 ? h : Math.max(8, h));
      ctx.textAlign = 'center';
      ctx.font = size + 'px sans-serif';
      const labelY = (i) =>
        Math.max(bottom - height + size / 2, Math.min(bottom - size / 2, bottom - (i - .5) * h));
      const labels = new Set([1, n]);
      if (selected) labels.add(selected);
      for (let i = step; i < n; i += step) {
        if (
          step === 1 ||
          [1, n, selected || 1].every((j) => Math.abs(labelY(i) - labelY(j)) >= size)
        )
          labels.add(i);
      }
      for (const i of labels) {
        const y = labelY(i);
        const stagger =
          step > 1 && i === selected && Math.min(i - 1, n - i) * h < size && i !== 1 && i !== n;
        const x = right + (stagger ? 19 : 7);
        if (i === selected) {
          ctx.fillStyle = blue;
          ctx.fillRect(x - 6, y - size / 2, 12, size);
        }
        ctx.fillStyle = i === selected ? '#fff' : COLORS.text;
        ctx.fillText(String(i), x, y, 12);
      }
      ctx.restore();
    }
    labels(ctx, W, H, s, c0, c1, bottom) {
      // Keep labels adjacent to the visible grid when fitting, zooming, or panning.
      const gridLeft = Math.max(46, this.x),
        gridBottom = Math.min(H - bottom, this.y + this.rows * s);
      ctx.fillStyle = COLORS.label;
      ctx.fillRect(gridLeft - 46, 0, 46, Math.max(0, gridBottom));
      ctx.fillRect(gridLeft - 46, gridBottom, Math.max(0, W - gridLeft + 46), bottom);
      ctx.fillStyle = COLORS.text;
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const fontFamily = this.mainChart ? mainLabelFont : 'sans-serif';
      let rs = axisLabelLayout(ctx, s, this.rows, false, fontFamily);
      if (this.mainChart && s >= 7 && s < 10) {
        ctx.font = Math.floor(s) + 'px ' + fontFamily;
        rs = 1;
      }
      const start = Math.max(0, Math.floor(-this.y / s)),
        end = Math.min(this.rows, Math.ceil((gridBottom - this.y) / s));
      for (let vr = start; vr < end; vr += rs)
        this.labelText(ctx, this.dataRow(vr) + 1, gridLeft - 5, this.y + (vr + .5) * s);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const drawText = (text, x, y, column, width) => this.labelText(ctx, text, x, y, width);
      const axis = {
        compact: !!this.mainChart,
        pitch: this.pitch,
        start: Math.max(0, c0),
        end: c1,
        origin: this.x,
        drawText,
        fontFamily
      };
      columnLabels(ctx, {
        ...axis,
        y: gridBottom + this.warpLabelOffset,
        valueAt: (column) => column + 1
      });
      if (this.thread || this.type === 'shaft') {
        ctx.textAlign = 'right';
        ctx.font = '10px sans-serif';
        this.labelText(
          ctx,
          this.thread ? '經號' : 'Shaft',
          gridLeft - 5,
          gridBottom + this.warpLabelOffset
        );
      }
    }
  }

  function createControls({ views, getCurrent, rememberWindow, showError }) {
    const chartModeButtons = [...document.querySelectorAll('[data-simulation-mode]')];
    const rotateButtons = [...document.querySelectorAll('[data-rotate]')];
    const expandButtons = [...document.querySelectorAll('[data-expand]')];

    function readYarnColors() {
      function colorAt(axis, fallback) {
        const arrangement = root.Weave.yarn.compileArrangement(
          root.Weave.yarnData.getApplied(axis)
        );
        if (!arrangement.total) return () => fallback;
        const catalog = new Map(
          root.Weave.yarnData.catalog(axis).map((entry) => [entry.code, entry.color])
        );
        const colors = new Map();
        return (index) => {
          let position = index % arrangement.total;
          if (position < 0) position += arrangement.total;
          if (!colors.has(position)) {
            const code = arrangement.at(position);
            colors.set(position, catalog.get(code) ?? root.Weave.yarn.defaultColor(code));
          }
          return colors.get(position);
        };
      }
      return Object.freeze({ warp: colorAt('warp', '#203764'), weft: colorAt('weft', '#fff') });
    }

    function sync() {
      for (const button of chartModeButtons) {
        const view = views[button.dataset.simulation];
        button.disabled = !view.data;
        const mode = view.yarnColors ? 'color' : 'mono';
        button.setAttribute('aria-pressed', String(button.dataset.simulationMode === mode));
      }
      for (const button of rotateButtons) {
        const view = views[button.dataset.rotate];
        button.disabled = !view.data;
        button.setAttribute('aria-pressed', String(view.rotated));
      }
      for (const button of expandButtons) button.disabled = !views[button.dataset.expand].data;
    }

    for (const button of chartModeButtons) {
      button.onclick = () => {
        const view = views[button.dataset.simulation];
        const color = button.dataset.simulationMode === 'color';
        if (!view.data || color === Boolean(view.yarnColors)) return;
        view.yarnColors = color ? readYarnColors() : null;
        view.draw();
        sync();
      };
    }

    for (const button of rotateButtons) {
      button.onclick = () => {
        const view = views[button.dataset.rotate];
        view.rotated = !view.rotated;
        if (view.pair) view.pair.layout();
        else if (view.manualView) view.resize();
        else view.fit();
        sync();
      };
    }

    for (const button of expandButtons) {
      button.onclick = () => {
        const type = button.dataset.expand;
        const view = views[type];
        try {
          rememberWindow(
            openDetail(getCurrent(), type, {
              yarnColors: view.yarnColors,
              rotated: view.rotated,
              expanded: true,
              threadCollapsed: view.threadCollapsed,
              selectedShaft: view.selectedShaft,
              usage: view.usage,
              palette: view.yarnColors || readYarnColors()
            })
          );
        } catch (error) {
          showError(error.message);
        }
      };
    }

    function refreshYarnColors() {
      const active = Object.values(views).filter((view) => view.yarnColors);
      if (!active.length) return;
      const palette = readYarnColors();
      for (const view of active) {
        view.yarnColors = palette;
        view.draw();
      }
    }

    for (const button of document.querySelectorAll('[data-detail]')) {
      button.onclick = () => {
        const type = button.dataset.detail;
        try {
          rememberWindow(openDetail(getCurrent(), type, views[type]));
        } catch (error) {
          showError(error.message);
        }
      };
    }
    return Object.freeze({ sync, refreshYarnColors });
  }

  function createViews(doc = document) {
    const $ = (selector) => doc.querySelector(selector),
      views = {};
    const controls = [
      ['縮小', 'M5 12h14', 'data-z="out"'],
      ['放大', 'M5 12h14m-7-7v14', 'data-z="in"'],
      ['適合畫面', 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M9 9h6v6H9z', 'data-z="fit"']
    ];
    for (const [key, id] of [
      ['actual', 'chart'],
      ['shaft', 'shaft-chart'],
      ['front', 'simulation-front'],
      ['back', 'simulation-back']
    ]) {
      const view = (views[key] = new MatrixCanvas($(`#${id}`), key));
      view.mainChart = true;
      const bar = $(`[data-controls="${key}"]`),
        buttons = [...controls];
      if (key !== 'shaft')
        buttons.push(
          [
            '旋轉 180°',
            'M4 11a8 8 0 1 1 3 7m-3-7V5m0 6h6',
            `data-rotate="${key}" aria-pressed="false" disabled`
          ],
          [
            '循環展開',
            'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
            `data-expand="${key}" disabled`
          ]
        );
      view.toolBar = bar;
      bar.innerHTML = buttons
        .map(
          ([label, path, attributes]) =>
            `<button type="button" class="secondary chart-icon" ${attributes} title="${label}" aria-label="${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg></button>`
        )
        .join('');
      bar.addEventListener('click', (event) => {
        const action = event.target.closest('button')?.dataset.z;
        if (action === 'out' || action === 'in') {
          const right = view === views.actual ? view.x + view.cols * view.pitch : undefined;
          view.zoom(action === 'in' ? 1.2 : 1 / 1.2, right);
        }
        if (action === 'fit') view.fit();
      });
    }
    createPair(views, doc);
    const tabs = [...doc.querySelectorAll('.chart-tabs [role="tab"]')];
    function select(tab) {
      for (const button of tabs) {
        const active = button === tab;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
        doc.getElementById(button.getAttribute('aria-controls')).hidden = !active;
      }
      doc.defaultView.requestAnimationFrame(layout);
    }
    for (const tab of tabs) {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', (event) => {
        const next = {
          ArrowLeft: tabs.find((button) => button !== tab),
          ArrowRight: tabs.find((button) => button !== tab),
          Home: tabs[0],
          End: tabs.at(-1)
        }[event.key];
        if (!next) return;
        event.preventDefault();
        select(next);
        next.focus();
      });
    }
    // Observation also covers switching tabs or returning from the drawing workspace.
    function layout() {
      views.actual.pair.layout();
      for (const view of [views.front, views.back]) {
        if (view.manualView || !view.data) view.resize();
        else view.fit();
      }
    }
    const observer = new ResizeObserver(layout);
    for (const view of Object.values(views)) observer.observe(view.canvas);
    return views;
  }

  const MAX_REPEATS = 32;

  function popupThemeCss() {
    const style = getComputedStyle(document.documentElement);
    const names = [...style].filter((name) => name.startsWith('--'));
    return (
      ':root{' + names.map((name) => name + ':' + style.getPropertyValue(name)).join(';') + '}'
    );
  }

  function openDetail(
    current,
    type,
    {
      threadCollapsed = false,
      yarnColors = null,
      rotated = false,
      expanded = false,
      palette = null,
      selectedShaft = 0,
      usage = null
    } = {}
  ) {
    if (!current) throw new Error('請先產生紋版圖。');
    const titles = {
      actual: '實際紋版圖',
      shaft: 'Shafts',
      front: '模擬圖－正面',
      back: '模擬圖－背面'
    };
    const title = titles[type] + (expanded ? '－循環展開' : '');
    const win = window.open('', '_blank', 'width=1200,height=820,resizable=yes');
    if (!win) throw new Error('瀏覽器已阻擋新視窗，請允許此網站開啟彈出式視窗。');
    const controls = expanded
      ? `
  <div class="bar">
   <label>水平 <input type="number" min="1" max="${MAX_REPEATS}" step="1" value="3" data-repeat="horizontal" aria-describedby="repeat-limit repeat-error"></label>
   <label>垂直 <input type="number" min="1" max="${MAX_REPEATS}" step="1" value="3" data-repeat="vertical" aria-describedby="repeat-limit repeat-error"></label>
   <span id="repeat-limit">各 1～${MAX_REPEATS} 次</span>
   <div class="modes" role="group" aria-label="顯示模式">
    <button data-color="mono">黑白</button><button data-color="color">彩色</button>
   </div>
   <button data-a="rotate">旋轉 180°</button><button data-a="close">關閉</button>
   <span id="repeat-error" role="status"></span>
  </div>`
      : '';
    win.document
      .write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
  ${popupThemeCss()}
  ${document.querySelector('#formal-usage-style').textContent}
  html,body{height:100%;margin:0;font-family:var(--font-ui)}
  body{display:grid;grid-template-rows:auto auto minmax(0,1fr);background:var(--bg);color:var(--ink)}
  body.expanded{grid-template-rows:auto auto auto minmax(0,1fr)}
  .bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 10px;background:var(--panel)}
  .bar h1{font-size:17px;margin:0 auto 0 0}
  .bar input{width:4.2em;padding:5px;border:1px solid var(--line);border-radius:5px;background:var(--field);color:var(--ink);font-family:var(--font-ui)}
  .modes{display:flex;gap:2px}#repeat-limit,#repeat-error{font-size:12px}
  #repeat-error{color:var(--danger-ink)}#repeat-error:empty{display:none}
  button{border:1px solid var(--line);border-radius:7px;padding:8px 11px;background:var(--field);color:var(--ink);font-family:var(--font-ui);font-weight:700;cursor:pointer}
  button[aria-pressed="true"]{background:var(--accent);color:var(--on-accent)}
  .shaft-counts{overflow:auto;padding:0 10px}.shaft-counts table{border-collapse:collapse;white-space:nowrap;font-size:12px}
  .shaft-counts th,.shaft-counts td{border:1px solid var(--line);text-align:center;padding:4px 9px}
  .wrap{min-width:0;min-height:0;padding:10px}
  .box{position:relative;height:100%;box-sizing:border-box;overflow:hidden;border:1px solid var(--line);background:var(--chart-bg)}
  canvas{width:100%;height:100%;display:block;touch-action:none}
  button:hover{background:var(--field-hover)}
 button[aria-pressed=true]:hover,#pattern-counts button[aria-pressed=true]:hover{background:var(--accent-hover)}
 button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
 </style></head><body class="${expanded ? 'expanded' : ''}">
  <div class="bar"><h1>${title}</h1>${type === 'actual' ? '<button data-a="thread"></button>' : ''}<button data-a="out">−</button><button data-a="in">＋</button><button data-a="fit">適合畫面</button></div>
  ${controls}
  <div class="${type === 'actual' ? 'formal-usage' : 'shaft-counts'}">${type === 'shaft' ? shaftCountsHtml(current) : ''}</div>
  <div class="wrap"><div class="box"><canvas></canvas></div></div></body></html>`);
    win.document.close();
    const doc = win.document,
      v = new MatrixCanvas(doc.querySelector('canvas'), type);
    v.setData(type === 'shaft' ? current.shaftMatrix : current.actualMatrix, {
      thread: type === 'actual' ? current.thread : null,
      yarnColors,
      rotated,
      repeats: expanded ? { horizontal: 3, vertical: 3 } : null
    });
    if (type === 'actual') {
      v.threadCollapsed = threadCollapsed;
      bindThreadToggle(v, doc.querySelector('[data-a=thread]'));
      showFormalUsage(
        v,
        doc.querySelector('.formal-usage'),
        usage || root.Weave.core.shaftUsage(current.thread, current.n),
        selectedShaft
      );
      v.fit();
    }
    function syncModes() {
      for (const b of doc.querySelectorAll('[data-color]'))
        b.setAttribute('aria-pressed', String((b.dataset.color === 'color') === !!v.yarnColors));
      doc.querySelector('[data-a=rotate]').setAttribute('aria-pressed', String(v.rotated));
    }
    if (expanded) {
      syncModes();
      const inputs = [...doc.querySelectorAll('[data-repeat]')],
        error = doc.getElementById('repeat-error');
      for (const input of inputs)
        input.addEventListener('change', () => {
          const values = inputs.map((field) => {
            const n = Number(field.value);
            const valid = /^\d+$/.test(field.value) && n >= 1 && n <= MAX_REPEATS;
            field.setAttribute('aria-invalid', String(!valid));
            return valid ? n : null;
          });
          const invalid = values.includes(null);
          error.textContent = invalid ? `請輸入 1～${MAX_REPEATS} 的整數，保留上一次預覽。` : '';
          if (!invalid) v.setRepeats(...values);
        });
    }
    doc.body.addEventListener('click', (event) => {
      const { a, color } = event.target.dataset;
      if (a === 'out') v.zoom(1 / 1.2);
      if (a === 'in') v.zoom(1.2);
      if (a === 'fit') v.fit();
      if (a === 'close') win.close();
      if (a === 'rotate') {
        v.rotated = !v.rotated;
        v.draw();
        syncModes();
      }
      if (color) {
        v.yarnColors = color === 'color' ? palette : null;
        v.draw();
        syncModes();
      }
    });
    win.addEventListener('resize', () => v.resize());
    return win;
  }

  function shaftOutline(ctx, px, top, pitch, bottom) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.strokeRect(px + 1, top + 1, Math.max(0, pitch - 2), Math.max(0, bottom - top - 2));
    ctx.strokeStyle = '#2457d6';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 1, top + 1, Math.max(0, pitch - 2), Math.max(0, bottom - top - 2));
  }

  function highlightShaft(view, ctx, index, shaft, header = 0) {
    if (!shaft || !index) return;
    const { cell: s, pitch, x, y, unitCols } = view,
      W = view.canvas.clientWidth;
    const left = Math.max(46, x),
      top = Math.max(header, y);
    const bottom = Math.min(view.canvas.clientHeight - view.bottom, y + view.rows * s);
    const first = Math.max(0, Math.floor((left - x) / pitch)),
      limit = Math.min(view.cols, Math.ceil((W - x) / pitch));
    const start = index.offsets[shaft - 1],
      end = index.offsets[shaft];
    if (start === end || top >= bottom || first >= limit) return;
    function lowerBound(column) {
      let lo = start,
        hi = end;
      while (lo < hi) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (index.positions[mid] < column) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, W - left, bottom - top);
    ctx.clip();
    for (let base = first - (first % unitCols); base < limit; base += unitCols) {
      let i = lowerBound(first - base);
      while (i < end) {
        const col = index.positions[i] + base,
          px = x + col * pitch;
        if (col >= limit) break;
        shaftOutline(ctx, px, top, pitch, bottom);
        i =
          pitch < 2
            ? lowerBound(Math.max(col + 1, Math.ceil((Math.floor(px) + 1 - x) / pitch)) - base)
            : i + 1;
      }
    }
    ctx.restore();
  }

  class PatternCheckCanvas extends MatrixCanvas {
    constructor(canvas, analysis, onSelect) {
      super(canvas, 'pattern-check');
      this.analysis = analysis;
      this.selected = 0;
      this.onSelect = onSelect;
      this.onDraw = (ctx) => this.highlight(ctx);
    }
    bind() {
      super.bind();
      let tap = null;
      this.canvas.addEventListener('pointerdown', (event) => {
        if (event.button === 0) tap = { x: event.clientX, y: event.clientY };
      });
      this.canvas.addEventListener('pointermove', (event) => {
        if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 4) tap = null;
      });
      this.canvas.addEventListener('pointercancel', () => (tap = null));
      this.canvas.addEventListener('lostpointercapture', () => (tap = null));
      this.canvas.addEventListener('pointerup', (event) => {
        const start = tap;
        tap = null;
        if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
        const point = this.point(event),
          column = Math.floor((point.x - this.x) / this.cell);
        if (point.x < Math.max(46, this.x) || column < 0 || column >= this.cols) return;
        const gridBottom = Math.min(
          this.canvas.clientHeight - this.bottom,
          this.y + this.rows * this.cell
        );
        const headerTop = Math.max(
          0,
          Math.min(this.canvas.clientHeight - this.bottom - 30, this.y - 30)
        );
        if (point.y < headerTop || point.y > gridBottom + this.bottom) return;
        const shaft = this.analysis.thread[column];
        if (shaft) this.onSelect(shaft);
      });
      this.canvas.addEventListener(
        'wheel',
        (event) => {
          if (!this.data) return;
          event.preventDefault();
          const point = this.point(event);
          this.zoom(event.deltaY < 0 ? 1.2 : 1 / 1.2, point.x, point.y);
        },
        { passive: false }
      );
    }
    fit() {
      if (!this.data) return;
      this.resize();
      const W = this.canvas.clientWidth,
        H = this.canvas.clientHeight;
      this.cell = Math.max(1e-8, Math.min(30, (W - 48) / this.cols, (H - 62) / this.rows));
      this.x = 46 + Math.max(0, (W - 46 - this.cols * this.cell) / 2);
      this.y = 32 + Math.max(0, (H - 62 - this.rows * this.cell) / 2);
      this.draw();
    }
    labels(ctx, W, H, s, c0, c1, bottom) {
      super.labels(ctx, W, H, s, c0, c1, bottom);
      const left = Math.max(46, this.x);
      ctx.fillStyle = COLORS.label;
      const headerTop = Math.max(0, Math.min(H - bottom - 30, this.y - 30));
      ctx.fillRect(left - 46, headerTop, Math.max(0, W - left + 46), 30);
      ctx.fillStyle = COLORS.text;
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('Shaft', left - 5, headerTop + 15);
      ctx.textAlign = 'center';
      columnLabels(ctx, {
        pitch: s,
        start: c0,
        end: c1,
        origin: this.x,
        y: headerTop + 15,
        valueAt: (column) => this.analysis.thread[column] || '—',
        drawText: (text, x, y, column) => {
          const shaft = this.analysis.thread[column];
          ctx.fillStyle = shaft && shaft === this.selected ? '#2457d6' : COLORS.text;
          ctx.fillText(text, x, y);
        }
      });
      ctx.textAlign = 'right';
      const gridBottom = Math.min(H - bottom, this.y + this.rows * s);
      ctx.fillStyle = COLORS.text;
      ctx.fillText('經紗', left - 5, gridBottom + 10);
    }
    highlight(ctx) {
      highlightShaft(this, ctx, this.analysis, this.selected, 30);
    }
  }

  function bindUsageTable(counts, analysis, attribute, selected, select) {
    const table = counts.querySelector('table'),
      columnWidth = 64;
    function renderCounts() {
      const start = Math.max(0, Math.floor((counts.scrollLeft - 80) / columnWidth) - 1);
      const end = Math.min(
        analysis.n,
        Math.ceil((counts.scrollLeft + counts.clientWidth) / columnWidth) + 1
      );
      const left = start * columnWidth,
        right = Math.max(0, (analysis.n - end) * columnWidth);
      const columns = [],
        head = [],
        body = [];
      columns.push('<col style="width:80px">');
      if (left) {
        columns.push('<col style="width:' + left + 'px">');
        head.push('<th aria-hidden="true"></th>');
        body.push('<td aria-hidden="true"></td>');
      }
      for (let index = start; index < end; index++) {
        const shaft = index + 1,
          count = analysis.offsets[shaft] - analysis.offsets[shaft - 1];
        columns.push('<col style="width:' + columnWidth + 'px">');
        head.push(
          '<th scope="col"><button type="button" data-' +
            attribute +
            '="' +
            shaft +
            '" aria-pressed="' +
            (shaft === selected()) +
            '">' +
            shaft +
            '</button></th>'
        );
        body.push('<td>' + count.toLocaleString() + '</td>');
      }
      if (right) {
        columns.push('<col style="width:' + right + 'px">');
        head.push('<th aria-hidden="true"></th>');
        body.push('<td aria-hidden="true"></td>');
      }
      table.style.width = 80 + analysis.n * columnWidth + 'px';
      table.innerHTML =
        '<colgroup>' +
        columns.join('') +
        '</colgroup><thead><tr><th scope="col">Shaft</th>' +
        head.join('') +
        '</tr></thead><tbody><tr><th scope="row">使用根數</th>' +
        body.join('') +
        '</tr></tbody>';
    }
    counts.onscroll = renderCounts;
    table.onclick = (event) => {
      const key = 'data-' + attribute,
        button = event.target.closest('[' + key + ']');
      if (!button) return;
      const shaft = Number(button.getAttribute(key));
      select(shaft);
      table.querySelector('[' + key + '="' + shaft + '"]')?.focus({ preventScroll: true });
    };
    return renderCounts;
  }

  function openPatternCheck(data) {
    const win = window.open('', '_blank', 'width=1200,height=820,resizable=yes');
    if (!win) throw Error('瀏覽器已阻擋新視窗，請允許此網站開啟彈出式視窗。');
    win.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width, initial-scale=1"><title>檢查花穿</title>
 <style>
  ${popupThemeCss()}
 *{box-sizing:border-box}html,body{height:100%;margin:0}
 body{display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font-family:var(--font-ui)}
 header,.controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 14px;background:var(--panel)}
 header{border-bottom:1px solid var(--line)}h1{font-size:19px;margin:0 auto 0 0}
 button{padding:8px 11px;border:1px solid var(--line);border-radius:7px;background:var(--field);color:var(--ink);font-family:var(--font-ui);font-weight:700;cursor:pointer}
 button:hover{background:var(--field-hover)}button:disabled{background:var(--field-hover);color:var(--muted);cursor:default}
 label{display:flex;align-items:center;gap:6px;font-size:13px}
 input{width:7em;padding:7px;border:1px solid var(--line);border-radius:7px;font:inherit;background:var(--field);color:var(--ink);font-family:var(--font-ui)}
 #pattern-status{margin:0;padding:10px 14px;line-height:1.6}
 #pattern-error{margin:0 14px;color:var(--danger-ink)}
 #pattern-counts{margin:0 14px 8px;overflow:auto;flex:none;max-width:calc(100% - 28px)}
 #pattern-counts table{table-layout:fixed;border-spacing:0;font-size:12px;text-align:center}
 #pattern-counts th,#pattern-counts td{height:30px;padding:0;border:1px solid var(--line);background:var(--panel);white-space:nowrap}
 #pattern-counts tr>th:first-child{position:sticky;left:0;z-index:1;background:var(--field)}
 #pattern-counts button{width:100%;padding:6px;border:0;border-radius:0;background:var(--field)}
 #pattern-counts button[aria-pressed="true"]{background:var(--accent);color:var(--on-accent)}
 #pattern-selection{min-height:26px;padding:0 14px;font-size:13px;color:var(--accent-ink)}
 #pattern-hint{margin:0;padding:6px 14px;font-size:12px;color:var(--muted)}
 .wrap{flex:1;min-height:100px;min-width:0;padding:8px 12px 12px}
 .box{height:100%;position:relative;overflow:hidden;border:1px solid var(--line);border-radius:9px;background:var(--chart-bg)}
 canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
 [hidden]{display:none!important}
 @media(max-width:600px){header,.controls{padding:8px}.wrap{padding:6px}input{width:6em}}
  button:hover,#pattern-counts button:hover{background:var(--field-hover)}
 button[aria-pressed=true]:hover,#pattern-counts button[aria-pressed=true]:hover{background:var(--accent-hover)}
 button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
 </style></head><body>
 <header><h1>檢查花穿</h1><button id="pattern-close">關閉</button></header>
 <p id="pattern-status" role="status">正在分析草稿…</p>
 <div id="pattern-counts" hidden><table aria-label="各 Shaft 使用經紗根數"></table></div>
 <div id="pattern-controls" class="controls" hidden>
  <button data-pattern-zoom="out" aria-label="縮小">− 縮小</button>
  <button data-pattern-zoom="in" aria-label="放大">＋ 放大</button>
  <button data-pattern-zoom="fit">適合畫面</button>
  <form id="pattern-shaft-form"><label>Shaft <input id="pattern-shaft" type="number" min="1" step="1" required><button>選取</button></label></form>
  <button id="pattern-clear">清除選取</button>
  <form id="pattern-warp-form"><label>經紗位置 <input id="pattern-warp" type="number" min="1" step="1" required><button>定位</button></label></form>
 </div>
 <p id="pattern-selection" role="status"></p><p id="pattern-error" role="alert"></p>
 <p id="pattern-hint" hidden>上方為 Shaft，下方為經紗位置。點選編號或經紗可高亮同軸經紗；拖曳平移、滾輪縮放。縮小時編號間隔顯示，可放大或輸入經紗位置定位。預覽已移除外圍白邊，經緯重新從 1 編號；中間空白保留，全白草稿保留原尺寸。此視窗保留開啟當下的組織。</p>
 <div class="wrap"><div class="box"><canvas aria-label="花穿分析，經紗 1 在左、緯紗 1 在下"></canvas></div></div>
 </body></html>`);
    win.document.close();
    const doc = win.document,
      $ = (selector) => doc.querySelector(selector),
      controller = new AbortController();
    $('#pattern-close').onclick = () => win.close();
    win.addEventListener('pagehide', () => controller.abort(), { once: true });
    return {
      window: win,
      signal: controller.signal,
      progress(percent) {
        if (!win.closed) $('#pattern-status').textContent = '正在分析草稿… ' + percent + '%';
      },
      fail(error) {
        if (!win.closed) {
          $('#pattern-status').textContent = '無法完成花穿分析。';
          $('#pattern-error').textContent = error.message;
        }
      },
      show(analysis) {
        if (win.closed) return;
        const view = new PatternCheckCanvas($('canvas'), analysis, select);
        const shaftInput = $('#pattern-shaft'),
          warpInput = $('#pattern-warp');
        const counts = $('#pattern-counts');
        counts.hidden = false;
        const renderCounts = bindUsageTable(
          counts,
          analysis,
          'pattern-shaft',
          () => view.selected,
          select
        );

        function select(shaft) {
          view.selected = shaft;
          shaftInput.value = shaft || '';
          const count = shaft ? analysis.offsets[shaft] - analysis.offsets[shaft - 1] : 0;
          $('#pattern-selection').textContent = shaft
            ? 'Shaft ' + shaft + ' · 對應 ' + count.toLocaleString() + ' 根經紗'
            : '尚未選取 Shaft';
          view.draw();
          renderCounts();
        }
        $('#pattern-status').textContent =
          '依照目前花穿方式，使用 ' +
          analysis.n.toLocaleString() +
          ' 個 Shaft · 預覽 ' +
          analysis.width.toLocaleString() +
          ' 經 × ' +
          analysis.height.toLocaleString() +
          ' 緯';
        $('#pattern-controls').hidden = false;
        $('#pattern-hint').hidden = false;
        shaftInput.max = analysis.n;
        warpInput.max = analysis.width;
        shaftInput.disabled = analysis.n === 0;
        $('#pattern-shaft-form button').disabled = analysis.n === 0;
        $('#pattern-clear').onclick = () => select(0);
        $('#pattern-shaft-form').onsubmit = (event) => {
          event.preventDefault();
          if (shaftInput.checkValidity()) select(Number(shaftInput.value));
        };
        $('#pattern-warp-form').onsubmit = (event) => {
          event.preventDefault();
          if (!warpInput.checkValidity()) return;
          const column = Number(warpInput.value) - 1;
          view.zoom(Math.max(30, String(analysis.n).length * 7 + 8) / view.cell);
          view.x = (view.canvas.clientWidth + 46) / 2 - (column + .5) * view.cell;
          view.draw();
          const shaft = analysis.thread[column];
          $('#pattern-selection').textContent =
            '經紗 ' + (column + 1) + ' · Shaft ' + (shaft || '—');
        };
        $('[data-pattern-zoom="out"]').onclick = () => view.zoom(1 / 1.2);
        $('[data-pattern-zoom="in"]').onclick = () => view.zoom(1.2);
        $('[data-pattern-zoom="fit"]').onclick = () => view.fit();
        win.addEventListener('resize', () => {
          view.resize();
          renderCounts();
        });
        view.setData(data);
        select(0);
      }
    };
  }

  function showFormalUsage(view, host, index, selected = 0, page = 0) {
    view.usage = index;
    view.selectedShaft = selected;
    view.usagePage = page;
    if (!index) {
      host.replaceChildren();
      view.selectShaft = null;
      view.renderUsage = null;
      return;
    }
    const pageSize = 24;
    const main = !!view.pair;
    host.innerHTML =
      (main
        ? ''
        : '<div class="usage-title"></div><div class="usage-scroll"><table aria-label="各 Shaft 使用根數"></table></div>') +
      '<div class="usage-selection" hidden><span role="status"></span> <button data-page="-1">上一頁</button> <button data-page="1">下一頁</button> ' +
      (main ? '' : '<button data-clear>清除選取</button>') +
      '</div>';
    const title = host.querySelector('.usage-title'),
      info = host.querySelector('.usage-selection'),
      status = info.querySelector('span');
    if (title)
      title.textContent =
        (view.repeats ? '原始正式單位 · ' : '') + '共 ' + index.n.toLocaleString() + ' 個 Shaft';
    const table = main
      ? null
      : bindUsageTable(
          host.querySelector('.usage-scroll'),
          index,
          'usage-shaft',
          () => view.selectedShaft,
          (shaft) => select(shaft, 0)
        );
    view.renderUsage = table;
    view.selectShaft = (shaft) => select(shaft === view.selectedShaft ? 0 : shaft, 0);
    function select(shaft, currentPage) {
      const previous = view.selectedShaft;
      view.selectedShaft = shaft;
      view.usagePage = currentPage;
      info.hidden = !shaft;
      if (shaft) {
        const start = index.offsets[shaft - 1],
          count = index.offsets[shaft] - start,
          from = currentPage * pageSize,
          to = Math.min(count, from + pageSize);
        const positions = Array.from(
          index.positions.subarray(start + from, start + to),
          (col) => col + 1
        );
        status.textContent =
          'Shaft ' +
          shaft +
          ' · ' +
          count.toLocaleString() +
          ' 根 · 經紗位置' +
          (count > pageSize ? '（第 ' + (from + 1) + '～' + to + ' 筆）' : '') +
          '：' +
          (positions.join('、') || '無');
        for (const button of info.querySelectorAll('[data-page]')) {
          button.hidden = count <= pageSize;
          button.disabled = button.dataset.page === '-1' ? from === 0 : to === count;
        }
      }
      if (main) {
        view.pair.reflectSelection(previous, shaft);
        view.pair.layout();
      } else {
        table();
        if (view.canvas.clientWidth) view.resize();
      }
    }
    info.onclick = (event) => {
      const { page, clear } = event.target.dataset;
      if (clear !== undefined) select(0, 0);
      if (page) select(view.selectedShaft, view.usagePage + Number(page));
    };
    select(selected, page);
    if (!main && !view.usageObserver) {
      view.usageObserver = new view.win.ResizeObserver(() => {
        if (!host.clientWidth) return;
        view.renderUsage?.();
        // The main pair has its own layout. A popup shares its height with the panel.
        if (!view.pair && view.canvas.clientWidth) view.resize();
      });
      view.usageObserver.observe(host);
    }
  }

  function shaftCountsHtml(model) {
    const counts = root.Weave.core.countShaftMarks(model);
    return `<table><tr><th scope="row">Shaft</th>${counts.map((_, i) => `<th scope="col">${i + 1}</th>`).join('')}</tr><tr><th scope="row">經浮點數</th>${counts.map((n) => `<td>${n}</td>`).join('')}</tr></table>`;
  }

  // Keep 11px glyph height and fit the digits to the actual Shaft column.
  function shaftDigits(n) {
    return (
      '<span class="shaft-number" title="' +
      n +
      '"><span style="--digits:' +
      String(n).length +
      '">' +
      n +
      '</span></span>'
    );
  }
  function mainCountsHtml(counts, usage) {
    const heads = counts.map(
      (_, i) =>
        `<th scope="col"><button type="button" data-usage-shaft="${i + 1}" aria-label="Shaft ${i + 1}" aria-pressed="false">${shaftDigits(i + 1)}</button></th>`
    );
    const row = (label, values) =>
      '<tr><th scope="row">' +
      label +
      '</th>' +
      values.map((n) => '<td>' + shaftDigits(n) + '</td>').join('') +
      '</tr>';
    const uses = counts.map((_, i) => usage.offsets[i + 1] - usage.offsets[i]);
    return (
      '<table><tr><th scope="row">Shaft</th>' +
      heads.join('') +
      '</tr>' +
      row('使用根數', uses) +
      row('經浮點數', counts) +
      '</table>'
    );
  }

  function updateMain(model, views, doc = document) {
    views.shaft.counts = root.Weave.core.countShaftMarks(model);
    const usage = root.Weave.core.shaftUsage(model.thread, model.n);
    doc.querySelector('#shaft-counts').innerHTML = mainCountsHtml(views.shaft.counts, usage);
    const summary = doc.querySelector('#summary');
    const context = views.actual.canvas.getContext('2d');
    context.save();
    context.font = '9px ' + mainLabelFont;
    const labelPitch = Math.max(
      10,
      context.measureText(String(Math.max(model.thread.length, model.n))).width + 1
    );
    context.restore();
    const labelHeight = Math.ceil(model.rows.length * labelPitch + views.actual.bottom + 6);
    doc.querySelector('#chart-pair').style.setProperty('--chart-label-height', labelHeight + 'px');
    const total = model.actualMatrix.length * model.thread.length,
      marks = countMarks(model.actualMatrix);
    const metrics = `實際紋版：<strong>${model.thread.length} 經 × ${model.rows.length} 緯</strong> · Shafts：<strong>${model.n} 軸</strong>${model.cycle ? ` · 標示循環：<strong>${model.cycle} 緯</strong>` : ''} · 總格數：<strong>${total.toLocaleString()}</strong> · 經浮點：<strong>${marks.toLocaleString()}</strong> · 緯浮點：<strong>${(total - marks).toLocaleString()}</strong>`;
    const title = model.title
      ? `<strong class="chart-source-title" title="${escapeHtml(model.title)}">${escapeHtml(model.title)}</strong>`
      : '';
    summary.innerHTML = title + `<span class="chart-summary-values">${metrics}</span>`;
    summary.querySelector('.chart-summary-values').title =
      summary.querySelector('.chart-summary-values').textContent;
    showFormalUsage(views.actual, doc.querySelector('#formal-usage'), usage);
    views.actual.setData(model.actualMatrix, { thread: model.thread });
    views.shaft.setData(model.shaftMatrix);
    views.front.setData(model.actualMatrix);
    views.back.setData(model.actualMatrix);
    views.actual.fit();
    doc.querySelectorAll('#result-content .empty').forEach((element) => (element.hidden = true));
  }
  function prepareRestore(model, views, doc = document) {
    const charts = Object.values(views);
    const actual = views.actual,
      host = doc.querySelector('#formal-usage');
    const oldUsage = [actual.usage, actual.selectedShaft, actual.usagePage];
    const previous = charts.map((view) => ({
      view,
      data: view.data,
      thread: view.thread,
      yarnColors: view.yarnColors,
      rotated: view.rotated,
      manualView: view.manualView,
      fitCell: view.fitCell,
      repeats: view.repeats,
      counts: view.counts,
      drag: view.drag,
      cell: view.cell,
      x: view.x,
      y: view.y,
      toolsBelow: view.canvas.parentElement.classList.contains("tools-below"),
      pointer: view.yarnHints?.pointer
    }));
    const summary = doc.querySelector('#summary'),
      counts = doc.querySelector('#shaft-counts');
    const summaryNodes = [...summary.childNodes],
      countNodes = [...counts.childNodes];
    const countStyle = counts.getAttribute('style');
    const chartGrid = doc.querySelector('#chart-pair'),
      labelHeight = chartGrid.style.getPropertyValue('--chart-label-height');
    const empty = [...doc.querySelectorAll('#result-content .empty')];
    const visibility = empty.map((element) => element.hidden);
    return {
      apply() {
        for (const view of charts) {
          view.drag = null;
          if (view.yarnHints) {
            view.yarnHints.pointer = null;
            view.yarnHints.updateHover();
          }
        }
        if (model) {
          updateMain(model, views, doc);
          return;
        }
        showFormalUsage(actual, host, null);
        summary.textContent = '等待輸入';
        counts.replaceChildren();
        chartGrid.style.removeProperty('--chart-label-height');
        counts.style.removeProperty('--shaft-columns');
        for (const element of empty) element.hidden = false;
        for (const view of charts) {
          Object.assign(view, {
            data: null,
            thread: null,
            yarnColors: null,
            rotated: false,
            manualView: false,
            repeats: null,
            counts: undefined,
            cell: 12,
            x: 46,
            y: 10
          });
          reserveTools(view, false);
          view.draw();
        }
      },
      rollback() {
        for (const { view, pointer, toolsBelow, ...state } of previous) {
          reserveTools(view, toolsBelow);
          Object.assign(view, state);
          if (view.yarnHints) view.yarnHints.pointer = pointer;
        }
        summary.replaceChildren(...summaryNodes);
        counts.replaceChildren(...countNodes);
        chartGrid.style.setProperty('--chart-label-height', labelHeight);
        showFormalUsage(actual, host, ...oldUsage);
        if (countStyle === null) counts.removeAttribute('style');
        else counts.setAttribute('style', countStyle);
        empty.forEach((element, i) => (element.hidden = visibility[i]));
        for (const view of charts) view.draw();
      }
    };
  }
  // Presentation-only layout. It owns dimensions, never the committed model.
  function bindThreadToggle(view, button) {
    function sync() {
      const label = view.threadCollapsed ? '展開穿紗' : '收合穿紗';
      button.setAttribute('aria-label', (button.title = label));
      button.innerHTML =
        '<svg width="14" height="14" viewBox="0 0 16 16" style="vertical-align:middle" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="' +
        (view.threadCollapsed ? 'm4 6 4 4 4-4' : 'm4 10 4-4 4 4') +
        '"/></svg> ' +
        label;
      button.setAttribute('aria-expanded', String(!view.threadCollapsed));
    }
    button.addEventListener('click', () => {
      view.threadCollapsed = !view.threadCollapsed;
      sync();
      view.fit();
    });
    sync();
  }
  function createPair(views, doc) {
    const grid = doc.querySelector('.chart-grid'),
      a = views.actual,
      b = views.shaft,
      counts = doc.querySelector('#shaft-counts');
    const widthHandle = doc.querySelector('#chart-width-handle'),
      heightHandle = doc.querySelector('#chart-height-handle');
    let ratio = .5,
      gesture = null;
    b.fixedColumns = true;
    const pair = {
      get selectedShaft() {
        return a.selectedShaft;
      },
      get reverseRows() {
        return a.rotated;
      },
      get headerBottom() {
        return 2 + Math.max(a.threadHeight, counts.offsetHeight);
      },
      get manualView() {
        return a.manualView || b.manualView;
      },
      syncTools() {
        const height = Math.min(
          a.canvas.parentElement.clientHeight,
          b.canvas.parentElement.clientHeight
        );
        const top = 12 + Math.max(a.threadBand(height), counts.offsetHeight);
        const pitch = this.manualView ? a.pitch : this.fitPitch(height, top);
        const x = this.manualView ? a.x : Math.max(46, a.canvas.clientWidth - a.cols * pitch - 26);
        const needed = crossesTools(a, x, pitch) || crossesTools(b, 46, pitch);
        const changed = reserveTools(a, needed);
        return reserveTools(b, needed) || changed;
      },
      fitPitch(height, top) {
        return Math.max(
          .0001,
          Math.min(
            30,
            (a.canvas.clientWidth - 72) / a.cols,
            (b.canvas.clientWidth - 48) / b.cols,
            (height - top - a.bottom - 4) / a.rows
          )
        );
      },
      layout() {
        if (!a.canvas.clientWidth || !b.canvas.clientWidth) return;
        updateHeightValue();
        if (!this.manualView && a.data && b.data) this.fit();
        else {
          this.syncTools();
          a.resize();
          b.resize();
          styleCounts();
        }
      },
      reflectSelection(previous, shaft) {
        const rows = counts.querySelector('table')?.rows;
        if (rows)
          for (const n of [previous, shaft]) {
            if (!n) continue;
            for (const row of rows) row.cells[n]?.classList.toggle('selected-shaft', n === shaft);
            rows[0].cells[n]
              ?.querySelector('button')
              ?.setAttribute('aria-pressed', String(n === shaft));
          }
        b.draw();
      },
      fit() {
        a.manualView = b.manualView = false;
        counts.hidden = !!a.threadCollapsed && !b.editing;
        if (
          !a.data ||
          !b.data ||
          a.rows !== b.rows ||
          !a.canvas.clientWidth ||
          !b.canvas.clientWidth
        )
          return;
        this.syncTools();
        a.resize();
        b.resize();
        const height = Math.min(a.canvas.clientHeight, b.canvas.clientHeight),
          top = a.bodyTop;
        const cell = this.fitPitch(height, top);
        a.fitCell = a.cell = b.cell = cell;
        a.y = b.y =
          top + 2 + (a.threadHeight ? 0 : (height - top - a.bottom - 2 - a.rows * cell) / 2);
        a.x = Math.max(46, a.canvas.clientWidth - a.cols * cell - 26);
        b.x = 46;
        a.draw();
        b.draw();
        styleCounts();
      },
      alignFrom(view, oldTop = view.bodyTop) {
        const other = view === a ? b : a;
        other.cell = view.cell;
        if (view.manualView) a.manualView = b.manualView = true;
        if (this.syncTools()) {
          a.resize();
          b.resize();
        }
        view.y += view.bodyTop - oldTop;
        other.y = view.y;
        a.draw();
        b.draw();
        styleCounts();
      }
    };
    a.pair = b.pair = pair;
    bindThreadToggle(a, doc.querySelector('#toggle-thread'));
    counts.addEventListener('click', (event) => {
      if (b.editing) return;
      const cell = event.target.closest('td,th');
      a.selectShaft?.(cell?.cellIndex || 0);
    });
    let tap = null;
    b.canvas.addEventListener('pointerdown', (e) => {
      tap = !b.editing && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    });
    b.canvas.addEventListener('pointermove', (e) => {
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 4) tap = null;
    });
    for (const type of ['pointercancel', 'lostpointercapture'])
      b.canvas.addEventListener(type, () => (tap = null));
    b.canvas.addEventListener('pointerup', (e) => {
      const start = tap;
      tap = null;
      if (
        !start ||
        start.id !== e.pointerId ||
        b.editing ||
        !b.data ||
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4
      )
        return;
      const { x, y } = b.point(e),
        col = Math.floor((x - b.x) / b.pitch);
      const bottom = Math.min(b.canvas.clientHeight - b.bottom, b.y + b.rows * b.cell);
      const hit =
        x >= Math.max(46, b.x) &&
        col >= 0 &&
        col < b.cols &&
        y >= Math.max(b.bodyTop, b.y) &&
        y < bottom + 18;
      a.selectShaft?.(hit ? col + 1 : 0);
    });
    function styleCounts() {
      if (!b.data) return;
      counts.style.top = pair.headerBottom + 'px';
      counts.style.setProperty('--shaft-columns', b.cols);
      const table = counts.querySelector('table');
      if (table) {
        table.style.setProperty("--digit-space", String(Math.max(.1, (b.pitch - 2) / 6.7)));
        table.style.width = `${46 + b.cols * b.pitch}px`;
        table.style.marginLeft = `${b.x - 45}px`;
      }
    }
    function updateHeightValue() {
      const height = a.canvas.parentElement.offsetHeight;
      if (height) heightHandle.setAttribute('aria-valuenow', String(height));
    }
    function setRatio(next) {
      const width = Math.max(1, grid.clientWidth - 16),
        min = Math.min(220, width * .3) / width;
      ratio = Math.max(min, Math.min(1 - min, next));
      grid.style.setProperty('--left-column', `${ratio}fr`);
      grid.style.setProperty('--right-column', `${1 - ratio}fr`);
      widthHandle.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
      pair.layout();
    }
    function setHeight(next) {
      const height = Math.max(220, Math.min(1600, next));
      applyHeight(`${height}px`);
    }
    function applyHeight(value) {
      if (value) grid.style.setProperty('--chart-height', value);
      else grid.style.removeProperty('--chart-height');
      pair.layout();
    }
    function end(cancel = false) {
      if (!gesture) return;
      const old = gesture;
      gesture = null;
      old.handle.classList.remove('dragging');
      if (cancel) {
        if (old.handle === widthHandle) setRatio(old.ratio);
        else applyHeight(old.heightOverride);
      }
      if (old.handle.hasPointerCapture(old.id)) old.handle.releasePointerCapture(old.id);
    }
    for (const [handle, horizontal] of [
      [widthHandle, true],
      [heightHandle, false]
    ]) {
      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        end();
        gesture = {
          handle,
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          ratio,
          height: a.canvas.parentElement.getBoundingClientRect().height,
          heightOverride: grid.style.getPropertyValue('--chart-height')
        };
        handle.classList.add('dragging');
        handle.setPointerCapture(e.pointerId);
      });
      handle.addEventListener('pointermove', (e) => {
        if (gesture?.handle !== handle) return;
        if (horizontal)
          setRatio(gesture.ratio + (e.clientX - gesture.x) / Math.max(1, grid.clientWidth - 16));
        else setHeight(gesture.height + e.clientY - gesture.y);
      });
      handle.addEventListener('pointerup', () => end());
      handle.addEventListener('pointercancel', () => end(true));
      handle.addEventListener('lostpointercapture', () => end(true));
      handle.addEventListener('dblclick', () => {
        if (horizontal) setRatio(.5);
        else applyHeight('');
      });
      handle.addEventListener('keydown', (e) => {
        const delta = horizontal
          ? { ArrowLeft: -.025, ArrowRight: .025 }[e.key]
          : { ArrowUp: -20, ArrowDown: 20 }[e.key];
        if (delta === undefined) return;
        e.preventDefault();
        if (horizontal) setRatio(ratio + delta);
        else setHeight(a.canvas.parentElement.getBoundingClientRect().height + delta);
      });
    }
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && gesture) {
        e.preventDefault();
        end(true);
      }
    });
    doc.defaultView.addEventListener('blur', () => end(true));
  }

  // The inline editor projects an order onto the read-only shaft view. It returns
  // only that permutation; cancellation removes the projection, not model data.
  function requestShaftOrder(model, inputChanged, views, doc = document) {
    const view = views.shaft,
      canvas = view.canvas,
      card = canvas.closest('.chart-card'),
      counts = doc.querySelector('#shaft-counts');
    const panel = doc.querySelector('#shaft-order-panel'),
      hint = doc.querySelector('#shaft-order-hint');
    const normal = doc.querySelector('#shaft-normal-actions'),
      actions = doc.querySelector('#shaft-edit-actions');
    const confirm = doc.querySelector('#shaft-order-confirm'),
      cancel = doc.querySelector('#shaft-order-cancel');
    const numbers = root.Weave.core.countShaftMarks(model);
    let order = Array.from({ length: model.n }, (_, i) => i + 1),
      drag = null,
      finished = false;
    function render() {
      view.order = order;
      counts.innerHTML = `<table><tr><th scope="row">目前軸</th>${order.map((n) => `<th scope="col" data-shaft="${n}" title="拖曳目前軸 ${n}" class="${drag?.shaft === n ? 'dragging' : ''}">${shaftDigits(n)}</th>`).join('')}</tr><tr><th scope="row">新位置</th>${order.map((_, i) => `<th>${shaftDigits(i + 1)}</th>`).join('')}</tr><tr><th scope="row">經浮點數</th>${order.map((n) => `<td>${shaftDigits(numbers[n - 1])}</td>`).join('')}</tr></table>`;
      view.pair.layout();
    }
    function overlay(ctx) {
      if (!drag) return;
      const index = order.indexOf(drag.shaft),
        x = view.x + index * view.pitch;
      ctx.save();
      ctx.fillStyle = '#2457d626';
      ctx.fillRect(x, view.y, view.pitch, view.rows * view.cell);
      ctx.strokeStyle = '#2457d6';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, view.y, view.pitch, view.rows * view.cell);
      ctx.beginPath();
      ctx.moveTo(x, Math.max(0, view.y - 8));
      ctx.lineTo(x, Math.min(canvas.clientHeight - 46, view.y + view.rows * view.cell) + 8);
      ctx.stroke();
      ctx.restore();
    }
    function indexAt(e) {
      const rect = canvas.getBoundingClientRect();
      return Math.max(
        0,
        Math.min(model.n - 1, Math.floor((e.clientX - rect.left - view.x) / view.pitch))
      );
    }
    function down(e) {
      if (e.button !== 0 || drag) return;
      const th = e.target.closest('[data-shaft]');
      if (e.currentTarget === counts && !th) return;
      const rect = canvas.getBoundingClientRect();
      if (
        e.currentTarget === canvas &&
        (e.clientX < rect.left + view.x ||
          e.clientX >= rect.left + view.x + view.cols * view.pitch ||
          e.clientY < rect.top + view.y ||
          e.clientY >= rect.top + view.y + view.rows * view.cell)
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const host = e.currentTarget;
      drag = {
        shaft: th ? +th.dataset.shaft : order[indexAt(e)],
        before: [...order],
        host,
        id: e.pointerId
      };
      host.setPointerCapture(e.pointerId);
      render();
    }
    function move(e) {
      if (!drag) return;
      e.preventDefault();
      const from = order.indexOf(drag.shaft),
        to = indexAt(e);
      if (from !== to) {
        order.splice(from, 1);
        order.splice(to, 0, drag.shaft);
        render();
      }
      hint.textContent = `目前軸 ${drag.shaft} → 新位置 ${to + 1}；放開暫存，確認才提交。`;
    }
    function stop(revert = false) {
      if (!drag) return;
      const old = drag;
      drag = null;
      if (revert) order = old.before;
      if (old.host.hasPointerCapture(old.id)) old.host.releasePointerCapture(old.id);
      render();
      hint.textContent = revert
        ? '已取消這次拖曳；先前暫存順序保留。'
        : '順序僅暫存；按確認排列才提交。';
    }
    function up(e) {
      const rect = (drag?.host === canvas ? canvas : card).getBoundingClientRect();
      const top = rect.top + (drag?.host === canvas ? view.bodyTop : 0);
      stop(
        e.clientX < rect.left ||
          e.clientX >= rect.right ||
          e.clientY < top ||
          e.clientY >= rect.bottom
      );
    }
    const pointerCancel = () => stop(true),
      blur = () => stop(true);
    let finish;
    const escape = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(null);
      }
    };
    const save = () => finish([...order]),
      discard = () => finish(null);
    doc.querySelector('#toggle-thread').disabled = true;
    view.editing = true;
    view.drag = null;
    view.onDraw = overlay;
    card.classList.add('shaft-editing');
    normal.hidden = true;
    actions.hidden = false;
    panel.hidden = false;
    doc.querySelector('#shaft-order-message').textContent = inputChanged
      ? '文字與正式圖不同：本次以正式圖重排，確認後更新文字與穿紗。'
      : '拖曳上方軸號或黑白直列；確認才更新正式圖、文字與穿紗。';
    hint.textContent = '預設顯示全部緯列；順序僅暫存，Esc 可取消。';
    view.pair.fit();
    render();
    return new Promise((resolve) => {
      finish = (result) => {
        if (finished) return;
        finished = true;
        stop(true);
        for (const host of [canvas, counts]) {
          host.removeEventListener('pointerdown', down, true);
          host.removeEventListener('pointermove', move);
          host.removeEventListener('pointerup', up);
          host.removeEventListener('pointercancel', pointerCancel);
          host.removeEventListener('lostpointercapture', pointerCancel);
        }
        doc.removeEventListener('keydown', escape);
        doc.defaultView.removeEventListener('blur', blur);
        confirm.removeEventListener('click', save);
        cancel.removeEventListener('click', discard);
        doc.querySelector('#toggle-thread').disabled = false;
        view.order = null;
        view.editing = false;
        view.onDraw = null;
        card.classList.remove('shaft-editing');
        normal.hidden = false;
        actions.hidden = true;
        panel.hidden = true;
        counts.innerHTML = mainCountsHtml(view.counts, views.actual.usage);
        view.pair.reflectSelection(0, views.actual.selectedShaft);
        view.pair.fit();
        doc.querySelector('#reorder-shafts').focus();
        resolve(result);
      };
      for (const host of [canvas, counts]) {
        host.addEventListener('pointerdown', down, true);
        host.addEventListener('pointermove', move);
        host.addEventListener('pointerup', up);
        host.addEventListener('pointercancel', pointerCancel);
        host.addEventListener('lostpointercapture', pointerCancel);
      }
      doc.addEventListener('keydown', escape);
      doc.defaultView.addEventListener('blur', blur);
      confirm.addEventListener('click', save);
      cancel.addEventListener('click', discard);
      cancel.focus();
    });
  }

  root.Weave.charts = Object.freeze({
    MatrixCanvas,
    createViews,
    createControls,
    updateMain,
    openDetail,
    requestShaftOrder,
    prepareRestore,
    openPatternCheck,
    axisLabelLayout,
    columnLabels
  });
})(globalThis);
