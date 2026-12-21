'use strict';
// Captures the README screenshots from the bundled examples. Needs Playwright and a Chromium-based browser.
// Usage: WEAVE_TEST_BROWSER=/path/to/chrome WEAVE_TEST_PACKAGES=/path/to/node_modules node tools/capture-screenshots.cjs
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
function dependency(name) {
  try { return require(name); }
  catch (_) { return require(path.join(process.env.WEAVE_TEST_PACKAGES || '', name)); }
}
const {chromium} = dependency('playwright');
const out = name => path.join(root, 'assets', name);

async function main() {
  const browser = await chromium.launch({executablePath: process.env.WEAVE_TEST_BROWSER, headless: true});
  const page = await browser.newPage({viewport: {width: 1366, height: 768}, deviceScaleFactor: 1});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);

  await page.locator('#project-file').setInputFiles(path.join(root, 'examples', 'demo-project.json'));
  await page.waitForFunction(() => !document.querySelector('#summary').textContent.includes('等待輸入'));
  await page.waitForTimeout(600);
  await page.screenshot({path: out('shot-1-main.png')});

  // Simulation tab, colored front and back.
  await page.getByText('模擬圖（正面／背面）', {exact: true}).first().click();
  for (const side of ['front', 'back']) {
    await page.locator(`[data-simulation="${side}"][data-simulation-mode="color"]`).click();
  }
  await page.waitForTimeout(500);
  await page.screenshot({path: out('shot-2-simulation.png')});

  // Drawing page with the formal pattern loaded as a draft.
  await page.getByRole('button', {name: '繪製紋版', exact: true}).first().click();
  await page.locator('#load-current').click();
  await page.waitForTimeout(600);
  await page.screenshot({path: out('shot-3-drawing.png')});

  // Every bundled sample must import through the real file input and produce the expected size.
  await page.getByRole('button', {name: '匯入／輸入文字', exact: true}).first().click();
  const expected = {'twill-2-2': '4 經 × 4 緯', herringbone: '6 經 × 4 緯', 'satin-5': '5 經 × 5 緯', 'diamond-8': '14 經 × 14 緯'};
  for (const [name, size] of Object.entries(expected)) {
    await page.locator('#file').setInputFiles(path.join(root, 'examples', `${name}.txt`));
    await page.waitForFunction(s => document.querySelector('#summary').textContent.replace(/\s/g, '').includes(s.replace(/\s/g, '')), size, {timeout: 10000});
    console.log(`import ${name}: ${size} ok`);
  }

  if (errors.length) throw new Error('page errors: ' + errors.join('; '));
  await browser.close();
}

main().catch(e => { console.error(e); process.exit(1); });
