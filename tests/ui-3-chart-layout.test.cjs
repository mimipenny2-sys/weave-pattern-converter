'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '..', 'node_modules');
const {chromium} = require(path.join(packages, 'playwright'));
const output = process.env.WEAVE_UI_3_SCREENSHOTS;
const ids = ['chart', 'shaft-chart', 'simulation-front', 'simulation-back'];

function sample(rows) {
  return Array.from({length: rows}, (_, r) =>
    Array.from({length: 12}, (_, c) => c + 1).filter(n => (n + r) % 12 < 5).join('.')).join('\n');
}

const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const tab = (page, name) => page.locator('#chart-' + name + '-tab');
async function show(page, name) {
  await tab(page, name).click();
  await settle(page);
  assert.equal(await tab(page, name).getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#chart-' + (name === 'pair' ? 'simulation' : 'pair')).isHidden(), true);
}

async function generate(page, rows) {
  await page.locator('#source').fill(sample(rows));
  await page.locator('#threading').fill('1.2.3.4.5.6.7.8.9.10.11.12');
  await page.locator('#draw').click();
  await page.waitForFunction(() => !document.querySelector('#draw').disabled);
  await settle(page);
}

async function view(page, id) {
  return page.locator('#' + id).evaluate(canvas => {
    const v = canvas.testView, rect = canvas.getBoundingClientRect();
    return {x: v.x, y: v.y, cell: v.cell, width: rect.width, height: rect.height};
  });
}

async function aligned(page, fitted = false) {
  await settle(page);
  const state = await page.evaluate(() => {
    const [a, b] = ['chart', 'shaft-chart'].map(id => document.getElementById(id).testView);
    const [ar, br] = [a, b].map(v => v.canvas.getBoundingClientRect());
    return {
      rows: Array.from({length: a.rows}, (_, r) => Math.abs(ar.top + a.y + r * a.cell - br.top - b.y - r * b.cell)),
      centers: [...document.querySelectorAll('#shaft-counts tr')].flatMap(tr => [...tr.cells].slice(1).map((el, c) => {
        const rect = el.getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - br.left - b.x - (c + 0.5) * b.pitch);
      })),
      offsets: [ar.width - a.x - a.cols * a.pitch, b.x]
    };
  });
  assert.ok(state.rows.every(delta => delta <= 1), JSON.stringify(state.rows));
  assert.ok(state.centers.length && state.centers.every(delta => delta <= 1), JSON.stringify(state.centers));
  if (fitted) assert.deepEqual(state.offsets.map(Math.round), [26, 46]);
}

async function checkShaftStats(page, expected = ['Shaft', '使用根數', '經浮點數']) {
  const layout = await page.locator('#shaft-counts').evaluate(host => {
    const rect = element => {
      const {top, bottom} = element.getBoundingClientRect();
      return {top, bottom};
    };
    const rows = [...host.querySelectorAll('tr')].map(row => {
      const label = row.cells[0];
      const text = document.createRange();
      text.selectNodeContents(label);
      return {label: label.textContent, row: rect(row), text: rect(text)};
    });
    return {
      host: rect(host),
      canvas: rect(document.querySelector('#shaft-chart').parentElement),
      body: document.querySelector('#shaft-chart').getBoundingClientRect().top+document.querySelector('#shaft-chart').testView.bodyTop,
      viewport: rect(document.querySelector('.result-panel')),
      rows
    };
  });
  assert.deepEqual(layout.rows.map(item => item.label), expected);
  for (const {label, row, text} of layout.rows) {
    assert.ok(row.top >= layout.host.top && row.bottom <= layout.host.bottom &&
      row.top >= layout.viewport.top && row.bottom <= layout.viewport.bottom &&
      row.top >= layout.canvas.top && row.bottom <= layout.body && text.top >= layout.host.top && text.bottom <= layout.host.bottom,
    label + ' ' + JSON.stringify(layout));
  }
  return layout;
}

