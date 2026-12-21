'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const output=process.env.WEAVE_UI4_OUTPUT;
const report={density:[],layouts:[],gestures:[],bytes:[]};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const settle=(p,n=4)=>p.evaluate(n=>new Promise(done=>{
 function next(){if(--n<=0)done();else requestAnimationFrame(next)}
 requestAnimationFrame(next);
}),n);
const snap=async(p,name)=>{if(output)await p.screenshot({path:path.join(output,name+'.png')})};
const tab=(p,name)=>p.click('[data-tab="'+name+'-panel"]');
async function visibility(p,mode){
 await settle(p);
 const data=await p.evaluate(mode=>{
  const $=s=>document.querySelector(s),panel=$('.result-panel'),dock=$('#yarn-editor');
  const upper=panel.getBoundingClientRect(),lower=dock.getBoundingClientRect();
  const visible=(el,rect)=>{
   const b=el.getBoundingClientRect();
   return b.width&&b.height&&b.top>=rect.top-1&&b.bottom<=rect.bottom+1&&b.left>=rect.left-1&&b.right<=rect.right+1;
  };
  const ids=mode==='drawing'?['.drawing-tool-layout','#drawing-grid','#drawing-resize']:['#chart','#shaft-chart','#shaft-counts table','#chart-height-handle'];
  const clipped=ids.filter(s=>!visible($(s),upper));
  if(mode!=='drawing'){
   if(!$('#yarn-update').hidden||!$('#yarn-update-weft').hidden)clipped.push('text update buttons');
   const v=$('#chart').ui4;
   if(!v.threadHeight||v.headerBottom<v.threadHeight||v.y<v.bodyTop||v.y+v.rows*v.cell>v.canvas.clientHeight-v.bottom+1)clipped.push('thread or chart');
   for(const s of mode.startsWith('empty-')?['#yarn-overview','#yarn-toggle']:['[data-row=warp]','[data-row=weft]','#yarn-scroll','#yarn-scroll-weft','#yarn-confirm-weft','.yarn-edit-tools','.yarn-transfer-actions','.yarn-summary','#yarn-clear']){
    if(!visible($(s),lower))clipped.push(s);
   }
  }
  return {mode,clipped,scroll:panel.scrollTop,dockScroll:dock.scrollTop,upper:upper.height,dock:lower.height,
   canvas:$(mode==='drawing'?'#drawing-grid':'#chart').clientHeight,footer:$('footer').getBoundingClientRect().top,lowerEdge:lower.bottom};
 },mode);
 assert.deepEqual(data.clipped,[],JSON.stringify(data));
 assert.equal(data.scroll,0);assert.equal(data.dockScroll,0);assert.ok(data.lowerEdge<=data.footer);
 report.layouts.push(data);
}
async function density(p,rows,expanded){
 await settle(p);
 const metrics=await p.evaluate(()=>{
  const views=['chart','shaft-chart'].map(id=>{
   const v=document.getElementById(id).ui4,ctx=v.canvas.getContext('2d'),fill=ctx.fillText;
   const end=v.y+v.rows*v.cell,columns=[],picks=[],shafts=[];
   ctx.fillText=function(s,x,y,...rest){
    if(/^\d+$/.test(s)){
     if(y===end+v.warpLabelOffset)columns.push(+s);
     if(x===v.x-5&&y<end)picks.push(+s);
     if(y<v.headerBottom&&x>v.x+v.cols*v.cell)shafts.push(+s);
    }
    return fill.call(this,s,x,y,...rest);
   };
   try{v.draw()}finally{ctx.fillText=fill}
   return {id,pitch:v.cell,gridHeight:v.rows*v.cell,columns,picks,shafts:shafts.sort((a,b)=>a-b)};
  });
  return {views,dock:document.querySelector('#yarn-editor').offsetHeight};
 });
 const [left,right]=metrics.views;
 const range=n=>Array.from({length:n},(_,i)=>i+1);
 assert.deepEqual(left.shafts,range(12));
 assert.deepEqual(right.picks,left.picks);
 assert.deepEqual(right.columns,left.columns);
 assert.equal(right.pitch,left.pitch);
 if(!expanded||rows===12){
  assert.deepEqual(left.columns,range(12));
  assert.deepEqual(left.picks,range(rows).reverse());
 }else{
  assert.equal(metrics.dock,165-8);
  assert.ok(left.columns.length>0&&left.picks.length>0);
 }
 report.density.push({rows,expanded,...metrics});
}
async function defaults(p){
 const expect=async open=>{
  await settle(p);
  assert.equal(await p.getAttribute('#yarn-toggle','aria-expanded'),String(open));
  assert.equal(await p.isVisible('#yarn-add'),open);
  assert.equal(await p.isVisible('#yarn-overview'),!open);
 };
 await expect(false);
 for(const n of [12,40]){
  await generate(p,n);
  await expect(false);
  await visibility(p,'empty-'+n);
  await density(p,n,false);
  await snap(p,'empty-12x'+n+'-1366x640');
 }
 await p.click('#yarn-toggle');
 await expect(true);
 await density(p,40,true);
 await snap(p,'manual-12x40-1366x640');
 await tab(p,'drawing');await expect(false);
 await tab(p,'text');await expect(true);
}
async function generate(p,rows){
 await p.fill('#source',Array.from({length:rows},(_,i)=>Array.from({length:12},(_,j)=>j+1).filter(j=>(j+i)%3===0).join('.')).join('\n'));
 await p.fill('#threading','1.2.3.4.5.6.7.8.9.10.11.12');
 await p.click('#draw');await p.waitForFunction(n=>document.querySelector('#chart').ui4?.rows===n&&!document.querySelector('#draw').disabled,rows);
}
async function preferences(p){
 // Use only the generated project for screenshots and transitions.
 const [d]=await Promise.all([p.waitForEvent('download'),p.click('#save-project')]);
 const project=JSON.parse(fs.readFileSync(await d.path(),'utf8'));
 const open=async data=>{
  await p.evaluate(()=>{document.querySelector('#project-save-status').textContent=''});
  await p.locator('#project-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await p.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('已開啟專案'));
  await settle(p);
 };
 const expanded=()=>p.getAttribute('#yarn-toggle','aria-expanded');
 p.on('dialog',dialog=>dialog.accept());
 await p.reload();
 await observe(p);
 await open(project);
 assert.equal(await expanded(),'true');
 await visibility(p,'project');
 await snap(p,'project-1366x640');
 await p.click('#yarn-clear');
 assert.equal(await expanded(),'false');
 const empty=structuredClone(project);
 empty.yarn.warp=structuredClone(empty.yarn.weft);
 await open(empty);
 assert.equal(await expanded(),'false');
 await visibility(p,'empty-project');
 await density(p,40,false);
 await snap(p,'empty-project-1366x640');
 const weft=structuredClone(project);
 [weft.yarn.warp,weft.yarn.weft]=[weft.yarn.weft,weft.yarn.warp];
 await open(weft);
 assert.equal(await expanded(),'true');
 await p.click('#yarn-toggle');
 await open(project);
 assert.equal(await expanded(),'false');
 await tab(p,'drawing');await tab(p,'text');
 assert.equal(await expanded(),'false');
 await p.click('#yarn-toggle');await p.click('#yarn-clear');
 assert.equal(await expanded(),'true');
 await open(empty);
 assert.equal(await expanded(),'true');
 await p.reload();
 assert.equal(await expanded(),'false');
}
async function observe(p){
 await p.evaluate(()=>{
  const proto=Weave.charts.MatrixCanvas.prototype,set=proto.setData;
  proto.setData=function(...args){this.canvas.ui4=this;return set.apply(this,args)};
 });
}
async function gestures(page){
 const session=await page.context().newCDPSession(page);
 await session.send('Performance.enable');
 async function metrics(){
  const m=await session.send('Performance.getMetrics');
  return {layouts:m.metrics.find(v=>v.name==='LayoutCount').value,callbacks:await page.evaluate(()=>window.ui4RO)};
 }
 const sizes=()=>page.evaluate(()=>{
  const $=s=>document.querySelector(s);
  return {chart:$('#chart-pair').style.getPropertyValue('--chart-height'),drawing:$('.drawing-wrap').style.height,
   dock:$('.workspace-column').style.getPropertyValue('--dock-height'),dockPixels:$('#yarn-editor').offsetHeight,
   chartPixels:$('#chart').parentElement.offsetHeight,drawingPixels:$('.drawing-wrap').offsetHeight};
 });
 async function exercise(id,key){
  const h=page.locator(id);
  await h.scrollIntoViewIfNeeded();await settle(page);
  const start=await sizes();
  for(const action of ['drag','escape','arrow','double']){
   await h.scrollIntoViewIfNeeded();await settle(page);
   const before=await sizes(),box=await h.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
   const m0=await metrics();
   if(action==='arrow')await h.press(key==='dock'?'ArrowUp':'ArrowDown');
   else if(action==='double')await h.dblclick();
   else{
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x,y+(action==='drag'?-32:18),{steps:5});
    if(action==='escape'){
     assert.notEqual((await sizes())[key],before[key]);
     await page.keyboard.press('Escape');
    }
    await page.mouse.up();
   }
   await settle(page,6);
   const after=await sizes(),m1=await metrics();
   await settle(page,10);
   const m2=await metrics();
   const entry={id,autoChart:!before.chart,mode:before.chartPixels?'text':'drawing',key,action,layouts:m1.layouts-m0.layouts,observerCalls:m1.callbacks-m0.callbacks,
    idleLayouts:m2.layouts-m1.layouts,idleCallbacks:m2.callbacks-m1.callbacks};
   report.gestures.push(entry);
   assert.equal(entry.idleCallbacks,0,JSON.stringify(entry));
   assert.equal(entry.idleLayouts,0,JSON.stringify(entry));
   assert.ok(entry.layouts<55&&entry.observerCalls<45,JSON.stringify(entry));
   for(const other of ['chart','drawing','dock'].filter(s=>s!==key)){
    assert.equal(after[other],before[other],id+' changed '+other);
    if(other==='dock'||before[other])assert.equal(after[other+'Pixels'],before[other+'Pixels']);
   }
   if(key==='dock'&&before.chartPixels&&!before.chart){
    assert.equal(after.chartPixels-before.chartPixels,before.dockPixels-after.dockPixels);
   }
   if(action==='escape')assert.deepEqual(after,before);
   else if(action==='double')assert.equal(after[key],start[key]);
   else assert.notEqual(after[key+'Pixels'],before[key+'Pixels'],id+' '+action);
  }
 }
 await exercise('#yarn-height-handle','dock');
 await exercise('#chart-height-handle','chart');
 await page.locator('#chart-height-handle').press('ArrowUp');
 await exercise('#yarn-height-handle','dock');
 const chart=await sizes();
 await tab(page,'drawing');await settle(page);
 assert.equal(await page.getAttribute('#yarn-toggle','aria-expanded'),'false');
 await page.click('#create-drawing');await visibility(page,'drawing');await snap(page,'drawing-1366x640');
 await exercise('#drawing-resize','drawing');
 await page.locator('#drawing-resize').press('ArrowUp');
 await page.click('#yarn-toggle');
 await exercise('#yarn-height-handle','dock');
 await page.locator('#yarn-height-handle').press('ArrowUp');
 const drawing=await sizes();
 await tab(page,'text');await settle(page);
 const text=await sizes();
 assert.equal(text.chart,chart.chart);assert.equal(text.dock,chart.dock);assert.equal(text.drawing,drawing.drawing);
 await tab(page,'drawing');await settle(page);
 assert.deepEqual(await sizes(),drawing);
 await page.click('#yarn-toggle');await tab(page,'text');await settle(page);
 assert.equal(await page.getAttribute('#yarn-toggle','aria-expanded'),'true');
 await page.locator('#chart-height-handle').dblclick();
 await session.detach();
}

