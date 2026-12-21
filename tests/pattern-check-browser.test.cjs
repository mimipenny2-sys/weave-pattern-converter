'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1100},offline:true,acceptDownloads:true}),checks=[],errors=[],popups=[];
 page.on('dialog',dialog=>dialog.accept());page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>{
  const freeze=Object.freeze;
  Object.freeze=value=>{
   if(value?.createController){
    return freeze({...value,createController(...args){
     const controller=value.createController(...args);if(typeof controller.replaceDraft==='function')window.draftController=controller;return controller;
    }});
   }
   if(value?.openPatternCheck&&value?.updateMain){
    return freeze({...value,openPatternCheck(data){
     const preview=value.openPatternCheck(data),show=preview.show;
     window.lastPreview={data,preview};
     return {...preview,show(analysis){window.lastPreview.analysis=analysis;show(analysis);}};
    }});
   }
   return freeze(value);
  };
 });
 await require('./project-file-fixture.cjs')(page);
 await page.goto(pathToFileURL(path.join(root,'index.html')).href);
 await page.evaluate(()=>{
  const proto=Weave.charts.MatrixCanvas.prototype,original=proto.setData;
  proto.setData=function(...args){
   this.canvas.observedView=this;
   const ctx=this.canvas.getContext('2d');
   if(!ctx.recorded){
    ctx.recorded=true;
    const clear=ctx.clearRect,stroke=ctx.strokeRect;
    const canvas=this.canvas;
    ctx.clearRect=function(...args){canvas.outlines=[];return clear.apply(this,args);};
    ctx.strokeRect=function(...args){
     if(this.strokeStyle==='#2457d6')canvas.outlines.push(args);
     return stroke.apply(this,args);
    };
   }
   return original.apply(this,args);
  };
 });
 const loc=s=>page.locator(s),tab=panel=>loc('[data-tab="'+panel+'-panel"]').click();
 const idle=()=>page.waitForFunction(()=>!document.querySelector('#draw').disabled);
 const save=async()=>{
  const [download]=await Promise.all([page.waitForEvent('download'),loc('#save-project').click()]);
  return JSON.parse(await fs.readFile(await download.path(),'utf8'));
 };
 const state=()=>page.evaluate(()=>({
  drawing:draftController.projectSnapshot(),
  source:document.querySelector('#source').value,threading:document.querySelector('#threading').value,
  summary:document.querySelector('#summary').textContent,
  yarn:['warp','weft'].map(axis=>[Weave.yarnData.getApplied(axis),Weave.yarnData.catalog(axis)]),
  undo:document.querySelector('#undo').disabled,redo:document.querySelector('#redo').disabled,
  inspection:document.querySelector('#inspection-mode').getAttribute('aria-pressed'),
  dirty:document.querySelector('#project-dirty').hidden
 }));
 const replaceDraft=async data=>{
  await page.evaluate(data=>draftController.replaceDraft(data.map(row=>Uint8Array.from(row))),data);
 };
 const inspect=async()=>{
  const [popup]=await Promise.all([page.waitForEvent('popup'),loc('#check-pattern').click()]);
  popups.push(popup);popup.on('pageerror',error=>errors.push(error.message));
  await popup.waitForFunction(()=>document.querySelector('#pattern-controls')?.hidden===false||document.querySelector('#pattern-error')?.textContent);
  assert.equal(await popup.locator('#pattern-error').innerText(),'');
  return popup;
 };
 const mapping=()=>page.evaluate(()=>({
  thread:Array.from(lastPreview.analysis.thread),n:lastPreview.analysis.n,
  matrix:lastPreview.data.map(row=>Array.from(row))
 }));
 const select=async(popup,n)=>{
  await popup.locator('#pattern-shaft').fill(String(n));
  await popup.locator('#pattern-shaft-form button').click();
 };
 const selected=popup=>popup.locator('canvas').evaluate(canvas=>({
  shaft:canvas.observedView.selected,
  columns:(canvas.outlines||[]).map(rect=>Math.round((rect[0]-1-canvas.observedView.x)/canvas.observedView.cell))
 }));
 const tapColumn=async(popup,column,header=true)=>{
  const point=await popup.locator('canvas').evaluate((canvas,{column,header})=>{
   const v=canvas.observedView,b=canvas.getBoundingClientRect();
   const headerTop=Math.max(0,Math.min(canvas.clientHeight-v.bottom-30,v.y-30));
   return {x:b.x+v.x+(column+.5)*v.cell,y:b.y+(header?headerTop+15:Math.max(30,v.y)+v.cell/2)};
  },{column,header});
  await popup.mouse.click(point.x,point.y);
 };
 try{
  await loc('#source').fill('1\n2');await loc('#threading').fill('2.1.2');
  await loc('#draw').click();await idle();await tab('drawing');
  const button=await loc('#check-pattern').boundingBox(),inspection=await loc('#inspection-mode').boundingBox();
  assert.ok(button.x+button.width<=inspection.x && Math.abs(button.y-inspection.y)<2);
  const original=[[0,1,1,0,0,1,0,0],[0,0,1,0,1,0,1,0],[0,0,0,0,1,1,1,0]];
  await replaceDraft(original);
  // An organization edit and undo leave both history stacks populated.
  await loc('#fill-all').click();await loc('#undo').click();
  assert.equal(await loc('#redo').isEnabled(),true);
  // A reminder-only cell must stay blank in the analysis.
  const point=await loc('#drawing-grid').evaluate(canvas=>{
   const b=canvas.getBoundingClientRect(),w=8,h=3;
   const cell=Math.max(4,Math.min(34,(canvas.clientWidth-122)/w,(canvas.clientHeight-74)/h));
   const ox=112+(canvas.clientWidth-122-w*cell)/2;
   const bottom=canvas.clientHeight-61-(canvas.clientHeight-74-h*cell)/2;
   return {x:b.x+ox+cell/2,y:b.y+bottom-cell/2};
  });
  await page.mouse.click(point.x,point.y,{button:'right'});
  await loc('#weft-count').fill('17'); // unapplied dimensions do not change the snapshot
  const saved=await save(),baseline=await state();
  assert.equal(saved.drawing.marks.length,1);
  assert.ok(baseline.dirty);
  const popup=await inspect();
  assert.match(await popup.title(),/檢查花穿/);
  const cropped=original.map(row=>row.slice(1,7));
  const expected={thread:[1,2,0,3,4,3],n:4,matrix:cropped};
  assert.deepEqual(await mapping(),expected);
  assert.match(await popup.locator('#pattern-status').innerText(),/4 個 Shaft.*6 經 × 3 緯/);
  await page.waitForTimeout(150);
  assert.deepEqual(await state(),baseline);
  assert.deepEqual(await save(),saved);
  assert.deepEqual(await popup.locator('#pattern-counts [data-pattern-shaft]').allTextContents(),['1','2','3','4']);
  assert.deepEqual(await popup.locator('#pattern-counts tbody td').allTextContents(),['1','1','2','1']);
  await popup.locator('[data-pattern-shaft="3"]').click();
  assert.deepEqual(await selected(popup),{shaft:3,columns:[3,5]});
  await tapColumn(popup,3);
  assert.deepEqual(await selected(popup),{shaft:3,columns:[3,5]});
  await tapColumn(popup,2);
  assert.deepEqual(await selected(popup),{shaft:3,columns:[3,5]});
  await select(popup,1);
  assert.deepEqual(await selected(popup),{shaft:1,columns:[0]});
  await popup.locator('#pattern-clear').click();
  assert.deepEqual(await selected(popup),{shaft:0,columns:[]});
  await tapColumn(popup,1,false);
  assert.deepEqual(await selected(popup),{shaft:2,columns:[1]});
  await popup.locator('[data-pattern-zoom="in"]').click();
  await tapColumn(popup,5);
  assert.deepEqual(await selected(popup),{shaft:3,columns:[3,5]});
  const pan=await popup.locator('canvas').boundingBox();
  await popup.mouse.move(pan.x+pan.width/2,pan.y+pan.height/2);
  await popup.mouse.down();await popup.mouse.move(pan.x+pan.width/2+25,pan.y+pan.height/2+15,{steps:4});await popup.mouse.up();
  assert.deepEqual(await selected(popup),{shaft:3,columns:[3,5]});
  await popup.locator('#pattern-warp').fill('6');await popup.locator('#pattern-warp-form button').click();
  assert.match(await popup.locator('#pattern-selection').innerText(),/經紗 6.*Shaft 3/);
  await tapColumn(popup,5);
  assert.equal((await selected(popup)).shaft,3);
  await popup.screenshot({path:path.join(root,'.verification','pattern-check-desktop.png')});
  checks.push('外圍裁切與從 1 編號、提醒標記、中間空白、逐根編號、非相鄰同軸、清除、縮放與平移命中');

  // Open windows retain the original organization when the draft changes.
  await loc('#fill-all').click();
  assert.deepEqual(await popup.locator('canvas').evaluate(c=>c.observedView.data.map(r=>Array.from(r))),cropped);
  let latest=await inspect();assert.equal((await mapping()).n,1);
  await latest.close();await loc('#undo').click();
  latest=await inspect();assert.deepEqual(await mapping(),expected);await latest.close();
  await loc('#redo').click();latest=await inspect();assert.equal((await mapping()).n,1);await latest.close();
  await loc('#undo').click();
  await loc('[name="thread-mode"][value="pattern"]').check();
  latest=await inspect();assert.deepEqual(await mapping(),expected);await latest.close();
  await loc('[name="thread-mode"][value="straight"]').check();
  await loc('#weft-count').fill('5');await loc('#warp-count').fill('10');await loc('#create-drawing').click();
  latest=await inspect();assert.deepEqual((await mapping()).thread,[1,2,0,3,4,3]);await latest.close();
  await loc('#weft-count').fill('3');await loc('#warp-count').fill('5');await loc('#create-drawing').click();
  latest=await inspect();assert.deepEqual((await mapping()).thread,[1,2,0,3]);await latest.close();
  await loc('#undo').click();
  latest=await inspect();assert.equal((await mapping()).thread.length,6);await latest.close();
  await loc('#redo').click();
  latest=await inspect();assert.equal((await mapping()).thread.length,4);await latest.close();
  // Exercise the HTML Excel entry, then the existing inspection lock.
  await loc('#excel-paste').evaluate(button=>{
   const data=new DataTransfer();data.setData('text/html','<table><tr><td style="background:#000000"></td><td style="background:#ffffff"></td><td style="background:#000000"></td></tr></table>');
   button.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  });
  latest=await inspect();assert.deepEqual((await mapping()).thread,[1,0,1]);await latest.close();
  await loc('#inspection-mode').click();
  const locked=await state();
  latest=await inspect();assert.deepEqual((await mapping()).thread,[1,0,1]);await latest.close();
  assert.deepEqual(await state(),locked);assert.ok(await loc('#fill-all').isDisabled());
  await loc('#inspection-mode').click();
  await loc('#clear-all').click();
  latest=await inspect();assert.deepEqual((await mapping()).thread,[0,0,0]);assert.equal((await mapping()).n,0);
  assert.ok(await latest.locator('#pattern-shaft').isDisabled());await latest.close();
  checks.push('快照不連動、草稿修改與重開、順花穿選項、尺寸擴縮與復原重做、Excel 取代、檢查模式、全白');

  await replaceDraft(original);
  latest=await inspect();
  await latest.setViewportSize({width:390,height:650});
  await latest.locator('[data-pattern-zoom="fit"]').click();
  const overflow=await latest.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  assert.equal(overflow,false);
  await select(latest,3);
  await latest.screenshot({path:path.join(root,'.verification','pattern-check-narrow.png')});
  assert.equal((await selected(latest)).shaft,3);
  await latest.close();
  await page.setViewportSize({width:390,height:850});
  const narrowButton=await loc('#check-pattern').boundingBox(),narrowInspection=await loc('#inspection-mode').boundingBox();
  assert.ok(narrowButton.y+narrowButton.height<=narrowInspection.y ||
   (narrowButton.x+narrowButton.width<=narrowInspection.x && Math.abs(narrowButton.y-narrowInspection.y)<2));
  latest=await inspect();await latest.close();
  await page.setViewportSize({width:1440,height:1100});
  checks.push('桌面與窄版按鈕順序、獨立視窗寬度與控制項');

  const large=Array.from({length:2000},(_,r)=>Array.from({length:2000},(_,c)=>(c%2===0?1:r%2)));
  await replaceDraft(large);
  const started=Date.now();latest=await inspect();
  assert.equal(await page.evaluate(()=>lastPreview.analysis.n),2);
  const elapsed=Date.now()-started;
  assert.ok(await latest.locator('canvas').evaluate(c=>c.observedView.cols===2000&&c.observedView.rows===2000));
  await select(latest,2);
  assert.ok(await latest.locator('canvas').evaluate(c=>c.outlines.length>0));
  assert.ok(await latest.evaluate(()=>document.querySelectorAll('*').length<180));
  await latest.locator('#pattern-warp').fill('1999');await latest.locator('#pattern-warp-form button').click();
  assert.match(await latest.locator('#pattern-selection').innerText(),/經紗 1999.*Shaft 1/);
  await latest.close();
  const [cancelled]=await Promise.all([page.waitForEvent('popup'),loc('#check-pattern').click()]);
  await cancelled.close();await page.waitForTimeout(200);
  const baselineLarge=await state();
  const blocked=await page.evaluate(()=>{
   const open=window.open;window.open=()=>null;document.querySelector('#check-pattern').click();window.open=open;
   return document.querySelector('#drawing-error').textContent;
  });
  assert.match(blocked,/阻擋新視窗/);assert.deepEqual(await state(),baselineLarge);
  checks.push('400 萬格完整分析、常數量 DOM、可視區渲染、位置查詢、分析中關窗、彈窗封鎖不改資料');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification','pattern-check-report.json'),JSON.stringify({checks,errors,browser:await browser.version(),largeElapsedMs:elapsed},null,2)+'\n');
  console.log(checks.join('\n'));
 }finally{for(const popup of popups)if(!popup.isClosed())await popup.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