async function labels(page, id, rows) {
  const result = await page.locator('#' + id).evaluate(canvas => {
    const v = canvas.testView, rect = canvas.getBoundingClientRect();
    const bottom = Math.min(canvas.clientHeight - v.bottom, v.y + v.rows * v.cell);
    const text = canvas.testLabels.filter(label => /^\d+$/.test(label.value));
    return {
      warp: text.filter(label => label.y === bottom + v.warpLabelOffset).map(label => label.value),
      shafts: text.filter(label => label.y === bottom + v.shaftLabelOffset).map(label => label.value),
      weft: text.filter(label => label.x === v.x - 5 && label.y < bottom).map(label => label.value),
      labelBottom: rect.top + bottom + 16,
      viewportBottom: document.querySelector('footer').getBoundingClientRect().top,
      cell: v.cell, top: rect.top, height: rect.height, labelWidth: canvas.getContext('2d').measureText('11').width
    };
  });
  const columns = Array.from({length: 12}, (_, c) => String(c + 1));
  assert.deepEqual(result.warp, columns, id + ' ' + JSON.stringify(result));
  assert.deepEqual(result.weft, Array.from({length: rows}, (_, r) => String(id.endsWith('back') ? r + 1 : rows - r)), id + ' ' + JSON.stringify(result));
  if (id === 'chart') assert.deepEqual(result.shafts, []);
  assert.ok(result.labelBottom <= result.viewportBottom + 1, id + ' ' + JSON.stringify(result));
}

async function drag(page, start, end, release = true) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, {steps: 6});
  if (release) await page.mouse.up();
  await settle(page);
}

async function center(locator) {
  const rect = await locator.boundingBox();
  return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
}

