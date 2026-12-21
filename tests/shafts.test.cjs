'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../js/weave-core.js');
const core=globalThis.Weave.core;
const plain=m=>m.map(r=>[...r]);
const build=(source,threading='',shaftCount=0)=>core.buildModel(core.prepareInput({source,threading,title:'測試'}, {shaftCount}));

test('每軸經浮點取全部 Shafts 緯列；忽略標示循環、重複穿紗及列內重複點',async()=>{
 const m=await build('1.1.3\n1\n0\n2.3\n1\n共2緯一循環','3.1.3.1.1',4);
 assert.deepEqual(core.countShaftMarks(m),[3,1,2,0]);
 const other=await build('1.1.3\n1\n0\n2.3\n1\n共20緯一循環','2',4);
 assert.deepEqual(core.countShaftMarks(other),[3,1,2,0]);
 assert.deepEqual(core.countShaftMarks(await core.flipModel(m)),[2,4,3,5]);
 assert.deepEqual(core.countShaftMarks(await build('0\n0','1.2')),[0,0]);
});

test('重排保留空白／未穿紗軸、經紗位置與布面；重新編號並可再生成與翻面',async()=>{
 const m=await build('1.3\n1\n0\n2.3\n1\n共2緯一循環','3.1.3.1',4),before=structuredClone(m);
 const next=await core.reorderModel(m,[3,2,1,4]);
 assert.deepEqual(next.rows,[[1,3],[3],[],[1,2],[3]]);
 assert.deepEqual(next.thread,[1,3,1,3]);assert.equal(next.n,4);
 assert.deepEqual(core.countShaftMarks(next),[2,1,3,0]);
 assert.deepEqual(plain(next.actualMatrix),plain(m.actualMatrix));assert.deepEqual(m,before);
 assert.equal(next.title,m.title);assert.equal(next.cycle,m.cycle);
 assert.deepEqual(plain((await build(core.formatPattern(next.rows,next.cycle),next.thread.join('.'),next.n)).shaftMatrix),plain(next.shaftMatrix));
 const again=await core.reorderModel(next,[4,1,2,3]);assert.equal(again.n,4);
 assert.deepEqual(plain(again.actualMatrix),plain(m.actualMatrix));
 const flipThenOrder=await core.reorderModel(await core.flipModel(m),[3,2,1,4]);
 assert.deepEqual(await core.flipModel(next),flipThenOrder);
 assert.deepEqual(await core.reorderModel(next,[3,2,1,4]),m);
});

test('不完整／重複／越界軸排列與取消不得改動正式模型',async()=>{
 const m=await build('1\n2','1.1',3),before=structuredClone(m);
 for(const order of [[1,2],[1,1,3],[0,2,3],[1,2,4],[1,2,2.5],null])await assert.rejects(core.reorderModel(m,order),/完整/);
 const controller=new AbortController();controller.abort();
 await assert.rejects(core.reorderModel(m,[3,2,1],{signal:controller.signal}),{name:'AbortError'});
 const active=new AbortController();
 await assert.rejects(core.reorderModel(m,[3,2,1],{signal:active.signal,onProgress:()=>active.abort()}),{name:'AbortError'});
 assert.deepEqual(m,before);
});
