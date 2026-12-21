'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
require('../js/weave-core.js');
const core=globalThis.Weave.core;
function originalGroups(data){
 const ids=new Map(),thread=[],representatives=[];
 for(let c=0;c<data[0].length;c++){
  let signature='';
  for(let r=0;r<data.length;r++)if(data[r][c])signature+=r+',';
  if(!ids.has(signature)){ids.set(signature,ids.size+1);representatives.push(c);}
  thread.push(ids.get(signature));
 }
 return {thread,representatives};
}
test('512 個 3×3 組織與原正式花穿分組完全相同，檢查略過空白欄',async()=>{
 for(let mask=0;mask<512;mask++){
  const data=Array.from({length:3},(_,r)=>Uint8Array.from({length:3},(_,c)=>(mask>>(r*3+c))&1));
  const before=data.map(row=>Array.from(row));
  const grouped=core.groupPatternColumns(data),original=originalGroups(data);
  assert.deepEqual(Array.from(grouped.thread),original.thread);
  assert.deepEqual(grouped.representatives,original.representatives);
  const analysis=await core.analyzePattern(data);
  const effective=new Map();
  const expected=original.thread.map((shaft,c)=>{
   if(!data.some(row=>row[c]))return 0;
   if(!effective.has(shaft))effective.set(shaft,effective.size+1);
   return effective.get(shaft);
  });
  assert.deepEqual(Array.from(analysis.thread),expected);
  assert.equal(analysis.n,effective.size);
  for(let shaft=1;shaft<=analysis.n;shaft++){
   const positions=analysis.positions.slice(analysis.offsets[shaft-1],analysis.offsets[shaft]);
   assert.deepEqual(Array.from(positions),expected.flatMap((s,c)=>s===shaft?[c]:[]));
  }
  assert.deepEqual(data.map(row=>Array.from(row)),before);
 }
});
test('跨越 16 位元組字界的有效欄、兩端與中間空白欄、非相鄰同軸',async()=>{
 const data=core.matrix(65,8);
 for(const r of [0,15,16,31,32,64])data[r][1]=data[r][6]=1;
 data[0][2]=1;data[16][3]=1;data[64][5]=1;
 const result=await core.analyzePattern(data);
 assert.equal(result.n,4);
 assert.deepEqual(Array.from(result.thread),[0,1,2,3,0,4,1,0]);
 assert.deepEqual(Array.from(core.groupPatternColumns(data).thread),[1,2,3,4,1,5,2,1]);
});
test('單欄、全白、全黑與草稿上限，取消及錯誤輸入',async()=>{
 assert.equal((await core.analyzePattern([Uint8Array.of(0)])).n,0);
 assert.equal((await core.analyzePattern([Uint8Array.of(1)])).n,1);
 await assert.rejects(core.analyzePattern([]),/完整草稿/);
 await assert.rejects(core.analyzePattern([Uint8Array.of(1),Uint8Array.of(0,1)]),/無效/);
 await assert.rejects(core.analyzePattern([Uint8Array.of(2)]),/無效/);
 await assert.rejects(core.analyzePattern([new Uint8Array(4000001)]),/4,000,000/);
 const controller=new AbortController(),large=Array.from({length:2000},()=>new Uint8Array(2000).fill(1));
 let progress=0;
 const full=await core.analyzePattern(large,{onProgress:n=>progress=n});
 assert.equal(progress,100);assert.equal(full.n,1);assert.equal(full.positions.length,2000);
 await assert.rejects(core.analyzePattern(large,{signal:controller.signal,onProgress:()=>controller.abort()}),{name:'AbortError'});
});
