'use strict';
// Generates the sample patterns and the demo project in ../examples.
// Every pattern here is a textbook weave built from a rule, not copied from any real fabric file.
// Usage: node tools/generate-examples.cjs
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const name of ['core', 'yarn', 'project']) require(path.join(root, 'js', `weave-${name}.js`));
const {core, yarn, project} = globalThis.Weave;

const range = (from, to) => Array.from({length: Math.abs(to - from) + 1}, (_, i) => from + Math.sign(to - from) * i);

// 2/2 twill on 4 shafts: each pick shifts the pair of raised shafts by one.
const twillRows = [[1, 2], [2, 3], [3, 4], [1, 4]];

// 4/4 diamond twill on 8 shafts: pointed threading and a pointed lift plan.
const diamondRows = (() => {
  const lift = start => [0, 1, 2, 3].map(k => ((start - 1 + k) % 8) + 1).sort((a, b) => a - b);
  const sequence = [...range(1, 8), ...range(7, 2)];
  return sequence.map(lift);
})();

const patterns = [
  {file: 'twill-2-2', title: '2/2 斜紋', thread: range(1, 4), rows: twillRows},
  {file: 'herringbone', title: '人字斜紋', thread: [1, 2, 3, 4, 3, 2], rows: twillRows},
  // Five-end satin: the raised shaft jumps two shafts each pick.
  {file: 'satin-5', title: '五枚緞', thread: range(1, 5), rows: [[1], [3], [5], [2], [4]]},
  {file: 'diamond-8', title: '8 軸菱形斜紋', thread: [...range(1, 8), ...range(7, 2)], rows: diamondRows}
];

const examples = path.join(root, 'examples');
fs.mkdirSync(examples, {recursive: true});
for (const p of patterns) {
  const text = `${p.title}\n穿紗：${p.thread.join('.')}\n紋版：\n${core.formatRows(p.rows)}\n共${p.rows.length}緯一循環\n`;
  fs.writeFileSync(path.join(examples, `${p.file}.txt`), text, 'utf8');
}

async function demoProject() {
  const p = patterns.find(item => item.file === 'diamond-8');
  const input = {source: core.formatPattern(p.rows, p.rows.length), threading: p.thread.join('.'), title: p.title};
  const model = await core.buildModel(core.prepareInput(input));
  const arrangement = (cells, groups = []) => ({schemaVersion: 1, cells, groups});
  const warp = arrangement([
    {id: 'cell-1', yarnCode: 'N', count: 1, groupId: 'group-1'},
    {id: 'cell-2', yarnCode: 'C', count: 1, groupId: 'group-1'}
  ], [{id: 'group-1', repeat: p.thread.length / 2}]);
  const weft = arrangement([{id: 'cell-3', yarnCode: 'R', count: p.rows.length, groupId: null}]);
  const catalog = [
    {code: 'N', sourceCode: 'N', color: '#203764'},
    {code: 'C', sourceCode: 'C', color: '#e8e2d0'},
    {code: 'R', sourceCode: 'R', color: '#b5423a'}
  ];
  const direction = data => ({applied: data, draft: data, catalog, overrides: []});
  const {json} = project.serialize({
    name: '菱形斜紋示範',
    inputs: input,
    current: model,
    formalInput: input,
    drawing: {
      width: 0, height: 0, rows: null, marks: [], sizeInput: {warp: '12', weft: '12'},
      settings: {threadMode: 'straight', tool: 'toggle', inspection: false, markColor: '#ffff00', marksVisible: true}
    },
    yarn: {warp: direction(warp), weft: direction(weft)}
  });
  fs.writeFileSync(path.join(examples, 'demo-project.json'), json, 'utf8');
}

demoProject().then(() => console.log('examples written to', examples), error => { console.error(error); process.exit(1); });