async function compare(browser){
 const baseline=process.env.WEAVE_UI_BASELINE_DIR,sample=process.env.WEAVE_UI4_SAMPLE;
 if(!baseline||!sample){console.log('Project byte comparison requires WEAVE_UI_BASELINE_DIR and WEAVE_UI4_SAMPLE');return}
 const input=fs.readFileSync(sample),fixture=JSON.parse(input.toString('utf8').replace(/^\uFEFF/,''));
 assert.ok(fixture.yarn.warp.applied.cells.length&&fixture.yarn.weft.applied.cells.length);
 report.sampleSha256=hash(input);
 async function sequence(dir){
  const p=await browser.newPage({viewport:{width:1366,height:640},offline:true,acceptDownloads:true});
  p.setDefaultTimeout(7000);
  await require('./project-file-fixture.cjs')(p);
  await p.goto(pathToFileURL(path.join(dir,'index.html')).href);
  await p.locator('#project-file').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:input});
  await p.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('已開啟專案'));
  if(dir===root){
   await settle(p);
   assert.equal(await p.getAttribute('#yarn-toggle','aria-expanded'),'true');
   assert.ok(await p.evaluate(()=>['#chart','#shaft-chart','#yarn-add','#yarn-confirm','#yarn-confirm-weft'].every(s=>{
    const el=document.querySelector(s),host=el.closest('.result-panel,#yarn-editor'),a=el.getBoundingClientRect(),b=host.getBoundingClientRect();
    return host.scrollTop===0&&a.top>=b.top&&a.bottom<=b.bottom&&a.left>=b.left&&a.right<=b.right;
   })));
  }
  await p.click('[data-yarn-axis=warp]');
  await p.click('#yarn-add');
  const cell=p.locator('#yarn-grid .yarn-cell').last();
  await cell.locator('[data-field=yarnCode]').fill('UI4');
  await cell.locator('[data-field=count]').fill('2');
  if(await cell.getAttribute('data-select')!==null)await cell.click();else await cell.locator('[data-select]').click();
  await p.click('#yarn-group');
  await p.locator('#yarn-grid .yarn-group [data-repeat]').last().fill('3');
  await p.click('#yarn-confirm');
  assert.ok(await p.evaluate(()=>Weave.yarnData.getApplied('warp').cells.at(-1).yarnCode==='UI4'));
  await tab(p,'drawing');
  if(await p.getAttribute('#yarn-toggle','aria-expanded')==='false')await p.click('#yarn-toggle');
  await p.click('#yarn-update');await p.click('[data-update-mode=canvas]');
  await p.locator('#yarn-update-dialog').waitFor({state:'hidden'});
  await tab(p,'text');
  assert.equal(await p.evaluate(()=>Weave.yarn.validate(Weave.yarnData.getApplied('warp'))),fixture.drawing.width);
  const bytes={};
  async function download(selector){
   const [d]=await Promise.all([p.waitForEvent('download'),p.click(selector)]);
   return fs.readFileSync(await d.path());
  }
  bytes.project=await download('#save-project');
  assert.equal(JSON.parse(bytes.project).schemaVersion,1);
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{write:async([item])=>{
   window.payload=await Promise.all(['text/html','text/plain'].map(async t=>Array.from(new Uint8Array(await (await item.getType(t)).arrayBuffer()))));
  }}}));
  for(const type of ['actual','shaft','front','back']){
   await p.click(type==='actual'||type==='shaft'?'#chart-pair-tab':'#chart-simulation-tab');
   await p.evaluate(()=>window.payload=null);await p.click('#copy-'+type);
   await p.waitForFunction(()=>window.payload!==null);
   const [html,txt]=await p.evaluate(()=>window.payload);
   bytes[type+'.html']=Buffer.from(html);bytes[type+'.txt']=Buffer.from(txt);
   bytes[type+'.xlsx']=await download('#xlsx-'+type);
  }
  await p.close();return bytes;
 }
 const main=await sequence(baseline),branch=await sequence(root);
 for(const key of Object.keys(main)){
  assert.ok(main[key].equals(branch[key]),key+' differs');
  report.bytes.push({key,length:main[key].length,main:hash(main[key]),branch:hash(branch[key])});
 }
 assert.equal(report.bytes.length,13);
}
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 if(output)fs.mkdirSync(output,{recursive:true});
 const errors=[];
 try{
  const p=await browser.newPage({viewport:{width:1366,height:640},offline:true});
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{
   window.ui4RO=0;
   const Native=ResizeObserver;
   window.ResizeObserver=class extends Native{constructor(callback){super((...args)=>{window.ui4RO++;callback(...args)})}};
  });
  await require('./project-file-fixture.cjs')(p);
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  await observe(p);
  await defaults(p);
  await p.click('#collapse-input');await settle(p);
  assert.ok(await p.isVisible('#yarn-add'));
  await p.click('#collapse-input');await settle(p);
  await p.click('#yarn-add');await p.fill('[data-field=yarnCode]','N1');await p.fill('[data-field=count]','6');
  await p.click('#yarn-group');await p.fill('[data-repeat]','2');
  for(const rows of [12,40]){
   await generate(p,rows);
   await density(p,rows,true);
   await visibility(p,'12x'+rows);await snap(p,'chart-12x'+rows+'-1366x640');
  }
  await p.click('#yarn-toggle');
  assert.match(await p.innerText('#yarn-overview'),/經排 12 根.*尚未套用/);
  await p.click('#yarn-toggle');
  await preferences(p);
  await observe(p);await generate(p,40);await p.click('#yarn-toggle');await settle(p);
  await gestures(p);
  await p.setViewportSize({width:800,height:640});await settle(p);
  for(const id of ['#chart-pair-tab','#chart-simulation-tab']){
   await p.click(id);await settle(p);await snap(p,id.slice(1)+'-800x640');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await tab(p,'drawing');await settle(p);await snap(p,'drawing-800x640');
  await p.click('#yarn-toggle');await settle(p);await snap(p,'drawing-open-800x640');
  assert.ok(await p.isVisible('#yarn-add'));
  assert.deepEqual(errors,[]);
  await compare(browser);
  console.log('UI-4: '+report.layouts.length+' layouts, '+report.gestures.length+' gestures, '+report.bytes.length+' byte comparisons');
 }finally{
  if(output)fs.writeFileSync(path.join(output,'checks.json'),JSON.stringify(report,null,2)+'\n');
  await browser.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});
