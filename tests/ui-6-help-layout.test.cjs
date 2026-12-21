'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
 const p=await browser.newPage({offline:true,viewport:{width:1366,height:599}});
 p.setDefaultTimeout(4500);
 const errors=[],loc=s=>p.locator(s),click=s=>loc(s).click();
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
 const shot=async name=>{if(process.env.UI6_SHOTS){fs.mkdirSync(process.env.UI6_SHOTS,{recursive:true});await p.screenshot({path:path.join(process.env.UI6_SHOTS,name+'.png')})}};
 const check=async()=>{
  const sizes=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('#input-panel,#text-panel,#drawing-input-panel')].map(n=>[n.id,n.scrollHeight-n.clientHeight]));
  assert.ok(sizes.every(([,diff])=>diff<=1),JSON.stringify(sizes));
 };
 const seen=new Set();
 async function help(){
  for(const b of await loc('button.help:visible').all()){
   const id=await b.getAttribute('popovertarget'),pop=loc('#'+id),rect=await b.boundingBox();
   seen.add(id);
   await b.press('Enter'); await p.waitForTimeout(60);
   assert.equal(await loc(':popover-open').count(),1,id);
   const box=await pop.boundingBox();
   assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=1366&&box.y+box.height<=599,id);
   assert.deepEqual(await b.boundingBox(),rect);
   await p.keyboard.press('Escape');assert.equal(await pop.isVisible(),false);
   await b.click();await pop.locator('button').click();assert.equal(await pop.isVisible(),false);
   await b.click();await p.mouse.click(2,2);assert.equal(await pop.isVisible(),false);
  }
 }
 for(const source of ['word','media','url']){
  await click('[data-import-source='+source+'-source]');await check();
  await shot(source+'-599');
 }
 await click('#yarn-toggle');await help();
 await loc('#source').fill('1.3\n2');
 const busy=await p.evaluate(()=>new Promise(resolve=>{
  const draw=document.querySelector('#draw');
  const observer=new MutationObserver(()=>{
   observer.disconnect();
   resolve([...document.querySelectorAll('button.help')].every(b=>!b.disabled));
  });
  observer.observe(draw,{attributes:true,attributeFilter:['disabled']});draw.click();
 }));
 assert.ok(busy);await p.waitForFunction(()=>!document.querySelector('#draw').disabled);
 await click('[data-tab=drawing-panel]');await check();await help();
 assert.equal(seen.size,8);
 await p.evaluate(()=>{document.querySelector('#excel-sheet-choice').hidden=false;document.querySelector('#excel-import-cancel').hidden=false});
 await check();
 await p.evaluate(()=>Weave.help.project('已取消開啟專案。','brief'));
 await p.waitForTimeout(4100);assert.equal(await loc('#project-save-status').textContent(),'');
 await p.evaluate(()=>Weave.help.project('無法開啟專案。','error'));
 await p.waitForTimeout(4100);assert.ok(await loc('#project-save-status').isVisible());
 await click('#dismiss-project');assert.equal(await loc('#project-save-status').isVisible(),false);
 await p.evaluate(()=>Weave.help.project('正在檢查專案檔…','busy'));
 assert.equal(await loc('#dismiss-project').isVisible(),false);
 for(const width of [1366,800]){await p.setViewportSize({width,height:640});await shot('draw-'+width)}
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
