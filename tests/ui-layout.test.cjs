'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '../node_modules');
const {chromium} = require(path.join(packages, 'playwright'));

const charts = '#chart, #shaft-chart, .chart-grid .zoom button';
const selectedSource = page => page.locator('[data-import-source][aria-pressed=true]').getAttribute('data-import-source');
const syncText = page => page.locator('#formal-sync').textContent();
const position = page => page.locator('#formal-dimensions').textContent();
const plotHeight = page => page.locator('#chart').evaluate(canvas => canvas.parentElement.offsetHeight);
const resultTop = page => page.locator('.result-panel').evaluate(panel => panel.scrollTop);

async function checkViewport(page, width) {
  const layout = await page.evaluate(() => {
    const panel = document.querySelector('.result-panel');
    const sidebar = document.querySelector('.input-panel');
    return {
      width: innerWidth,
      pageWidth: document.documentElement.scrollWidth,
      pageHeight: document.documentElement.scrollHeight,
      height: innerHeight,
      pageScroll: scrollY,
      panels: [sidebar.getBoundingClientRect().right, panel.getBoundingClientRect().left],
      scrollable: [sidebar, panel].every(element => getComputedStyle(element).overflowY === 'auto'),
      footerBottom: document.querySelector('footer').getBoundingClientRect().bottom,
    };
  });
  assert.equal(layout.width, width);
  assert.equal(layout.pageWidth, width);
  assert.equal(layout.pageHeight, layout.height);
  assert.equal(layout.pageScroll, 0);
  assert.equal(layout.panels[0], layout.panels[1]);
  assert.equal(layout.scrollable, true);
  assert.equal(layout.footerBottom, layout.height);
}

async function fullyVisible(page, selector) {
  const clipped = await page.locator(selector).evaluateAll(elements => {
    const panel = document.querySelector('.result-panel').getBoundingClientRect();
    const footer = document.querySelector('footer').getBoundingClientRect();
    return elements.filter(element => {
      const box = element.getBoundingClientRect();
      return !box.width || !box.height || box.top < panel.top || box.left < panel.left ||
        box.right > panel.right || box.bottom > Math.min(panel.bottom, footer.top);
    }).map(element => element.id || element.textContent);
  });
  assert.deepEqual(clipped, [], `Clipped in current viewport: ${selector}`);
}

async function hoverFirstCell(page, id) {
  const point = await page.locator(id).evaluate(canvas => {
    const rect = canvas.getBoundingClientRect();
    const view = canvas.testView;
    const visualRow = view.type === 'back' ? 0 : view.rows - 1;
    return {
      x: rect.left + view.x + view.pitch / 2,
      y: rect.top + view.y + (visualRow + 0.5) * view.cell,
    };
  });
  await page.mouse.move(point.x, point.y);
}

async function drop(page, {name, type, content, url} = {}) {
  await page.evaluate(({name, type, content, url}) => {
    const transfer = new DataTransfer();
    if (name) transfer.items.add(new File([content], name, {type}));
    if (url) transfer.setData('text/uri-list', url);
    document.querySelector('footer').dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: transfer,
    }));
  }, {name, type, content, url});
}

