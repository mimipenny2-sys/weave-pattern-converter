'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'..','node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
 const p=await context.newPage(),passed=[],errors=[];
 context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
 p.on('pageerror',e=>errors.push(e.message));
 const idle=()=>p.waitForFunction(()=>!document.querySelector('#draw').disabled);
 const counts=()=>p.locator('#shaft-counts tr:last-child td').allTextContents();
 try{
  await p.addInitScript(()=>{
   // Exercise the public calculation boundary without exposing the formal model.
   const freeze=Object.freeze;
   Object.freeze=function(value){
    if(value?.reorderModel){const reorder=value.reorderModel;return freeze({...value,reorderModel:(...args)=>(window.__testReorder||reorder)(...args)})}
    return freeze(value);
   };
  });
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  await p.evaluate(()=>{const old=Weave.charts.MatrixCanvas.prototype.setData;Weave.charts.MatrixCanvas.prototype.setData=function(...a){this.canvas.testView=this;return old.apply(this,a)}});
  await p.locator('#source').fill('1.1.3\n1\n0\n2.3\n1\n共2緯一循環');
  await p.locator('#threading').fill('3.1.3.1.4');
  await p.locator('#draw').click();await p.locator('#operation-confirm [value="yes"]').click();await idle();
  assert.deepEqual(await counts(),['3','1','2','0']);
  const popupEvent=p.waitForEvent('popup');await p.locator('[data-detail="shaft"]').click();const popup=await popupEvent;
  assert.deepEqual(await popup.locator('td').allTextContents(),['3','1','2','0']);
  await p.locator('#flip').click();await idle();
  assert.deepEqual(await counts(),['2','4','3','5']);
  assert.deepEqual(await popup.locator('td').allTextContents(),['3','1','2','0']);
  await p.locator('#flip').click();await idle();assert.deepEqual(await counts(),['3','1','2','0']);
  passed.push('生成、循環不一致確認、翻面／兩次還原、舊 Shafts 視窗統計快照');
  for(const width of [390,800,1100,1101,1250,1320,1440,1920]){
   await p.setViewportSize({width,height:1000});
   const layout=await p.evaluate(()=>{const a=document.querySelector('#chart').getBoundingClientRect(),b=document.querySelector('#shaft-chart').getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,top:Math.abs(a.top-b.top),bottom:Math.abs(a.bottom-b.bottom)}});
   assert.equal(layout.overflow,false,`width ${width}`);if(width>1100){assert.ok(layout.top<1);assert.ok(layout.bottom<1)}
  }
  passed.push('8 種視窗寬度無水平溢出；桌面雙圖畫布保持對齊');
  await p.setViewportSize({width:1440,height:1000});
  await p.screenshot({path:path.join(root,'.verification/v0.4.1/shafts.png'),fullPage:true});
  const snapshot=()=>p.evaluate(()=>Object.fromEntries(['chart','shaft-chart','simulation-front','simulation-back'].map(id=>{const v=document.getElementById(id).testView;return[id,{data:v.data.map(r=>[...r]),thread:v.thread}]})));
  const original=await snapshot(),originalText=await p.locator('#source').inputValue();
  const exportBytes=async id=>{const event=p.waitForEvent('download');await p.locator(id).click();return fs.readFile(await(await event).path())};
  const oldExport=await exportBytes('#xlsx-actual');
  await p.locator('[data-tab="drawing-panel"]').click();await p.locator('#load-current').click();
  const draft=await p.locator('#drawing-grid').evaluate(c=>c.toDataURL());
  await p.locator('[data-tab="text-panel"]').click();
  const drag=async(from,to)=>{
   const a=await p.locator(`#shaft-counts [data-shaft="${from}"]`).boundingBox(),b=await p.locator(`#shaft-counts [data-shaft="${to}"]`).boundingBox();
   await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();await p.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:5});await p.mouse.up();
  };
  for(const cancel of ['cancel','escape']){
   await p.locator('#reorder-shafts').click();await drag(3,1);
   assert.deepEqual(await snapshot(),original);assert.equal(await p.locator('#source').inputValue(),originalText);
   if(cancel==='escape')await p.keyboard.press('Escape');else await p.locator('#shaft-order-cancel').click();
   await idle();assert.deepEqual(await snapshot(),original);
  }
  for(const mode of ['failure','cancel']){
   await p.evaluate(mode=>{window.__testReorder=mode==='failure'?async()=>{throw new Error('測試重排失敗')}:(_model,_order,{signal,onProgress})=>new Promise((resolve,reject)=>{onProgress(0);signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true})})},mode);
   await p.locator('#reorder-shafts').click();await drag(3,1);await p.locator('#shaft-order-confirm').click();
   if(mode==='cancel')await p.locator('#cancel-build').click();await idle();
   assert.deepEqual(await snapshot(),original);assert.equal(await p.locator('#source').inputValue(),originalText);assert.equal(await p.locator('#threading').inputValue(),'3.1.3.1.4');assert.deepEqual(await counts(),['3','1','2','0']);
   assert.equal(await p.locator('#shaft-order-panel').isVisible(),false);assert.equal(await p.locator('#reorder-shafts').isDisabled(),false);
   if(mode==='failure')assert.match(await p.locator('#error').innerText(),/測試重排失敗/);
   assert.deepEqual(await exportBytes('#xlsx-actual'),oldExport);
  }
  await p.evaluate(()=>{delete window.__testReorder});
  passed.push('確認後核心失敗／運算取消均保留正式矩陣、文字、穿紗、統計與匯出，解鎖後可重試');
  await p.locator('#source').fill('9');
  await p.locator('#reorder-shafts').click();assert.match(await p.locator('#shaft-order-message').innerText(),/文字與正式圖不同/);
  await drag(3,1);
  assert.deepEqual(await p.locator('#shaft-counts [data-shaft]').evaluateAll(es=>es.map(e=>+e.dataset.shaft)),[3,1,2,4]);
  await p.locator('#shaft-order-confirm').click();await idle();
  const reordered=await snapshot();
  assert.deepEqual(reordered.chart.data,original.chart.data);assert.deepEqual(reordered['simulation-back'],original['simulation-back']);
  assert.deepEqual(reordered.chart.thread,[1,2,1,2,4]);
  assert.deepEqual(await counts(),['2','3','1','0']);
  assert.equal(await p.locator('#source').inputValue(),'1.2\n2\n0\n1.3\n2\n\n共2緯一循環');
  assert.deepEqual(await exportBytes('#xlsx-actual'),oldExport);
  const JSZip=require(path.join(packages,'jszip')),zip=await JSZip.loadAsync(await exportBytes('#xlsx-shaft'));
  const xml=await zip.file('xl/worksheets/sheet1.xml').async('text');assert.match(xml,/<dimension ref="A1:D5"/);assert.match(xml,/<c r="B1"/);
  assert.deepEqual(await popup.locator('td').allTextContents(),['3','1','2','0']);
  await p.locator('[data-tab="drawing-panel"]').click();assert.equal(await p.locator('#drawing-grid').evaluate(c=>c.toDataURL()),draft);
  await p.locator('#load-current').click();assert.equal(await p.locator('#drawing-grid').evaluate(c=>c.toDataURL()),draft);
  await p.locator('[data-tab="text-panel"]').click();
  await p.locator('#draw').click();await p.locator('#operation-confirm [value="yes"]').click();await idle();assert.deepEqual(await snapshot(),reordered);
  await p.locator('#flip').click();await idle();assert.deepEqual(await counts(),['3','2','4','5']);
  await p.locator('#flip').click();await idle();assert.deepEqual(await snapshot(),reordered);
  await p.locator('#reorder-shafts').click();assert.deepEqual(await p.locator('#shaft-counts [data-shaft]').evaluateAll(es=>es.map(e=>+e.dataset.shaft)),[1,2,3,4]);
  await drag(4,1);await p.screenshot({path:path.join(root,'.verification/v0.4.1/reorder.png')});
  await p.locator('#shaft-order-confirm').click();await idle();assert.deepEqual(await counts(),['0','2','3','1']);
  assert.deepEqual((await snapshot()).chart.data,original.chart.data);
  passed.push('真實滑鼠拖曳暫存、取消／Esc、確認重編文字與穿紗、連續重排、翻面／再生成、布面與 XLSX 不變、草稿與舊視窗隔離');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/v0.4.1/shafts-browser-report.json'),JSON.stringify({browser:await browser.version(),passed},null,2));
  console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
