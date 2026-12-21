'use strict';
const assert = require('node:assert/strict');
require('../js/weave-core.js');
require('../js/weave-excel.js');

async function test() {
 const {buildClipboardContent, buildXlsx} = Weave.excel;
 const data = Object.freeze([Object.freeze([1,0]),Object.freeze([0,0])]);
 for (const [type,expected] of [[null,'\t\n■\t'],['front','\t\n■\t'],['back','\t■\n■\t■']]) {
  const {html,plain} = buildClipboardContent(data,type);
  assert.equal(plain,expected);
  assert.equal((html.match(/<td /g)||[]).length,4);
  assert.equal((html.match(/background:#203764/g)||[]).length,type==='back'?3:1);
  const file = buildXlsx(data,type);
  assert.equal(file.type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.readUInt32LE(),0x04034b50);
  assert.ok(bytes.includes('xl/worksheets/sheet1.xml'));
  assert.deepEqual(data,[[1,0],[0,0]]);
 }
 console.log('Excel content and XLSX builders passed with immutable input');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