async function checkDrawingLayout(browser, height, screenshot) {
  const page = await browser.newPage({viewport: {width: 1366, height}});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const toolbar = '.drawing-tool-layout, .draw-tools button, .mark-tools button, .drawing-inspection-actions button:not(#generate-compact)';
  const drawingTab = page.locator('[data-tab="drawing-panel"]');
  const textTab = page.locator('[data-tab="text-panel"]');
  const canvas = page.locator('#drawing-grid');

  async function scrollDown() {
    assert.ok(await page.locator('.result-panel').evaluate(panel => {
      panel.scrollTop = panel.scrollHeight;
      return panel.scrollTop;
    }) > 0);
  }
  async function checkAtTop() {
    assert.equal(await resultTop(page), 0);
    await fullyVisible(page, toolbar);
  }
  async function checkTwelveByTwelve() {
    await fullyVisible(page, '#drawing-grid');
    const plot = await canvas.evaluate(element => {
      const ctx = element.getContext('2d');
      return {
        grid: ctx.cells,
        labels: ctx.axes,
        width: element.clientWidth,
        height: element.clientHeight,
      };
    });
    assert.equal(plot.grid.length, 144);
    const [x, y, w, h] = plot.grid[0];
    for (const [cx, cy, cw, ch] of plot.grid) {
      assert.ok(cx >= 0 && cy >= 0 && cx + cw <= plot.width + 0.01 && cy + ch <= plot.height + 0.01);
    }
    for (const axis of ['right', 'center']) {
      const labels = plot.labels.filter(label => label.align === axis);
      assert.deepEqual(labels.map(label => label.number), Array.from({length:12}, (_, n) => n+1));
      assert.ok(labels.every(label => label.x >= 0 && label.x < plot.width &&
        label.y >= 0 && label.y + 12 <= plot.height));
    }
    return {x: x + w / 2, y: y + h / 2};
  }

  try {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        const ctx = original.apply(this, args);
        if (this.id !== 'drawing-grid' || !ctx || ctx.layoutProbe) return ctx;
        ctx.layoutProbe = true;
        const {clearRect, fillRect, fillText} = ctx;
        ctx.clearRect = function (...rect) {
          this.cells = [];
          this.axes = [];
          return clearRect.apply(this, rect);
        };
        ctx.fillRect = function (...rect) {
          if (['#ffffff', '#1f2b3b'].includes(this.fillStyle)) this.cells.push(rect);
          return fillRect.apply(this, rect);
        };
        ctx.fillText = function (text, x, y, ...rest) {
          if (/^\d+$/.test(text)) this.axes.push({number: Number(text), x, y, align: this.textAlign});
          return fillText.call(this, text, x, y, ...rest);
        };
        return ctx;
      };
    });
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    // The compact results can fit without scrolling. Give the formal panel enough
    // overflow to exercise the scroll reset when opening and returning from drawing.
    await page.locator('#result-content').evaluate(panel => {
      const spacer = document.createElement('div');
      spacer.style.height = '160px';
      panel.append(spacer);
    });
    await page.locator('#source').fill(Array.from({length:12}, (_, row) =>
      Array.from({length:12}, (_, col) => col + 1).filter(col => (row + col) % 2).join('.')).join('\n'));
    await page.locator('#draw').click();
    await page.locator('#formal-sync').getByText('文字與紋版已同步').waitFor();
    await scrollDown();
    await drawingTab.click();
    await checkAtTop();
    await checkTwelveByTwelve();

    // Ensure scroll coverage even when the compact drawing workspace fits.
    await page.locator('#drawing-panel').evaluate(panel => {
      const spacer = document.createElement('div');
      spacer.style.height = '220px';
      panel.append(spacer);
    });
    await scrollDown();
    await fullyVisible(page, toolbar);
    await textTab.click();
    assert.equal(await resultTop(page), 0);
    await fullyVisible(page, charts);
    await scrollDown();
    await drawingTab.click();
    await checkAtTop();

    await scrollDown();
    await page.locator('#warp-count').fill('13');
    await page.locator('#create-drawing').click();
    await checkAtTop();
    await scrollDown();
    await page.locator('#load-current').click();
    await checkAtTop();
    assert.equal(await page.locator('#warp-count').inputValue(), '12');
    const cell = await checkTwelveByTwelve();
    await canvas.click({position:cell, button:'right'});
    assert.equal(await page.locator('#clear-marks').isEnabled(), true);
    await scrollDown();
    await page.locator('#clear-marks').click();
    await checkAtTop();
    assert.equal(await page.locator('#clear-marks').isDisabled(), true);
    await checkTwelveByTwelve();
    await screenshot('drawing-1366x' + height, page);
    if (height === 768) {
      await page.setViewportSize({width:1366,height:640});
      await page.waitForFunction(() => {
        const canvas = document.querySelector('#drawing-grid');
        return canvas.height === canvas.clientHeight;
      });
      await checkAtTop();
      await checkTwelveByTwelve();
    }

    const grip = page.locator('#drawing-resize');
    const manualHeight = () => page.locator('.drawing-wrap').evaluate(element => element.style.height);
    await grip.press('ArrowDown');
    const appliedHeight = await manualHeight();
    assert.ok(parseInt(appliedHeight, 10) > 360);
    await textTab.click();
    await drawingTab.click();
    await checkAtTop();
    assert.equal(await manualHeight(), appliedHeight);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  try {
    const page = await browser.newPage({viewport: {width: 1366, height: 640}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.WEAVE_OCR_ENDPOINT = 'https://example.invalid/ocr-test';
      window.JSZip = {loadAsync: async () => { throw new Error('PPTX routing fixture'); }};
      window.Tesseract = {
        createWorker: async (_language, _mode, {logger}) => ({
          setParameters: async () => {},
          recognize: async () => {
            logger({status: 'recognizing text', progress: 0.5});
            return new Promise(() => {});
          },
          terminate: async () => {},
        }),
      };
    });
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.evaluate(() => {
      const prototype = Weave.charts.MatrixCanvas.prototype;
      const setData = prototype.setData;
      prototype.setData = function (...args) {
        this.canvas.testView = this;
        return setData.apply(this, args);
      };
    });
    assert.equal(await syncText(page), '尚未產生紋版');
    assert.equal(await selectedSource(page), 'word-source');
    await page.locator('#source').fill('1\n2\n1.2\n2');
    await page.locator('#threading').fill('2.1.2.1');
    await page.locator('#draw').click();
    await page.locator('#formal-sync').getByText('文字與紋版已同步').waitFor();
    assert.equal(await resultTop(page), 0);
    await checkViewport(page, 1366);
    await fullyVisible(page, charts);
    await hoverFirstCell(page, '#chart');
    assert.equal(await position(page), '緯 1 ／ 經 1 ／ Shaft 2');
    await hoverFirstCell(page, '#shaft-chart');
    assert.equal(await position(page), '緯 1 ／ 經 — ／ Shaft 1');
    await page.mouse.move(15, 20);
    assert.equal(await position(page), '緯 — ／ 經 — ／ Shaft —');
    await page.locator('#threading').fill('1.2.1.2');
    await page.locator('#formal-sync').getByText('文字與紋版未同步').waitFor();
    await page.locator('#threading').fill('2.1.2.1');
    await page.locator('#formal-sync').getByText('文字與紋版已同步').waitFor();

    const screenshotDir = process.env.WEAVE_UI_LAYOUT_SCREENSHOTS;
    async function screenshot(name, target = page) {
      if (!screenshotDir) return;
      await fs.mkdir(screenshotDir, {recursive: true});
      await target.screenshot({path: path.join(screenshotDir, name + '.png')});
    }
    await screenshot('text-1366');

    const heightHandle = page.locator('#chart-height-handle');
    const autoHeight = await plotHeight(page);
    const box = await heightHandle.boundingBox();
    assert.ok(box.y + box.height < 614, 'height handle should be available at the default height');
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 38, {steps: 4});
    await page.mouse.up();
    const manualHeight = await plotHeight(page);
    assert.ok(manualHeight > autoHeight + 30);
    await page.setViewportSize({width: 1366, height: 740});
    assert.equal(await plotHeight(page), manualHeight);
    await heightHandle.dblclick();
    assert.ok(await plotHeight(page) > manualHeight);
    await page.setViewportSize({width: 800, height: 640});
    await page.locator('.result-panel').evaluate(panel => { panel.scrollTop = 0; });
    await checkViewport(page, 800);
    await screenshot('text-800');
    for (const width of [800, 1366]) {
      await page.setViewportSize({width, height: 640});
      await page.locator('#collapse-input').click();
      await page.locator('.result-panel').evaluate(panel => { panel.scrollTop = 0; });
      await screenshot('collapsed-' + width);
      await page.locator('#collapse-input').click();
      await page.locator('[data-tab="drawing-panel"]').click();
      await page.locator('#create-drawing').click();
      await page.locator('.result-panel').evaluate(panel => { panel.scrollTop = 0; });
      await screenshot('drawing-' + width);
      await page.locator('[data-tab="text-panel"]').click();
    }

    await page.locator('[data-import-source="url-source"]').click();
    await page.locator('#image-url').fill('https://example.invalid/kept.png');
    await page.locator('[data-import-source="media-source"]').click();
    assert.equal(await page.locator('#url-source').isHidden(), true);
    await page.locator('[data-import-source="url-source"]').click();
    assert.equal(await page.locator('#image-url').inputValue(), 'https://example.invalid/kept.png');
    assert.equal(await page.locator('#source').inputValue(), '1\n2\n1.2\n2');

    for (const sample of [
      {name: 'pattern.txt', type: 'text/plain', content: '1\n2', tab: 'word-source'},
      {name: 'pattern.doc', type: 'application/msword', content: '紋版：\n1\n2\n共2緯一循環', tab: 'word-source'},
      {name: 'pattern.ppt', type: 'application/vnd.ms-powerpoint', content: '1\n2', tab: 'media-source'},
      {name: 'pattern.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        content: 'invalid fixture for routing only', tab: 'media-source'},
    ]) {
      await page.locator('[data-import-source="url-source"]').click();
      await drop(page, sample);
      assert.equal(await selectedSource(page), sample.tab, sample.name);
      await page.locator('#cancel-import').waitFor({state: 'hidden'});
      if (sample.name.endsWith('.txt')) {
        await page.locator('#import-status').getByText('文件讀取完成。').waitFor();
        assert.equal(await resultTop(page), 0);
        await fullyVisible(page, charts);
      }
    }

    await heightHandle.focus();
    for (let step = 0; step < 8; step++) await page.keyboard.press('ArrowDown');
    await page.locator('.result-panel').evaluate(panel => { panel.scrollTop = panel.scrollHeight; });
    assert.ok(await resultTop(page) > 0);
    await drop(page, {name: 'image.png', type: 'image/png', content: 'OCR test stub'});
    assert.equal(await selectedSource(page), 'media-source');
    await page.locator('#import-status').getByText(/正在辨識圖片.*50%/).waitFor();
    assert.equal(await resultTop(page), 0);
    await fullyVisible(page, '#import-status, #cancel-import, #cloud-ocr');
    await screenshot('import-progress-1366');
    await page.locator('#cancel-import').click();
    await page.locator('#import-status').getByText('辨識已取消。').waitFor();
    const droppedImage = await page.evaluate(() => document.createElement('canvas').toDataURL());
    await drop(page, {url: droppedImage});
    assert.equal(await selectedSource(page), 'url-source');
    assert.equal(await page.locator('#image-url').inputValue(), 'https://example.invalid/kept.png');
    await page.locator('#import-status').getByText(/正在辨識圖片.*50%/).waitFor();
    await fullyVisible(page, '#import-status, #cancel-import, #cloud-ocr');
    await page.locator('#cancel-import').click();
    for (const height of [640, 768]) await checkDrawingLayout(browser, height, screenshot);
    assert.deepEqual(errors, []);
    console.log('UI-2: viewport, default and manual chart height, import tabs and drop, visible feedback, coordinates and sync, sticky drawing tools and twelve visible axes PASS');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
