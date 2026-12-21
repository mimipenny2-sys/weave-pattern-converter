'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
const root=path.resolve(__dirname,'..'),out=process.env.R3_OUTPUT;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
 const p=await browser.newPage({offline:true,viewport:{width:1366,height:599}});
 p.setDefaultTimeout(5000);
 const errors=[],loc=s=>p.locator(s),click=s=>loc(s).click();
 p.on('pageerror',e=>errors.push(e.message));
 async function shots(name){
  if(!process.env.R3_SHOTS)return;
  for(const [width,height] of [[1366,599],[1366,640],[800,640]]){
   await p.setViewportSize({width,height});await p.mouse.move(0,0);
   await p.waitForTimeout(500);
   await p.screenshot({path:path.join(process.env.R3_SHOTS,width+'x'+height+'-'+name+'.png'),animations:'disabled',caret:'hide'});
  }
  await p.setViewportSize({width:1366,height:599});await p.waitForTimeout(220);
 }
 await p.goto(pathToFileURL(path.join(root,'index.html')).href);
 await p.evaluate(()=>{
  const proto=Weave.charts.MatrixCanvas.prototype,original=proto.setData;
  proto.setData=function(...args){this.canvas.view=this;return original.apply(this,args)};
 });
 const generate=async source=>{
  await loc('#source').fill(source);
  return p.evaluate(()=>document.querySelector('#draw').onclick());
 };
 const mode=(type,color)=>click('[data-simulation='+type+'][data-simulation-mode='+color+']');
 const state=()=>p.evaluate(()=>['chart','shaft-chart','simulation-front','simulation-back'].map(id=>{
  const v=document.getElementById(id).view;
  return [!!v.yarnColors,!!v.rotated,v.selectedShaft??v.pair?.selectedShaft,!!v.threadCollapsed,v.rows,v.cols];
 }));
 await loc('#threading').fill('1.2.1.3.2.1');
 assert.ok(await generate('1\n2\n3'));
 await mode('actual','color');await mode('actual','mono');await mode('actual','color');
 await click('#shaft-counts [data-usage-shaft="1"]');
 await click('#toggle-thread');
 const pair=await state();
 assert.deepEqual(pair[0].slice(0,4),[true,false,1,true]);
 assert.equal(pair[1][2],1);
 await shots('pair');
 const open=async selector=>{
  const [win]=await Promise.all([p.waitForEvent('popup'),click(selector)]);
  await win.waitForSelector('canvas');await win.waitForTimeout(300);return win;
 };
 const detail=await open('[data-detail=actual]');
 assert.equal(await detail.getAttribute('[data-a=thread]','aria-expanded'),'false');
 assert.equal(await detail.getAttribute('[data-usage-shaft="1"]','aria-pressed'),'true');
 await click('#chart-simulation-tab');
 await mode('front','color');await click('[data-rotate=front]');
 const simulation=await state();
 assert.deepEqual(simulation[2].slice(0,2),[true,true]);
 assert.deepEqual(simulation[3].slice(0,2),[false,false]);
 await shots('simulation');
 const expanded=await open('[data-expand=front]');
 assert.equal(await expanded.getAttribute('[data-a=rotate]','aria-pressed'),'true');
 assert.equal(await expanded.getAttribute('[data-color=color]','aria-pressed'),'true');
 const pixels=win=>win.evaluate(()=>document.querySelector('canvas').toDataURL());
 const old=[await pixels(detail),await pixels(expanded)];
 await p.evaluate(()=>{
  const proto=Weave.charts.MatrixCanvas.prototype,original=proto.setData;
  proto.setData=function(...args){proto.setData=original;original.apply(this,args);throw Error('R3 rollback')};
 });
 assert.equal(await generate('3\n1'),false);
 assert.deepEqual(await state(),simulation);
 assert.equal(await loc('[data-rotate=front]').getAttribute('aria-pressed'),'true');
 assert.ok(await generate('3\n1'));
 assert.deepEqual([await pixels(detail),await pixels(expanded)],old);
 if(out)fs.writeFileSync(path.join(out,'charts.json'),JSON.stringify({pair,simulation,replaced:await state()}));
 console.log('chart controls and snapshots passed');
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
