'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '../node_modules');
const {chromium} = require(path.join(packages, 'playwright'));

async function main() {
 const browser = await chromium.launch({
  executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true
 });
 const page = await browser.newPage({viewport: {width: 1440, height: 900}, deviceScaleFactor: 1});
 const errors = [], measurements = [];
 page.on('pageerror', error => errors.push(error.message));
 try {
  await page.addInitScript(() => {
   const getContext = HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext = function(...args) {
    const context = getContext.apply(this, args);
    if (this.id === 'drawing-grid' && context && !context.heightTest) {
     context.heightTest = true;
     const clear = context.clearRect, fill = context.fillRect;
     context.clearRect = function(...rect) {
      context.cells = [];
      return clear.apply(this, rect);
     };
     context.fillRect = function(...rect) {
      if (['#ffffff', '#1f2b3b'].includes(context.fillStyle)) {
       context.cells.push({color: context.fillStyle, rect});
      }
      return fill.apply(this, rect);
     };
    }
    return context;
   };
  });
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  await page.locator('[data-tab="drawing-panel"]').click();
  const canvas = page.locator('#drawing-grid');
  const fit = () => page.locator('#drawing-fit').click();
  const cells = () => canvas.evaluate(element => element.getContext('2d').cells);
  const dimensions = () => page.evaluate(() => ['warp-count', 'weft-count'].map(id => Number(document.getElementById(id).value)));
  async function size(count) {
   await page.locator('#warp-count').fill(String(count));
   await page.locator('#weft-count').fill(String(count));
   await page.locator('#create-drawing').click();
   await fit();
   assert.deepEqual(await dimensions(), [count, count]);
  }
  async function viewport(width, height) {
   await page.setViewportSize({width, height});
   await page.waitForFunction(() => {
    const canvas = document.getElementById('drawing-grid');
    return canvas.height === canvas.clientHeight && canvas.width === canvas.clientWidth;
   });
   await page.locator('.result-panel').evaluate(panel => panel.scrollTop = 0);
   const layout = await page.evaluate(() => {
    const bounds = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
     viewport: [innerWidth, innerHeight],
     toolsTop: bounds('.drawing-tool-layout').top,
     container: bounds('.drawing-wrap'),
     excelBottom: bounds('.excel-drawing-tools').bottom,
     threadingBottom: bounds('.thread-mode').bottom,
     finishBottom: bounds('#generate-text').bottom,
     horizontalOverflow: document.documentElement.scrollWidth > innerWidth
    };
   });
   assert.equal(layout.horizontalOverflow, false);
   measurements.push(layout);
   return layout;
  }
  await size(16);
  const help = page.locator('#drawing-help');
  const status = page.locator('.drawing-state #inspection-status');
  const instructions = help.locator('p:not(#inspection-status)');
  assert.equal(await page.locator('#drawing-input-panel .thread-mode').evaluate(element => element.previousElementSibling.classList.contains('excel-drawing-tools')), true);
  assert.equal(await help.isVisible(), false);
  assert.equal(await status.isVisible(), true);
  assert.equal(await instructions.isVisible(), false);
  await page.locator('[popovertarget=drawing-help].help').click();
  for (const paragraph of [status, instructions]) assert.equal(await paragraph.isVisible(), true);
  await page.locator('[popovertarget=drawing-help].help').click();
  assert.equal(await status.isVisible(), true);
  assert.equal(await instructions.isVisible(), false);
  for (const [width, height] of [[1366,600], [1280,720], [1366,768], [1440,900], [1920,1080]]) {
   const layout = await viewport(width, height);
   assert.ok(layout.toolsTop >= 0 && layout.container.top >= layout.toolsTop);
   assert.equal(layout.container.height, await page.locator('.result-panel').evaluate(e=>e.clientHeight-94));
   assert.ok(layout.threadingBottom > layout.excelBottom && layout.finishBottom > layout.threadingBottom);
   if (height === 600) {
    await fit();
    await page.locator('.drawing-wrap').evaluate(element => element.scrollIntoView({block:'center'}));
    const visible = await page.locator('.drawing-wrap').boundingBox();
    assert.ok(visible.y >= 0 && visible.y + visible.height <= height);
    await page.screenshot({path:path.join(root, '.verification/drawing-height-desktop.png')});
   }
  }
  await viewport(1440, 900);
  await fit();
  const box = await canvas.boundingBox();
  const {rect} = (await cells()).find(({rect}) => rect[1] > 100 && rect[1] < 135 && rect[0] > 140);
  const x = box.x + rect[0] + rect[2] / 2, y = box.y + rect[1] + rect[3] / 2;
  await page.mouse.click(x, y);
  await page.mouse.click(x, y, {button:'right'});
  const black = async () => (await cells()).find(cell => cell.color === '#1f2b3b')?.rect;
  const painted = await black();
  assert.ok(painted);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(previous => {
   const ctx = document.getElementById('drawing-grid').getContext('2d');
   return ctx.cells.some(cell => cell.color === '#1f2b3b' && cell.rect[2] > previous);
  }, painted[2]);
  const zoomed = await black();
  await page.mouse.down({button:'middle'});
  await page.mouse.move(x+24, y-12, {steps:4});
  await page.mouse.up({button:'middle'});
  const panned = await black();
  assert.ok(Math.abs(panned[0] - zoomed[0] - 24) < .01);
  assert.ok(Math.abs(panned[1] - zoomed[1] + 12) < .01);
  await page.locator('#inspection-mode').click();
  await page.mouse.move(0, 0);
  const before = await canvas.evaluate(element => element.toDataURL());
  await viewport(1440, 600);
  assert.deepEqual(await black(), panned);
  assert.deepEqual(await dimensions(), [16, 16]);
  assert.equal(await page.locator('#inspection-mode').getAttribute('aria-pressed'), 'true');
  await viewport(1440, 900);
  assert.deepEqual(await black(), panned);
  assert.equal(await canvas.evaluate(element => element.toDataURL()), before);
  await page.locator('#inspection-mode').click();
  await fit();
  assert.notDeepEqual(await black(), panned);
  await page.locator('[name="thread-mode"][value="pattern"]').check();
  assert.ok(await page.locator('[name="thread-mode"][value="pattern"]').isChecked());

  const originalHeight = (await page.locator('.drawing-wrap').boundingBox()).height;
  await size(100);
  assert.equal((await page.locator('.drawing-wrap').boundingBox()).height, originalHeight);
  assert.ok((await cells()).length > 0 && (await cells()).length <= 10000);
  const narrow = await viewport(390, 800);
  assert.ok(narrow.container.height >= 220 && narrow.container.height <= 440);
  await fit();
  const narrowCells = (await cells()).length;
  assert.ok(narrowCells > 0 && narrowCells < 10000);
  await page.locator('#drawing-panel').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(root, '.verification/drawing-height-narrow.png'), fullPage:true});
  assert.deepEqual(await dimensions(), [100, 100]);
  assert.deepEqual(errors, []);
  const result = {browser: await browser.version(), measurements, checks: [
   '1366 × 600 browser content area shows a drawing container filling the free space; help starts closed and toggles',
   'Wheel zoom and middle pan retained through shorter/taller viewport with same data and inspection state',
   'Fit and threading controls remain operable',
   '100 × 100 and narrow viewport retain bounded container and organization size'
  ]};
  await fs.writeFile(path.join(root, '.verification/drawing-height-report.json'), JSON.stringify(result, null, 2));
  console.log(result.checks.join('\n'));
 } finally {
  await browser.close();
 }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
