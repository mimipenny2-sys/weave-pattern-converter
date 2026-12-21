'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
require('../js/weave-core.js');
const {shaftUsage}=globalThis.Weave.core;
for(const [thread,n,expected] of [[[1],1,[[1]]],[[3,1,3,1],3,[[2,4],[],[1,3]]],[[1,2,1,3,2,1],3,[[1,3,6],[2,5],[4]]]]){
 const {offsets,positions}=shaftUsage(thread,n);
 assert.deepEqual(expected.map((_,i)=>Array.from(positions.subarray(offsets[i],offsets[i+1]),p=>p+1)),expected);
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await require('./project-file-fixture.cjs')(page);
  await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  const usage=p=>p.locator('.formal-usage'),button=(p,n)=>(p===page?p.locator('#shaft-counts'):usage(p)).locator('[data-usage-shaft="'+n+'"]');
  const stats=p=>(p===page?p.locator('#shaft-counts tr:nth-child(2) td'):usage(p).locator('tbody td')).allTextContents(),status=p=>usage(p).locator('[role=status]').innerText();
  assert.equal(await usage(page).locator('table,[data-clear]').count(),0);
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype,original=proto.draw;
   proto.draw=function(){
    const ctx=this.canvas.getContext('2d'),stroke=ctx.strokeRect,cols=[];
    ctx.strokeRect=(x,...args)=>{
     if(ctx.strokeStyle==='#2457d6')cols.push(Math.round((x-1-this.x)/this.pitch)+1);
     return stroke.call(ctx,x,...args);
    };
    try{return original.call(this)}finally{ctx.strokeRect=stroke;this.canvas.testColumns=cols;this.canvas.testView=this}
   };
  });
  const cols=p=>p.locator(p===page?'#chart':'canvas').first().evaluate(el=>el.testColumns);
  const generate=async(thread)=>{
   await page.locator('#source').fill('1\n3');
   await page.locator('#threading').fill(thread);
   await page.locator('#draw').click();
   await page.waitForFunction(()=>!document.querySelector('#draw').disabled&&!!document.querySelector('[data-usage-shaft]'));
  };
  await generate('1.2.1.3.2.1');
  assert.deepEqual(await stats(page),['3','2','1']);
  async function save(){
   const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save-project').click()]);
   return JSON.parse(await require('node:fs/promises').readFile(await download.path(),'utf8'));
  }
  const baseline=await save();
  await button(page,1).click();assert.match(await status(page),/1、3、6/);
  assert.equal(await page.locator('#project-dirty').isHidden(),true);
  const shaftCanvas=page.locator('#shaft-chart');
  const shaftCols=()=>shaftCanvas.evaluate(el=>el.testColumns);
  assert.deepEqual(await shaftCols(),[1]);
  const cell=await shaftCanvas.evaluate(el=>({x:el.testView.x+el.testView.pitch*1.5,y:el.testView.y+el.testView.cell*.5}));
  await shaftCanvas.click({position:cell});
  assert.deepEqual(await shaftCols(),[2]);assert.deepEqual(await cols(page),[2,5]);
  await page.locator('#chart').click({position:{x:2,y:2}});
  assert.deepEqual(await shaftCols(),[2]);
  await page.locator('#shaft-counts tr:last-child td').nth(1).click();
  assert.deepEqual(await shaftCols(),[]);assert.deepEqual(await cols(page),[]);
  await shaftCanvas.click({position:cell});
  await shaftCanvas.click({position:{x:2,y:cell.y}}); // blank margin below the statistics table
  assert.deepEqual(await shaftCols(),[]);assert.equal(await usage(page).locator('.usage-selection').isHidden(),true);
  await page.locator('#shaft-counts tr:nth-child(2) td').first().click();
  assert.equal(await button(page,1).getAttribute('aria-pressed'),'true');
  await page.locator('#reorder-shafts').click();await page.locator('#shaft-order-cancel').click();
  assert.deepEqual(await shaftCols(),[1]);
  assert.equal(await button(page,1).getAttribute('aria-pressed'),'true');
  const selectedFile=await save();
  for(const field of Object.keys(baseline).filter(key=>key!=='savedAt'))assert.deepEqual(selectedFile[field],baseline[field]);
  await page.locator('#threading').fill('3.1');
  assert.deepEqual(await stats(page),['3','2','1']);
  assert.match(await status(page),/1、3、6/);
  assert.deepEqual(await cols(page),[1,3,6]);
  await page.locator('[data-rotate=actual]').click();
  await page.locator('[data-simulation=actual][data-simulation-mode=color]').click();
  await page.locator('#chart').hover();await page.mouse.move(1,1);
  assert.deepEqual(await cols(page),[1,3,6]);
  const popup=async(action)=>(await Promise.all([page.waitForEvent('popup'),page.locator('[data-'+action+'=actual]').click()]))[0];
  const detail=await popup('detail'),repeat=await popup('expand');
  assert.match(await status(detail),/1、3、6/);
  await button(detail,2).click();assert.deepEqual(await cols(detail),[2,5]);
  assert.deepEqual(await cols(repeat),[1,3,6,7,9,12,13,15,18]);
  for(const [axis,n] of [['horizontal',4],['vertical',2]]){
   await repeat.locator('[data-repeat='+axis+']').fill(String(n));await repeat.locator('[data-repeat='+axis+']').dispatchEvent('change');
  }
  assert.deepEqual(await cols(repeat),[1,3,6,7,9,12,13,15,18,19,21,24]);
  assert.deepEqual(await stats(repeat),['3','2','1']);
  assert.deepEqual(await cols(page),[1,3,6]);
  await generate(Array(50).fill(3).join('.'));
  assert.deepEqual(await stats(page),['0','0','50']);
  assert.deepEqual(await cols(page),[]);
  await button(page,1).click();assert.match(await status(page),/0 根.*無/);
  await button(page,3).click();await usage(page).locator('[data-page="1"]').click({clickCount:1});
  assert.match(await status(page),/25～48/);
  await usage(page).locator('[data-page="1"]').click();assert.match(await status(page),/49、50/);
  await button(page,3).click();assert.deepEqual(await cols(page),[]);
  assert.deepEqual(await cols(detail),[2,5]);assert.deepEqual(await stats(repeat),['3','2','1']);
  await save();
  await page.locator('#project-file').setInputFiles({name:'正式紋版.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(baseline))});
  await page.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('已開啟專案'));
  assert.deepEqual(await stats(page),['3','2','1']);
  assert.equal(await usage(page).locator('.usage-selection').isHidden(),true);
  await button(page,2).click();assert.match(await status(page),/2、5/);
  assert.deepEqual(errors,[]);
  console.log('正式穿紗索引、零根、分頁、旋轉／彩色、主圖與兩種快照通過');
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