async function screenshot(page, name) {
  if (output) await page.screenshot({path: path.join(output, name + '.png')});
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true
  });
  try {
    const page = await browser.newPage({viewport: {width: 1366, height: 640}, offline: true, acceptDownloads: true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.addInitScript(() => {
      const proto = CanvasRenderingContext2D.prototype;
      const clear = proto.clearRect, fill = proto.fillText;
      proto.clearRect = function (...args) {
        this.canvas.testLabels = [];
        return clear.apply(this, args);
      };
      proto.fillText = function (value, x, y, ...args) {
        this.canvas.testLabels?.push({value: String(value), x, y});
        return fill.call(this, value, x, y, ...args);
      };
    });
    await require('./project-file-fixture.cjs')(page);
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.evaluate(() => {
      const proto = Weave.charts.MatrixCanvas.prototype;
      const setData = proto.setData;
      proto.setData = function (...args) {
        this.canvas.testView = this;
        return setData.apply(this, args);
      };
    });
    if (output) await fs.mkdir(output, {recursive: true});
    assert.equal(await tab(page, 'pair').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#chart-simulation').isHidden(), true);
    // Check the full-height label density with the yarn panel folded.
    assert.equal(await page.locator('#yarn-toggle').getAttribute('aria-expanded'),'false');
    for (const rows of [12, 40]) {
      await show(page, 'pair');
      await generate(page, rows);
      await aligned(page, true);
      for (const id of ids.slice(0, 2)) await labels(page, id, rows);
      const stats = await checkShaftStats(page);
      if (rows === 40) {
        console.log('Shafts 1366×640: ' + JSON.stringify(stats));
        await screenshot(page, 'actual-shafts-1366x640');
      }
      await show(page, 'simulation');
      for (const id of ids.slice(2)) await labels(page, id, rows);
      if (rows === 40) await screenshot(page, 'simulation-1366x640');
    }
    console.log('12×12 and 12×40: every warp, weft and Shaft label visible at 1366×640');
    const frontControls = page.locator('[data-controls=front]');
    await frontControls.locator('[data-z=in]').click();
    const manualFront = await view(page, 'simulation-front');
    await show(page, 'pair');
    await show(page, 'simulation');
    assert.deepEqual(await view(page, 'simulation-front'), manualFront);
    await frontControls.locator('[data-z=fit]').click();
    await labels(page, 'simulation-front', 40);
    await tab(page, 'simulation').focus();
    await page.keyboard.press('ArrowLeft');
    await settle(page);
    assert.equal(await tab(page, 'pair').getAttribute('aria-selected'), 'true');
    await generate(page, 120);
    const large = await page.locator('#chart').evaluate(canvas => {
      const v = canvas.testView;
      const step = Weave.charts.axisLabelLayout(canvas.getContext('2d'), v.cell, v.rows);
      return {step, actual: canvas.testLabels.filter(label => label.x === v.x - 5 && /^\d+$/.test(label.value)).length};
    });
    assert.ok(large.step > 1);
    assert.equal(large.actual, Math.ceil(120 / large.step));
    await generate(page, 12);
    const iconButtons = page.locator('#result-content .chart-icon');
    assert.equal(await iconButtons.count(), 30);
    assert.ok(await iconButtons.evaluateAll(buttons => buttons.every(button =>
      button.title && button.getAttribute('aria-label') && button.querySelector('svg') &&
      (!button.closest('.zoom') || (()=>{
       const bar=button.closest('.zoom'),canvas=bar.parentElement.querySelector('canvas'),v=canvas.testView;
       if(!bar.offsetWidth)return true;
       const c=canvas.getBoundingClientRect(),b=bar.getBoundingClientRect();
       return b.top>=c.bottom||b.right<=c.left+v.x-32||b.left>=c.left+v.x+v.cols*v.pitch;
      })()))));
    const controls = page.locator('[data-controls=actual]');
    const initial = await view(page, 'chart');
    await controls.locator('[data-z=in]').click();
    assert.ok((await view(page, 'chart')).cell > initial.cell);
    await controls.locator('[data-z=out]').click();
    await aligned(page);
    const from = await center(page.locator('#chart'));
    await drag(page, from, {x: from.x - 20, y: from.y - 15});
    const manual = await view(page, 'chart');
    assert.notEqual(manual.x, initial.x);
    await show(page, 'simulation');
    await show(page, 'pair');
    assert.deepEqual(await view(page, 'chart'), manual);
    const width = page.locator('#chart-width-handle');
    const widthPoint = await center(width);
    await drag(page, widthPoint, {x: widthPoint.x + 55, y: widthPoint.y});
    const wider = await view(page, 'chart');
    assert.ok(wider.width > manual.width);
    assert.deepEqual([wider.x, wider.y, wider.cell], [manual.x, manual.y, manual.cell]);
    await aligned(page);
    await page.setViewportSize({width: 1280, height: 640});
    await settle(page);
    const resized = await view(page, 'chart');
    assert.deepEqual([resized.x, resized.y, resized.cell], [manual.x, manual.y, manual.cell]);
    await controls.locator('[data-z=fit]').click();
    await aligned(page, true);
    await width.dblclick();
    await aligned(page, true);
    const height = page.locator('#chart-height-handle');
    await height.scrollIntoViewIfNeeded();
    const heightPoint = await center(height);
    await drag(page, heightPoint, {x: heightPoint.x, y: heightPoint.y - 35});
    assert.ok((await view(page, 'chart')).height < initial.height);
    await aligned(page, true);
    await height.dblclick();
    await aligned(page, true);
    await page.locator('[data-rotate=actual]').click();
    assert.equal(await page.locator('[data-rotate=actual]').getAttribute('aria-pressed'), 'true');
    for (const selector of ['[data-detail=actual]', '[data-expand=actual]']) {
      const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator(selector).click()]);
      await popup.locator('canvas').waitFor();
      await popup.close();
    }
    await page.locator('[data-rotate=actual]').click();
    await page.locator('#shaft-counts [data-usage-shaft="2"]').click();
    assert.equal(await page.locator('#shaft-counts [data-usage-shaft="2"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#chart').evaluate(c => c.testView.selectedShaft), 2);
    assert.equal(await page.locator('#shaft-chart').evaluate(c => c.testView.pair.selectedShaft), 2);
    console.log('Five canvas controls, two popup actions, view persistence, dividers and 5B selection');
    await page.locator('#reorder-shafts').click();
    await checkShaftStats(page, ['目前軸', '新位置', '經浮點數']);
    const counts = page.locator('#shaft-counts');
    const head = n => center(counts.locator('[data-shaft="' + n + '"]'));
    const order = () => counts.locator('[data-shaft]').evaluateAll(cells => cells.map(cell => Number(cell.dataset.shaft)));
    await drag(page, await head(1), await head(5));
    const staged = await order();
    assert.equal(staged[4], 1);
    await width.focus();
    await page.keyboard.press('ArrowRight');
    await aligned(page, true);
    assert.deepEqual(await order(), staged);
    const shaftPoint = n => page.locator('#shaft-chart').evaluate((canvas, n) => {
      const rect = canvas.getBoundingClientRect(), v = canvas.testView;
      return {x: rect.left + v.x + (n - 0.5) * v.pitch, y: rect.top + v.y + v.cell / 2};
    }, n);
    const shaftFrom = await shaftPoint(1), shaftTo = await shaftPoint(3);
    await drag(page, shaftFrom, shaftTo, false);
    assert.notDeepEqual(await order(), staged);
    await page.mouse.move(shaftTo.x, shaftTo.y - 50);
    await page.mouse.up();
    assert.deepEqual(await order(), staged);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#shaft-edit-actions').isHidden(), true);
    assert.equal(await page.locator('#threading').inputValue(), '1.2.3.4.5.6.7.8.9.10.11.12');
    await page.locator('#reorder-shafts').click();
    await drag(page, await shaftPoint(1), await shaftPoint(3));
    await page.locator('#shaft-order-confirm').click();
    await page.waitForFunction(() => document.querySelector('#threading').value.startsWith('3.1.2.'));
    await aligned(page, true);
    console.log('Both Shaft drag origins, leaving the canvas, Escape, confirmation and resizing during reorder');
    await page.setViewportSize({width: 800, height: 640});
    await show(page, 'pair');
    await screenshot(page, 'actual-shafts-800x640');
    await show(page, 'simulation');
    await screenshot(page, 'simulation-800x640');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 800);
    await show(page, 'pair');
    const longTitle = '織造文件標題'.repeat(30);
    await page.locator('#file').setInputFiles({
      name: 'charts.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(longTitle + '\n穿紗：1.2.3\n紋版：1.3\n2\n共2緯一循環')
    });
    const title = page.locator('#summary .chart-source-title');
    await title.waitFor();
    assert.equal(await title.getAttribute('title'), longTitle);
    assert.equal(await title.textContent(), longTitle);
    assert.ok(await title.evaluate(node => node.scrollWidth > node.clientWidth &&
      getComputedStyle(node).textOverflow === 'ellipsis' && node === node.parentElement.firstElementChild));
    if (process.env.WEAVE_UI_BASELINE_DIR) {
      const old = await browser.newPage({offline: true, acceptDownloads: true});
      await require('./project-file-fixture.cjs')(old);
      await old.goto(pathToFileURL(path.join(process.env.WEAVE_UI_BASELINE_DIR, 'index.html')).href);
      await old.locator('#source').fill(sample(12));
      await old.locator('#threading').fill('1.2.3.4.5.6.7.8.9.10.11.12');
      await old.locator('#draw').click();
      await old.waitForFunction(() => !document.querySelector('#draw').disabled);
      const saved = async target => {
        const [download] = await Promise.all([target.waitForEvent('download'), target.locator('#save-project').click()]);
        return fs.readFile(await download.path());
      };
      const legacy = await saved(old);
      assert.equal(JSON.parse(legacy).schemaVersion, 1);
      await page.locator('#project-file').setInputFiles({name: 'old-main.json', mimeType: 'application/json', buffer: legacy});
      await page.waitForFunction(() => document.querySelector('#chart').testView?.rows === 12);
      assert.deepEqual(JSON.parse(await saved(page)), JSON.parse(legacy));
      await old.close();
      console.log('A project saved by baseline main opens and re-exports with the same JSON data');
    }
    assert.deepEqual(errors, []);
    console.log('Chromium engine ' + await browser.version() + ', file://, screenshots at 1366×640 and 800×640');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
