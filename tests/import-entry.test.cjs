'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1100}}),passed=[],errors=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await context.addInitScript(()=>{
  window.ocrCalls=0;window.Tesseract={createWorker:async()=>({setParameters:async()=>{},terminate:async()=>{},recognize:async()=>{ocrCalls++;return{data:{text:'3\n4'}}}})};
 });
 const open=async()=>{const p=await context.newPage();await p.goto(pathToFileURL(path.join(root,'index.html')).href);await p.locator('#source').fill('1\n2');await p.locator('#draw').click();await p.waitForFunction(()=>!document.querySelector('#draw').disabled);return p};
 const drop=async(p,{name='pattern.txt',type='text/plain',text='1\n2\n1.2',url='',html='',target='body',event='drop'}={})=>p.evaluate(({name,type,text,url,html,target,event})=>{
  const data=new DataTransfer();if(name)data.items.add(new File([text],name,{type}));if(url)data.setData('text/uri-list',url);if(html)data.setData('text/html',html);
  return !document.querySelector(target).dispatchEvent(new DragEvent(event,{bubbles:true,cancelable:true,dataTransfer:data}));
 },{name,type,text,url,html,target,event});
 // Compare pixel snapshots only after the input panel transition and canvas resize.
 async function settledDrawing(p){
  await p.waitForFunction(()=>{
   const c=document.querySelector('#drawing-grid'),box=c.getBoundingClientRect();
   return document.querySelector('#app-main').getAnimations().length===0&&box.width>0&&
    c.width===Math.round(box.width*devicePixelRatio)&&c.height===Math.round(box.height*devicePixelRatio);
  });
  return p.locator('#drawing-grid').evaluate(c=>c.toDataURL());
 }
 const done=p=>p.waitForFunction(()=>document.querySelector('#import-actions').hidden);
 try{
  let p=await open();
  await drop(p,{event:'dragenter'});assert.equal(await p.locator('#file-drop-overlay').isVisible(),true);
  await p.keyboard.press('Escape');assert.equal(await p.locator('#file-drop-overlay').isVisible(),false);
  for(const event of ['dragleave','dragend','blur']){
   await drop(p,{event:'dragenter'});if(event==='blur')await p.evaluate(()=>window.dispatchEvent(new Event('blur')));else await drop(p,{event});
   assert.equal(await p.locator('#file-drop-overlay').isVisible(),false);
  }
  assert.equal(await drop(p,{event:'dragover'}),true);
  await p.locator('#collapse-input').click();assert.equal(await drop(p,{target:'#chart'}),true);await done(p);
  assert.equal(await p.locator('#source').inputValue(),'1\n2\n1.2');assert.equal(await p.locator('#import-status').isVisible(),true);
  assert.equal(await p.locator('#file-drop-overlay').isVisible(),false);assert.ok(p.url().startsWith('file:'));
  passed.push('全頁檔案拖放及收合時入口；提示在離開、Esc、失焦、結束及放置後消失，防止預設導頁');
  await p.locator('#collapse-input').click();await p.locator('[data-tab="drawing-panel"]').click();await p.locator('#fill-all').click();
  const draft=await settledDrawing(p),undo=await p.locator('#undo').isEnabled();
  await p.locator('#inspection-mode').click();await p.locator('#collapse-drawing-input').click();
  const locked=await settledDrawing(p);
  await drop(p,{name:'picture.png',type:'image/png',url:'https://unused.invalid/image.png',target:'#drawing-grid'});await done(p);
  assert.equal(await p.locator('#source').inputValue(),'3\n4');assert.equal(await p.evaluate(()=>ocrCalls),2);
  assert.equal(await settledDrawing(p),locked);
  assert.equal(await p.locator('#generate-text').isDisabled(),true);assert.equal(await p.locator('#undo').isDisabled(),true);
  await p.locator('#collapse-drawing-input').click();await p.locator('#inspection-mode').click();
  assert.equal(await settledDrawing(p),draft);assert.equal(await p.locator('#undo').isEnabled(),undo);
  await p.locator('#undo').click();assert.notEqual(await settledDrawing(p),draft);
  passed.push('圖片檔案優先於連結並沿用 OCR；繪製檢查模式下匯入不修改草稿、組織鎖定或復原');
  await p.locator('[data-tab="text-panel"]').click();await p.setViewportSize({width:390,height:1000});await p.waitForTimeout(260);
  await drop(p,{name:'bad.exe',type:'application/octet-stream'});await done(p);assert.match(await p.locator('#import-status').innerText(),/不支援/);
  assert.equal(await p.locator('#source').inputValue(),'3\n4');assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await p.screenshot({path:path.join(root,'.verification/import-narrow.png'),fullPage:true});await p.close();
  passed.push('窄視窗匯入介面無新增水平溢出，不支援檔案顯示錯誤且保留輸入');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/import-entry-report.json'),JSON.stringify({date:new Date().toISOString(),browser:await browser.version(),passed,limitations:'檔案拖放用瀏覽器 DataTransfer 事件；OCR 為替身，不代表真實辨識品質。'},null,2));
  console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
