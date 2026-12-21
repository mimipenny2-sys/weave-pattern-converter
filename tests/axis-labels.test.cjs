'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page=await browser.newPage({viewport:{width:1600,height:1100},offline:true,acceptDownloads:true}),checks=[],errors=[];
 try{
 page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.addInitScript(()=>{
  window.observeLabels=canvas=>{
   const ctx=canvas.getContext('2d');
   if(ctx.axisObserved)return;
   ctx.axisObserved=true;
   const clear=ctx.clearRect,text=ctx.fillText,fill=ctx.fillRect;
   ctx.clearRect=function(...args){canvas.axisLabels=[];canvas.organizationCells=[];return clear.apply(this,args);};
   ctx.fillText=function(value,x,y,...args){
    canvas.axisLabels.push({value:String(value),x,y,font:this.font});
    return text.call(this,value,x,y,...args);
   };
   ctx.fillRect=function(...args){
    if(this.fillStyle==='#ffffff'||this.fillStyle==='#1f2b3b')canvas.organizationCells.push({rect:args,color:this.fillStyle});
    return fill.apply(this,args);
   };
  };
  const freeze=Object.freeze;
  Object.freeze=value=>{
   if(value?.createViews&&value?.MatrixCanvas){
    const proto=value.MatrixCanvas.prototype,setData=proto.setData;
    proto.setData=function(...args){this.canvas.observedView=this;window.observeLabels(this.canvas);return setData.apply(this,args);};
   }
   if(value?.createController){
    return freeze({...value,createController(...args){const controller=value.createController(...args);if(typeof controller.replaceDraft==='function')window.draftController=controller;return controller;}});
   }
   return freeze(value);
  };
 });
 await page.goto(pathToFileURL(path.join(root,'index.html')).href);
 await page.evaluate(()=>window.observeLabels(document.querySelector('#drawing-grid')));
 const odd=Array.from({length:18},(_,i)=>i*2+1).join('.'),even=Array.from({length:18},(_,i)=>i*2+2).join('.');
 await page.locator('#source').fill(Array.from({length:16},(_,r)=>r%2?even:odd).join('\n'));
 await page.locator('#draw').click();await page.waitForFunction(()=>!document.querySelector('#draw').disabled);
 const snapshot=await page.locator('#summary').innerText();
 // Check the actual renderer in all four main charts, including removal of the lower threading row.
 const inspect=async target=>target.locator('canvas').evaluate(canvas=>{
  const view=canvas.observedView;
  view.cell=13;view.x=46;view.y=32;view.draw();
  const horizontal=canvas.axisLabels.filter(l=>l.y===Math.min(canvas.clientHeight-view.bottom,view.y+view.rows*13)+5&&/^\d+$/.test(l.value));
  const vertical=canvas.axisLabels.filter(l=>l.x===41&&/^\d+$/.test(l.value));
  const end=Math.min(view.cols,Math.ceil((canvas.clientWidth-46)/13));
  const expected=Array.from({length:end},(_,i)=>String(i+1));
  return {values:horizontal.map(l=>l.value),expected,rows:vertical.map(l=>l.value),
   thread:view.thread?canvas.axisLabels.filter(l=>l.y===Math.min(canvas.clientHeight-view.bottom,view.y+view.rows*13)+25&&/^\d+$/.test(l.value)).map(l=>l.value):null};
 });
 for(const id of ['chart','shaft-chart','simulation-front','simulation-back']){
  await page.locator(id.startsWith('simulation-')?'#chart-simulation-tab':'#chart-pair-tab').click();
  await page.waitForFunction(id=>{const canvas=document.getElementById(id);return canvas.clientWidth>0&&canvas.width===Math.round(canvas.getBoundingClientRect().width*devicePixelRatio)},id);
  const observed=await page.locator('#'+id).evaluate(canvas=>{
   const view=canvas.observedView;
   view.cell=13;view.x=46;view.y=32;view.draw();
   const gridBottom=Math.min(canvas.clientHeight-view.bottom,view.y+view.rows*13);
   return {cols:canvas.axisLabels.filter(l=>l.y===gridBottom+view.warpLabelOffset&&/^\d+$/.test(l.value)).map(l=>l.value),
    rows:canvas.axisLabels.filter(l=>l.x===41&&/^\d+$/.test(l.value)).map(l=>l.value),
    end:Math.min(view.cols,Math.ceil((canvas.clientWidth-46)/13)),
    thread:view.thread?canvas.axisLabels.filter(l=>l.y===gridBottom+view.shaftLabelOffset&&/^\d+$/.test(l.value)).map(l=>l.value):null,
    back:view.type==='back'};
  });
  assert.deepEqual(observed.cols,Array.from({length:observed.end},(_,i)=>String(i+1)),id);
  assert.deepEqual(observed.rows,Array.from({length:16},(_,i)=>String(observed.back?i+1:16-i)),id);
  if(observed.thread)assert.deepEqual(observed.thread,[]);
 }
 const spacing=await page.evaluate(()=>{
  const ctx=document.querySelector('#chart').getContext('2d'),layout=Weave.charts.axisLabelLayout;
  return {at13:layout(ctx,13,99,true),row13:layout(ctx,13,99),at8:layout(ctx,8,99,true),row8:layout(ctx,8,99)};
 });
 assert.deepEqual(spacing,{at13:1,row13:1,at8:2,row8:2});
 const mixed=await page.evaluate(()=>{
  const ctx=document.querySelector('#chart').getContext('2d'),labels=[];
  Weave.charts.columnLabels(ctx,{pitch:13,start:0,end:110,origin:0,y:0,valueAt:c=>c+1,drawText:value=>labels.push(String(value))});
  return labels;
 });
 assert.deepEqual(mixed.slice(0,99),Array.from({length:99},(_,i)=>String(i+1)));
 assert.ok(mixed.length<110);
 assert.equal(await page.locator('#summary').innerText(),snapshot);
 checks.push('13px 格子下實際紋版、Shafts、正背面逐格編號，8px 才適度間隔；方向及組織資料保留');
 for(const type of ['actual','shaft','front','back']){
  await page.locator(type==='actual'||type==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
  const [popup]=await Promise.all([page.waitForEvent('popup'),page.locator('[data-detail="'+type+'"]').click()]);
  const detail=await inspect(popup);
  assert.deepEqual(detail.values,detail.expected);
  assert.equal(detail.rows.length,16);
  await popup.close();
 }
 for(const type of ['actual','front','back']){
  await page.locator(type==='actual'||type==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
  const [popup]=await Promise.all([page.waitForEvent('popup'),page.locator('[data-expand="'+type+'"]').click()]);
  const expanded=await inspect(popup);
  assert.deepEqual(expanded.values,expanded.expected);
  const rotated=await popup.locator('canvas').evaluate(canvas=>{
   const view=canvas.observedView;
   const before=canvas.axisLabels.filter(l=>/^\d+$/.test(l.value)).length;
   view.rotated=true;view.draw();
   return {before,after:canvas.axisLabels.filter(l=>/^\d+$/.test(l.value)).length};
  });
  assert.equal(rotated.after,rotated.before);
  await popup.close();
 }
 checks.push('四種放大視窗與三種循環展開、180° 使用相同編號規則');
 await page.locator('[data-tab="drawing-panel"]').click();
 await page.evaluate(()=>{
  const rows=Array.from({length:16},(_,r)=>Uint8Array.from({length:36},(_,c)=>(r+c)%2));
  draftController.replaceDraft(rows);
 });
 await page.locator('#drawing-grid').scrollIntoViewIfNeeded();
 const canvas=page.locator('#drawing-grid');
 await canvas.hover();
 for(let attempt=0;attempt<8;attempt++){
  const cell=await canvas.evaluate(c=>c.organizationCells[0].rect[2]);
  if(cell<14)break;
  const bounds=await canvas.boundingBox();
  await canvas.dispatchEvent('wheel',{deltaY:100,clientX:bounds.x+bounds.width/2,clientY:bounds.y+bounds.height/2});
 }
 const draft=await canvas.evaluate(c=>{
  const labels=c.axisLabels.filter(l=>/^\d+$/.test(l.value)),byX=new Map(),byY=new Map();
  for(const l of labels){byX.set(l.x,[...(byX.get(l.x)||[]),l.value]);byY.set(l.y,[...(byY.get(l.y)||[]),l.value]);}
  return {cell:c.organizationCells[0].rect[2],
   rows:[...byX.values()].sort((a,b)=>b.length-a.length)[0],
   cols:[...byY.values()].sort((a,b)=>b.length-a.length)[0]};
 });
 assert.ok(draft.cell>=12&&draft.cell<14,draft.cell);
 assert.deepEqual(draft.rows,Array.from({length:16},(_,i)=>String(i+1)));
 assert.deepEqual(draft.cols,Array.from({length:36},(_,i)=>String(i+1)));
 await page.screenshot({path:path.join(root,'.verification','dense-labels-drawing.png'),fullPage:true});
 const [preview]=await Promise.all([page.waitForEvent('popup'),page.locator('#check-pattern').click()]);
 await preview.waitForFunction(()=>document.querySelector('#pattern-controls')?.hidden===false);
 await preview.locator('canvas').evaluate(canvas=>{
  const view=canvas.observedView;view.cell=13;view.x=46;view.y=32;view.draw();
 });
 const top=await preview.locator('canvas').evaluate(c=>c.axisLabels.filter(l=>l.y===17).map(l=>l.value));
 assert.equal(top[0],'Shaft');assert.ok(top.length>10);
 await preview.close();
 checks.push('繪製區參考格寬下完整經緯編號，花穿視窗上方 Shaft 同步採新規則');
 // Sparse source coordinates must be reset to 1, while internal empty rows/columns remain.
 await page.evaluate(()=>{
  const rows=Array.from({length:10},()=>new Uint8Array(12));
  rows[3][6]=1;rows[5][8]=1;
  draftController.replaceDraft(rows);
 });
 const before=await page.evaluate(()=>draftController.projectSnapshot());
 const [cropped]=await Promise.all([page.waitForEvent('popup'),page.locator('#check-pattern').click()]);
 await cropped.waitForFunction(()=>document.querySelector('#pattern-controls')?.hidden===false);
 const crop=await cropped.locator('canvas').evaluate(c=>({width:c.observedView.cols,height:c.observedView.rows,
  matrix:c.observedView.data.map(r=>Array.from(r)),thread:Array.from(c.observedView.analysis.thread)}));
 assert.deepEqual(crop,{width:3,height:3,matrix:[[1,0,0],[0,0,0],[0,0,1]],thread:[1,0,2]});
 assert.deepEqual(await page.evaluate(()=>draftController.projectSnapshot()),before);
 await cropped.close();
 // A virtual table must expose the final Shaft and counts without a massive DOM.
 await page.evaluate(()=>{
  const rows=Array.from({length:14},(_,r)=>Uint8Array.from({length:10000},(_,c)=>((c+1)>>r)&1));
  draftController.replaceDraft(rows);
 });
 const [many]=await Promise.all([page.waitForEvent('popup'),page.locator('#check-pattern').click()]);
 await many.waitForFunction(()=>document.querySelector('#pattern-controls')?.hidden===false);
 assert.match(await many.locator('#pattern-status').innerText(),/10,000 個 Shaft/);
 assert.ok(await many.evaluate(()=>document.querySelectorAll('*').length<250));
 await many.locator('#pattern-counts').evaluate(e=>{e.scrollLeft=e.scrollWidth;});
 await many.locator('[data-pattern-shaft="10000"]').waitFor();
 assert.equal(await many.locator('#pattern-counts tbody td').last().innerText(),'1');
 await many.locator('[data-pattern-shaft="10000"]').click();
 assert.match(await many.locator('#pattern-selection').innerText(),/Shaft 10000/);
 await many.setViewportSize({width:390,height:650});
 await many.screenshot({path:path.join(root,'.verification','usage-table-narrow.png')});
 assert.equal(await many.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await many.close();
 checks.push('外圍行列裁切後從 1 編號、中間白行列保留、原草稿不變；一萬軸統計可捲至末端並維持有限 DOM');
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(root,'.verification','axis-labels-report.json'),JSON.stringify({checks,errors,browser:await browser.version()},null,2)+'\n');
 console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
