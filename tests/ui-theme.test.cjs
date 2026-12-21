'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '../node_modules');
const {chromium} = require(path.join(packages, 'playwright'));

const root = path.resolve(__dirname, '..');
const baseline = process.env.WEAVE_UI_BASELINE_DIR;
const output = process.env.WEAVE_UI_EVIDENCE_DIR;
const windows = [[1366, 640], [800, 640]];
const report = {theme: [], excel: []};

const rgb = (hex) => 'rgb(' + hex.match(/../g).map(value => parseInt(value, 16)).join(', ') + ')';

async function expectColors(page, selector, foreground, background) {
  const colors = await page.locator(selector).first().evaluate((element) => {
    const style = getComputedStyle(element);
    return [style.color, style.backgroundColor];
  });
  assert.deepEqual(colors, [rgb(foreground), background==='transparent'?'rgba(0, 0, 0, 0)':rgb(background)], selector);
}

async function auditContrast(page, state) {
  const pairs = await page.evaluate(() => {
    const subjects = new Set(document.querySelectorAll('input:not([type=hidden]):not([type=color]):not([type=range]),textarea,select'));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data.trim() && !node.parentElement.closest('script, style, select, canvas')) subjects.add(node.parentElement);
    }
    function channels(value) {
      const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number);
      return {rgb:[r, g, b], alpha:a};
    }
    function luminance(rgb) {
      const linear = rgb.map((channel) => {
        const value = channel / 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      });
      return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
    }
    const results = [];
    for (const element of subjects) {
      if (!element.getClientRects().length) continue;
      const style = getComputedStyle(element);
      if (style.visibility !== 'visible') continue;
      const label = element.id || element.getAttribute('aria-label') || element.textContent.trim().slice(0, 55) || element.tagName;
      let backdrop = element;
      while (backdrop && channels(getComputedStyle(backdrop).backgroundColor).alpha === 0) backdrop = backdrop.parentElement;
      const background = backdrop ? channels(getComputedStyle(backdrop).backgroundColor).rgb : [255, 255, 255];
      const foreground = !element.value && element.placeholder ? getComputedStyle(element, '::placeholder').color : style.color;
      const a = luminance(channels(foreground).rgb);
      const b = luminance(background);
      results.push({label, ratio: (Math.max(a,b) + .05) / (Math.min(a,b) + .05)});
    }
    return results;
  });
  assert.ok(pairs.length > 0, state);
  const failures = pairs.filter(({ratio}) => ratio < 4.5);
  assert.deepEqual(failures, [], state + ' contrast below 4.5:1');
  report.theme.push({state, textSamples: pairs.length, minimumRatio: Math.min(...pairs.map(({ratio}) => ratio))});
}

async function capture(page, state, width) {
  const label = state + '-' + width;
  await auditContrast(page, label);
  if (output) await page.screenshot({path: path.join(output, label + '.png')});
}

async function generate(page) {
  await page.locator('#source').fill('1.2\n1\n0\n2.3\n3');
  await page.locator('#threading').fill('1.2.3.1');
  await page.locator('#draw').click();
  await page.locator('#xlsx-actual').waitFor({state:'visible'});
  await page.waitForFunction(() => !document.querySelector('#draw').disabled);
}

async function openPopup(page, button, width, height) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator(button).click()]);
  await popup.setViewportSize({width, height});
  return popup;
}

