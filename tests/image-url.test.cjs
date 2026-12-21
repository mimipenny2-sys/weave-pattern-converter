'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 let imageBytes;const requests=[];
 const server=http.createServer((req,res)=>{
  requests.push(req.url);if(req.url!=='/no-cors')res.setHeader('Access-Control-Allow-Origin','*');
  if(req.url==='/404'){res.writeHead(404);return res.end('missing')}
  if(req.url==='/offline'){req.socket.destroy();return}
  if(req.url==='/page.png'){res.setHeader('Content-Type','text/html');return res.end('<html>not an image</html>')}
  res.setHeader('Content-Type',req.url==='/opaque'?'application/octet-stream':'image/png');
  res.end(req.url==='/broken'?Buffer.from('invalid png'):imageBytes);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1100}}),passed=[],errors=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await context.addInitScript(()=>{window.ocrCalls=0;window.Tesseract={createWorker:async()=>({setParameters:async()=>{},terminate:async()=>{},recognize:async()=>{ocrCalls++;return{data:{text:'3\n4'}}}})}});
 const open=async()=>{const p=await context.newPage();await p.goto(pathToFileURL(path.join(root,'index.html')).href);await p.locator('#source').fill('1\n2');await p.locator('#draw').click();await p.waitForFunction(()=>!document.querySelector('#draw').disabled);return p};
 const start=async(p,url)=>{
  await p.locator('[data-import-source="url-source"]').click();
  await p.locator('#image-url').fill(url);
  await p.locator('#import-image-url').click();
 };
 const done=p=>p.waitForFunction(()=>document.querySelector('#import-actions').hidden);
 const formal=p=>p.locator('#chart').evaluate(c=>c.toDataURL());
 const flush=p=>p.evaluate(()=>new Promise(r=>setTimeout(r,30)));
 const drop=async(p,{url='',html='',file=false}={})=>p.evaluate(({url,html,file})=>{const data=new DataTransfer();if(url)data.setData('text/uri-list',url);if(html)data.setData('text/html',html);if(file)data.items.add(new File(['image'],'local.png',{type:'image/png'}));return !document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}))},{url,html,file});
 const mockFetch=async p=>p.evaluate(()=>{
  const real=window.fetch;window.pending=[];
  window.fetch=(url,options)=>{if(!url.startsWith('https://held.invalid/'))return real(url,options);return new Promise((resolve,reject)=>pending.push({resolve,reject,signal:options.signal}))};
 });
 const release=async(p,index=0,mode='valid')=>p.evaluate(async({index,mode})=>{
  const c=document.createElement('canvas');c.width=c.height=8;const blob=await new Promise(r=>c.toBlob(r));
  if(mode==='reject')pending[index].reject(new TypeError('late failure'));else pending[index].resolve({ok:true,blob:()=>mode==='body'?new Promise(resolve=>window.bodyRelease=()=>resolve(blob)):Promise.resolve(blob)});
 },{index,mode});
 try{
  let p=await open();const data=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=8;return c.toDataURL()});imageBytes=Buffer.from(data.split(',')[1],'base64');
  for(const route of ['/image','/opaque']){await start(p,base+route);await done(p);assert.equal(await p.locator('#source').inputValue(),'3\n4');assert.match(await p.locator('#import-status').innerText(),/已辨識/)}
  assert.equal(await p.evaluate(()=>ocrCalls),4);
  passed.push('file:// 頁面實際 fetch 有 CORS 許可的無副檔名／非圖片 MIME 圖片，解碼後沿用兩輪 OCR（OCR 替身）');
  const saved=await formal(p),text=await p.locator('#source').inputValue();
  for(const [url,pattern] of [['bad url',/完整/],['ftp://example.com/image.png',/http/],[base+'/404',/HTTP 404/],[base+'/page.png',/不是可支援的圖片/],[base+'/broken',/不是可支援的圖片/],[base+'/no-cors',/CORS/],[base+'/offline',/網路/]]){
   await start(p,url);await done(p);assert.match(await p.locator('#import-status').innerText(),pattern,url);assert.equal(await p.locator('#source').inputValue(),text);assert.equal(await formal(p),saved);
  }
  passed.push('無效協定／網址、HTTP 404、偽圖片網頁、損壞圖片、真實 CORS 阻擋及網路中斷均保留輸入與正式圖');
  let count=requests.length;
  await drop(p,{url:base+'/image',html:`<img src="${data}">`});await done(p);assert.equal(requests.length,count,'embedded bytes avoid downloading');
  await drop(p,{url:base+'/image',html:`<img src="${data}">`,file:true});await done(p);assert.equal(requests.length,count);
  assert.equal(await drop(p,{url:base+'/image'}),true);await done(p);assert.equal(requests.length,count+1);
  await drop(p,{url:base+'/image',html:'<img src="data:image/png;base64,YmFk">'});await done(p);assert.equal(requests.length,count+2,'invalid embedded image may fall back to URL');
  assert.equal(await p.locator('#source').inputValue(),'3\n4');await p.close();
  passed.push('拖入直接連結／HTML 圖片：本機圖片優先，已有有效圖片內容不下載，無效內容可回退直接網址');

  for(const action of ['cancel','source','threading','image-url','generate','file','new-url']){
   p=await open();await mockFetch(p);await start(p,'https://held.invalid/old');await p.waitForFunction(()=>pending.length===1);
   if(action==='cancel')await p.locator('#cancel-import').click();
   else if(['source','threading','image-url'].includes(action))await p.locator('#'+action).fill('new value');
   else if(action==='generate')await p.locator('#draw').click();
   else if(action==='file'){await p.locator('#file').setInputFiles({name:'new.txt',mimeType:'text/plain',buffer:Buffer.from('2\n1')});await done(p);await p.waitForFunction(()=>!document.querySelector('#draw').disabled);assert.equal(await p.locator('#source').inputValue(),'2\n1');}
   else{await start(p,'https://held.invalid/new');await p.waitForFunction(()=>pending.length===2)}
   assert.equal(await p.evaluate(()=>pending[0].signal.aborted),true,action);
   const state=await p.evaluate(()=>({source:document.querySelector('#source').value,thread:document.querySelector('#threading').value,status:document.querySelector('#import-status').textContent}));
   await release(p,0,action==='new-url'?'reject':'valid');await flush(p);
   assert.deepEqual(await p.evaluate(()=>({source:document.querySelector('#source').value,thread:document.querySelector('#threading').value,status:document.querySelector('#import-status').textContent})),state,action);
   if(action==='new-url'){assert.equal(await p.locator('#import-actions').isVisible(),true);await release(p,1);await done(p);assert.equal(await p.locator('#source').inputValue(),'3\n4')}
   await p.close();
  }
  passed.push('網址等待中取消、手改紋版／穿紗／網址、生成、新檔案及新網址取代，晚到結果／錯誤／finally 不覆蓋新工作');
  for(const boundary of ['body','decode']){
   p=await open();await mockFetch(p);
   if(boundary==='decode')await p.evaluate(()=>{const real=createImageBitmap;window.createImageBitmap=blob=>new Promise(resolve=>window.decodeRelease=async()=>resolve(await real(blob)))});
   await start(p,'https://held.invalid/slow');await release(p,0,boundary==='body'?'body':'valid');
   await p.waitForFunction(key=>typeof window[key]==='function',boundary==='body'?'bodyRelease':'decodeRelease');
   await p.locator('#cancel-import').click();await p.evaluate(key=>window[key](),boundary==='body'?'bodyRelease':'decodeRelease');await flush(p);
   assert.equal(await p.locator('#source').inputValue(),'1\n2');assert.equal(await p.evaluate(()=>ocrCalls),0);await p.close();
  }
  passed.push('下載內容與實際圖片解碼等待中取消，不啟動 OCR、不更動輸入');
  p=await open();await p.locator('#file').setInputFiles({name:'choices.txt',mimeType:'text/plain',buffer:Buffer.from('A\n紋版：\n1\n共1緯一循環\nB\n紋版：\n2\n共1緯一循環')});await done(p);await p.waitForFunction(()=>!document.querySelector('#draw').disabled);
  assert.equal(await p.locator('#pattern-select option').count(),2);await mockFetch(p);await start(p,'https://held.invalid/select');await p.locator('#pattern-select').selectOption('1');
  const selected=await p.locator('#source').inputValue();await release(p);await flush(p);assert.equal(await p.locator('#source').inputValue(),selected);assert.equal(await p.evaluate(()=>pending[0].signal.aborted),true);await p.close();
  passed.push('網址讀取時既有紋版選單仍可切換；切換項目取消舊工作，保留選擇內容');
  p=await open();await p.locator('[data-tab="drawing-panel"]').click();await p.locator('#fill-all').click();
  await p.locator('#inspection-mode').click();const draft=await p.locator('#drawing-grid').evaluate(c=>c.toDataURL()),before=await formal(p);
  await drop(p,{url:base+'/page.png'});await done(p);assert.match(await p.locator('#import-status').innerText(),/不是可支援的圖片/);
  assert.equal(await p.locator('#drawing-grid').evaluate(c=>c.toDataURL()),draft);assert.equal(await formal(p),before);assert.equal(await p.locator('#source').inputValue(),'1\n2');
  assert.equal(await p.locator('#generate-text').isDisabled(),true);
  await p.locator('#inspection-mode').click();await p.locator('#undo').click();assert.notEqual(await p.locator('#drawing-grid').evaluate(c=>c.toDataURL()),draft);
  await p.locator('[data-tab="text-panel"]').click();await p.screenshot({path:path.join(root,'.verification/import-desktop.png'),fullPage:true});await p.close();
  passed.push('繪製檢查模式下拖入無效網址，草稿、正式圖、輸入及復原紀錄均保留');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/image-url-report.json'),JSON.stringify({date:new Date().toISOString(),browser:await browser.version(),passed,limitations:'HTTP/CORS 由測試用本機來源驗證；非外站可用性保證。OCR 為替身；競態使用延遲 fetch／解碼替身。'},null,2));console.log(passed.join('\n'));
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
}
main().catch(e=>{console.error(e);process.exitCode=1});
