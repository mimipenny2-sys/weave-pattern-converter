'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '../node_modules');
const { chromium } = require(path.join(packages, 'playwright'));

async function main() {
  const browser = await chromium.launch({
    // Keep canvas PNG snapshots on the same renderer across project reloads.
    args: ['--disable-accelerated-2d-canvas'],
    executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 1366, height: 599 } });
    page.setDefaultTimeout(6000);
    const errors = [], prompts = [];
    let accept = false;
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', async (dialog) => {
      prompts.push(dialog.message());
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    });
    await require('./project-file-fixture.cjs')(page);
    await page.addInitScript(() => {
      const picker = window.showSaveFilePicker;
      window.picks = 0;
      window.showSaveFilePicker = (options) => {
        window.picks++;
        return picker(options);
      };
      window.File = class extends File {
        constructor(parts, name, options) {
          if (name === '菱形斜紋示範.json' && typeof parts[0] === 'string') {
            window.sample = JSON.parse(parts[0]);
            if (window.damage) parts = [JSON.stringify({ ...window.sample, schemaVersion: 99 })];
          }
          super(parts, name, options);
        }
        async arrayBuffer() {
          if (window.delayDemo && this.name === '菱形斜紋示範.json') {
            await new Promise((resolve) => { window.resumeDemo = resolve; });
          }
          return super.arrayBuffer();
        }
      };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../index.html')).href);
    const top = page.locator('#load-demo'), link = page.locator('.demo-link');
    const status = (text) => page.locator('#project-save-status').filter({ hasText: text }).waitFor();
    const save = async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-project')]);
      await status('已儲存專案。');
      return JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    };
    const open = async (data) => {
      await page.locator('#project-file').setInputFiles({
        name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data))
      });
      await status('已開啟專案。');
    };
    const snapshot = () => page.evaluate(() => [
      ...['#project-name', '#source', '#threading'].map((s) => document.querySelector(s).value),
      ...['#current-file', '#result-content'].map((s) => document.querySelector(s).innerText),
      document.querySelector('#project-dirty').hidden,
      document.querySelector('#chart').toDataURL()
    ]);
    for (const [width, height] of [[1366, 599], [1366, 640], [800, 640]]) {
      await page.setViewportSize({ width, height });
      assert.equal(await page.getByRole('button', { name: '載入範例', exact: true }).count(), 1);
      assert.equal(await page.getByRole('button', { name: '範例', exact: true }).count(), 1);
      assert.ok(await top.evaluate((button) => {
        const save = document.querySelector('#save-project');
        return button.textContent === '範例' && button.previousElementSibling.id === 'save-project-as' &&
          button === document.querySelector('.project-actions button:last-of-type') &&
          getComputedStyle(button).backgroundColor === getComputedStyle(document.querySelector('#draw')).backgroundColor &&
          getComputedStyle(button).backgroundColor !== getComputedStyle(save).backgroundColor;
      }));
      assert.ok(await page.evaluate((height) => {
        const rects = [...document.querySelectorAll('.project-actions button')].map((b) => b.getBoundingClientRect());
        return document.querySelector('header').offsetHeight === height &&
          rects.length === 5 && rects.every((r) => r.width && r.top === rects[0].top && r.right <= innerWidth) &&
          document.documentElement.scrollWidth === innerWidth && document.documentElement.scrollHeight === innerHeight;
      }, width === 800 ? 76 : 48));
    }
    for (const button of [link, top]) {
      await page.keyboard.press('Tab');
      await button.focus();
      assert.ok(await button.evaluate((b) => b.matches(':focus-visible') && parseFloat(getComputedStyle(b).outlineWidth) > 0));
    }
    await page.keyboard.press('Enter');
    await status('已載入範例。');
    assert.ok(await link.isHidden());
    assert.equal(await page.inputValue('#project-name'), '菱形斜紋示範');
    assert.equal(await page.innerText('#current-file'), '目前檔案：未指定');
    assert.ok(await page.isVisible('.saved'));
    assert.ok(await page.isHidden('#project-dirty'));
    const sample = await page.evaluate(() => window.sample);
    const loaded = await snapshot();
    const data = await save();
    assert.equal(data.schemaVersion, 1);
    const { width, height, shaftCount, rows, thread } = data.formal;
    assert.deepEqual([width, height, shaftCount], [14, 14, 8]);
    assert.equal(thread.join(''), '12345678765432');
    assert.equal(rows.map((r) => r.join('')).join(' '), '1234 2345 3456 4567 5678 1678 1278 1238 1278 1678 5678 4567 3456 2345');
    const { warp, weft } = data.yarn;
    assert.deepEqual(warp.applied.cells.map((c) => [c.yarnCode, c.count, c.groupId]), [
      ['N', 1, warp.applied.groups[0].id], ['C', 1, warp.applied.groups[0].id]
    ]);
    assert.equal(warp.applied.groups[0].repeat, 7);
    assert.deepEqual(weft.applied.cells.map((c) => [c.yarnCode, c.count]), [['R', 14]]);
    assert.deepEqual([warp.applied.cycleLength, weft.applied.cycleLength], [14, 14]);
    assert.deepEqual([...warp.catalog, ...weft.catalog].map((c) => [c.code, c.color]),
      [['N', '#203764'], ['C', '#e8e2d0'], ['R', '#b5423a']]);
    await open(sample);
    assert.deepEqual(await snapshot(), loaded);
    assert.deepEqual(await save(), data);
    await page.fill('#project-name', '保留原專案');
    await page.fill('#source', '1.2');
    await page.locator('#project-dirty').waitFor();
    const dirty = await snapshot();
    await page.evaluate(() => { window.damage = true; });
    await top.click();
    await status('不支援此專案格式版本');
    assert.deepEqual(await snapshot(), dirty);
    assert.deepEqual(prompts, []);
    await page.evaluate(() => { window.damage = false; });
    await top.click();
    await status('已取消開啟專案');
    assert.match(prompts[0], /尚未儲存.*載入範例/);
    assert.deepEqual(await snapshot(), dirty);
    accept = true;
    await top.click();
    await status('已載入範例。');
    assert.equal(prompts.length, 2);
    assert.deepEqual(await snapshot(), loaded);
    assert.deepEqual(await save(), data);
    assert.equal(await page.evaluate(() => window.picks), 3);
    await page.click('#new-project');
    await link.click();
    await status('已載入範例。');
    assert.deepEqual(await snapshot(), loaded);
    await page.evaluate(() => { window.delayDemo = true; });
    await top.click();
    await page.waitForFunction(() => !!window.resumeDemo);
    await page.click('#new-project');
    await page.evaluate(() => window.resumeDemo());
    await page.waitForFunction(() => document.querySelector('#load-demo').disabled === false);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    assert.ok(await link.isVisible());
    assert.equal(await page.inputValue('#project-name'), '未命名專案');
    assert.deepEqual(errors, []);
    console.log('DEMO-1 passed');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
