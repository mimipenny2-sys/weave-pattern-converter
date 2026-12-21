'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../js/weave-core.js');
const core = globalThis.Weave.core;
const plain = data => data.map(row => [...row]);
const input = (source, threading = '') => ({source, threading, title: '測試紋版'});
const build = (source, threading = '', options) => core.buildModel(core.prepareInput(input(source, threading)), options);

test('多餘分隔符號、全形數字與空行；0 仍是完整全白緯', () => {
  assert.deepEqual(core.parse('..１..２.３.\n\n，2，，3；\n0\n空白\n...'), [[1,2,3],[2,3],[],[]]);
  assert.deepEqual(core.parseThread('.3..1.3..2.'), [3,1,3,2]);
  assert.deepEqual(core.parseThread('3～1'), [3,2,1]);
  assert.deepEqual(core.parse('標題\n穿紗：3.1.2\n紋版：\n1..2\n3\n共2緯一循環'), [[1,2],[3]]);
  assert.deepEqual(core.parseDocumentFallback('雜訊\n1.2\n..0.1.\n3\n共2緯一循環'), [[1,2],[3]]);
});

test('不對稱組織、非順穿與重複穿紗：新正面等於原背面，兩次還原', async () => {
  const model = await build('1\n2.3\n1.2\n3\n\n共4緯一循環', '3.1.3.2');
  const oldShaft = plain(model.shaftMatrix), oldActual = plain(model.actualMatrix);
  const flipped = await core.flipModel(model);
  assert.deepEqual(plain(flipped.shaftMatrix), [[1,1,0],[0,0,1],[1,0,0],[0,1,1]]);
  assert.deepEqual(plain(flipped.actualMatrix), [[0,1,0,1],[1,0,1,0],[0,1,0,0],[1,0,1,1]]);
  assert.deepEqual(flipped.thread, [3,1,3,2]);
  assert.equal(flipped.n, 3);
  assert.equal(flipped.cycle, 4);
  assert.equal(flipped.title, '測試紋版');
  assert.deepEqual(plain(model.shaftMatrix), oldShaft, '原模型不會改動，舊視窗可保留');
  assert.deepEqual(plain(model.actualMatrix), oldActual);
  const restored = await core.flipModel(flipped);
  assert.deepEqual(plain(restored.shaftMatrix), oldShaft);
  assert.deepEqual(plain(restored.actualMatrix), oldActual);
  const text = core.formatPattern(flipped.rows, flipped.cycle);
  const rebuilt = await build(text, flipped.thread.join('.'));
  assert.deepEqual(plain(rebuilt.actualMatrix), plain(flipped.actualMatrix));
  assert.equal(rebuilt.cycle, 4);
});

test('空白順穿與完整穿紗等效，格式、列內順序及重複點不造成差異', async () => {
  const model = await build('1.3\n2\n共2緯一循環');
  assert.equal(core.matchesModel(input('.３..１.1\n２，\n共２緯一循環', '1..2.3.'), model), true);
  assert.equal(core.matchesModel(input('1.3\n2\n共2緯一循環'), model), true);
  assert.equal(core.matchesModel(input('1.3\n2\n共3緯一循環'), model), false);
  assert.equal(core.matchesModel(input('1.3\n2', '3.2.1'), model), false);
  assert.equal(core.matchesModel(input('2\n1.3\n共2緯一循環'), model), false);
  assert.equal(core.matchesModel(input('0.1'), model), false);
});

test('全黑、全白列與空白軸保留尺寸；原軸未穿紗時仍可原地再產生', async () => {
  const model = await build('1.2.3\n0\n1.2.3\n共3緯一循環', '1.2');
  const flipped = await core.flipModel(model);
  assert.deepEqual(flipped.rows, [[],[1,2,3],[]]);
  assert.equal(flipped.n, 3);
  assert.deepEqual(plain((await core.flipModel(flipped)).shaftMatrix), plain(model.shaftMatrix));
  const allBlack = await build('1.2.3\n1.2.3', '1.2');
  const allWhite = await core.flipModel(allBlack);
  assert.deepEqual(allWhite.rows, [[],[]]);
  assert.equal(allWhite.n, 3);
  assert.equal(allWhite.shaftMatrix[0].length, 3);
  const emitted = input(core.formatRows(allWhite.rows), allWhite.thread.join('.'));
  assert.equal(core.matchesModel(emitted, allWhite), true);
  const rebuilt = await core.buildModel(core.prepareInput(emitted, {shaftCount: allWhite.n}));
  assert.deepEqual(plain(rebuilt.shaftMatrix), plain(allWhite.shaftMatrix));
  const blankShaft = await build('1\n2\n1', '3.1.3.2');
  assert.deepEqual((await core.flipModel(blankShaft)).thread, [3,1,3,2]);
});

test('錯誤輸入、取消建立及取消翻面不產生部分模型', async () => {
  assert.throws(() => core.prepareInput(input('無數字')), /找不到/);
  assert.throws(() => core.prepareInput(input('0')), /全部為空白/);
  assert.throws(() => core.prepareInput(input('1.0')), /格號/);
  assert.throws(() => core.prepareInput(input('1', '0.1')), /穿紗/);
  const controller = new AbortController();
  await assert.rejects(build(Array.from({length:100}, ()=>'1.2').join('\n'), '2.1', {
    signal:controller.signal, onProgress:()=>controller.abort()
  }), {name:'AbortError'});
  const model = await build('1\n2');
  const old = plain(model.actualMatrix), flipController = new AbortController();
  await assert.rejects(core.flipModel(model, {signal:flipController.signal, onProgress:()=>flipController.abort()}), {name:'AbortError'});
  assert.deepEqual(plain(model.actualMatrix), old);
});

test('大型文字不使用展開參數計算最大軸號；統計在翻面後互補', async () => {
  const many = Array.from({length:180000}, () => '1').join('.');
  assert.equal(core.prepareInput(input(many, '1.2')).n, 2);
  const model = await build('1\n1.2\n2', '2.1.2.1');
  const flipped = await core.flipModel(model);
  assert.equal(core.countMarks(model.actualMatrix) + core.countMarks(flipped.actualMatrix), 12);
});