async function theme(context, width, height) {
  const page = await context.newPage();
  await page.setViewportSize({width, height});
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await expectColors(page, 'header', 'E9EDF1', '1D232B');
  await expectColors(page, '#project-name', 'F1F4F7', '2A313A');
  await expectColors(page, '.tab.active', '1D232B', 'D5DBE1');
  await capture(page, 'text', width);

  await generate(page);
  const detail = await openPopup(page, '[data-detail=actual]', width, height);
  await expectColors(detail, '.bar', '1B2028', 'DEE2E7');
  await capture(detail, 'detail', width);
  await detail.close();
  const expanded = await openPopup(page, '[data-expand=actual]', width, height);
  await expectColors(expanded, '[data-color=mono]', 'FFFFFF', '3B5875');
  await capture(expanded, 'repeat', width);
  await expanded.close();

  await page.locator('#source').fill('1.2\n1\n0\n2.3\n3\n2');
  await page.locator('#flip').click();
  await page.locator('#operation-confirm[open]').waitFor();
  await expectColors(page, '#operation-confirm', '1B2028', 'DEE2E7');
  assert.equal(await page.locator('#operation-confirm').evaluate((element) => getComputedStyle(element, '::backdrop').backgroundColor), 'rgba(29, 35, 43, 0.55)');
  await capture(page, 'confirm', width);
  await page.locator('#operation-confirm .confirm-actions [value=no]').click();

  await page.locator('[data-tab=drawing-panel]').click();
  await page.locator('#load-current').click();
  await page.locator('#canvas-lock').click();
  await page.mouse.move(1, 1);
  await expectColors(page, '#canvas-lock', 'FFFFFF', '3B5875');
  await page.locator('.drawing-tool-layout').scrollIntoViewIfNeeded();
  await capture(page, 'drawing', width);
  await page.locator('#custom-mark-color').click();
  await expectColors(page, '#mark-color-panel', '1B2028', 'DEE2E7');
  await capture(page, 'mark-colors', width);
  await page.keyboard.press('Escape');

  const pattern = await openPopup(page, '#check-pattern', width, height);
  await pattern.locator('#pattern-shaft').fill('1');
  await pattern.locator('#pattern-shaft-form button').click();
  await pattern.mouse.move(1, 1);
  await expectColors(pattern, '[data-pattern-shaft="1"]', 'FFFFFF', '3B5875');
  await capture(pattern, 'pattern-check', width);
  await pattern.close();

  await page.locator('#yarn-toggle').click();
  await page.locator('#yarn-add').click();
  await page.locator('.yarn-cell [data-field=yarnCode]').first().fill('T');
  await page.locator('.yarn-cell').first().click();
  await expectColors(page, '.yarn-row.active .yarn-direction', '1F3F5E', 'transparent');
  await page.locator('#yarn-editor').scrollIntoViewIfNeeded();
  await capture(page, 'yarn', width);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await page.close();
}

async function excelBytes(context, directory) {
  const page = await context.newPage();
  await page.goto(pathToFileURL(path.join(directory, 'index.html')).href);
  await generate(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {write: async ([item]) => {
      const payload = {};
      for (const type of item.types) payload[type] = Array.from(new Uint8Array(await (await item.getType(type)).arrayBuffer()));
      window.copied = payload;
    }}});
  });
  const all = {};
  for (const type of ['actual', 'shaft', 'front', 'back']) {
    const tab = page.locator(type === 'front' || type === 'back' ? '#chart-simulation-tab' : '#chart-pair-tab');
    if (await tab.count()) await tab.click();
    await page.evaluate(() => { window.copied = null; });
    await page.locator('#copy-'+type).click();
    await page.waitForFunction(() => window.copied !== null);
    const payload = await page.evaluate(() => window.copied);
    all[type+'-clipboard.html'] = Buffer.from(payload['text/html']);
    all[type+'-clipboard.txt'] = Buffer.from(payload['text/plain']);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#xlsx-'+type).click()]);
    all[type+'.xlsx'] = await fs.readFile(await download.path());
  }
  await page.close();
  return all;
}

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
  });
  report.browser = await browser.version();
  try {
    const context = await browser.newContext({acceptDownloads: true});
    await context.route(/^https?:/, (route) => route.abort());
    if (output) await fs.mkdir(output, {recursive:true});
    if (baseline) {
      const before = await excelBytes(context, baseline);
      const after = await excelBytes(context, root);
      assert.deepEqual(after, before, 'Excel clipboard HTML/plain and full XLSX bytes');
      for (const [file, bytes] of Object.entries(after)) {
        report.excel.push({file, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex')});
      }
    }
    for (const [width, height] of windows) await theme(context, width, height);
    if (output) await fs.writeFile(path.join(output, 'theme-and-excel.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('UI contrast: ' + report.theme.length + ' views in Chromium ' + report.browser + '; Excel byte comparisons: ' + report.excel.length);
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
