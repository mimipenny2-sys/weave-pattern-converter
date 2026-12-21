'use strict';
// Runs every tests/*.test.cjs in its own process and prints a summary.
// Exit code 77 from a test means "skipped" (missing optional inputs).
// Browser tests need Playwright plus a Chromium-based browser:
//   WEAVE_TEST_BROWSER=/path/to/chrome-or-edge npm test
// Set WEAVE_TEST_PACKAGES only if Playwright/JSZip are not installed in this folder.
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'tests');
// Some tests write their evidence under .verification/ (ignored by git).
fs.mkdirSync(path.join(root, '.verification', 'v0.4.0'), {recursive: true});

const only = process.argv[2];
const files = fs.readdirSync(dir).filter(f => f.endsWith('.test.cjs') && (!only || f.includes(only))).sort();
const result = {pass: [], fail: [], skip: []};
for (const file of files) {
  const run = spawnSync(process.execPath, ['--test', path.join('tests', file)], {cwd: root, encoding: 'utf8', timeout: 180000});
  const bucket = run.status === 0 ? 'pass' : run.status === 77 ? 'skip' : 'fail';
  result[bucket].push(file);
  console.log(`${bucket.toUpperCase().padEnd(4)} ${file}`);
}
console.log(`\n${result.pass.length} passed, ${result.fail.length} failed, ${result.skip.length} skipped (of ${files.length})`);
if (result.fail.length) console.log('failed:\n  ' + result.fail.join('\n  '));
process.exit(result.fail.length ? 1 : 0);
