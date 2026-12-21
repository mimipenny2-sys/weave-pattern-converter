'use strict';
// Deferred OCR/network doubles exercise ordering/cancellation, not OCR quality.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'..','node_modules');
const {chromium}=require(path.join(packages,'playwright')),JSZip=require(path.join(packages,'jszip'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext(),passed=[],errors=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await context.route('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',r=>r.fulfill({path:path.join(packages,'jszip/dist/jszip.min.js'),contentType:'application/javascript'}));
 await context.addInitScript(()=>{
  const deferred=()=>{const d={};d.promise=new Promise((resolve,reject)=>Object.assign(d,{resolve,reject}));return d};
  window.mock={workers:[],reads:[],fetches:[],holdCreate:false,holdParams:false,holdBitmap:false,creates:[],params:[],bitmaps:[]};
  window.Tesseract={createWorker:async(_lang,_mode,options)=>{
   const w={calls:[],terminated:0,logger:options.logger,setParameters:async()=>{if(mock.holdParams){const d=deferred();mock.params.push(d);await d.promise}},recognize:()=>{const d=deferred();w.calls.push(d);return d.promise},terminate:async()=>{w.terminated++}};
   mock.workers.push(w);if(mock.holdCreate){const d=deferred();mock.creates.push(d);await d.promise}return w;
  }};
  window.createImageBitmap=async()=>{if(mock.holdBitmap){const d=deferred();mock.bitmaps.push(d);await d.promise}throw new Error('Use original test blob')};
  const read=File.prototype.arrayBuffer;
  File.prototype.arrayBuffer=function(){if(!this.name.startsWith('hold-'))return read.call(this);const d=deferred();mock.reads.push({name:this.name,...d});return d.promise};
  window.WEAVE_OCR_ENDPOINT='https://ocr.invalid/test';
  window.fetch=async(url,options)=>{if(url!==WEAVE_OCR_ENDPOINT)throw new Error('Unexpected network');const d=deferred();mock.fetches.push({...d,signal:options.signal});return d.promise};
 });
 const open=async()=>{const p=await context.newPage();p.on('dialog',d=>d.accept());await p.goto(pathToFileURL(path.join(root,'index.html')).href);await p.locator('#source').fill('1\n2');return p};
 const upload=(p,name='image.png')=>p.locator('#media-file').setInputFiles({name,mimeType:'image/png',buffer:Buffer.from('image')});
 const waitCall=(p,w,c)=>p.waitForFunction(([w,c])=>mock.workers[w]?.calls.length>=c,[w,c]);
 const resolveCall=(p,w,c,text='3\n4')=>p.evaluate(([w,c,text])=>mock.workers[w].calls[c].resolve({data:{text}}),[w,c,text]);
 const lastRound=async(p,w=0)=>{await waitCall(p,w,1);await resolveCall(p,w,0);await waitCall(p,w,2)};
 const flush=p=>p.evaluate(()=>new Promise(r=>setTimeout(r,0)));
 const done=p=>p.waitForFunction(()=>document.querySelector('#import-actions').hidden);
 try{
  let p=await open();await upload(p);await lastRound(p);await p.locator('#cancel-import').click();await resolveCall(p,0,1,'9\n8');await flush(p);
  assert.equal(await p.locator('#source').inputValue(),'1\n2');assert.equal(await p.locator('#import-status').innerText(),'辨識已取消。');assert.equal(await p.evaluate(()=>mock.workers[0].terminated),1);await p.close();
  passed.push('最後一輪 OCR 等待中取消：晚到結果不套用，worker 清理一次');

  p=await open();await upload(p,'old.png');await lastRound(p);await upload(p,'new.png');await waitCall(p,1,1);
  const status=await p.locator('#import-status').innerText();await resolveCall(p,0,1,'8\n9');await p.evaluate(()=>mock.workers[0].logger({status:'recognizing text',progress:.99}));await flush(p);
  assert.equal(await p.locator('#import-status').innerText(),status);assert.equal(await p.locator('#import-actions').isVisible(),true);
  await lastRound(p,1);await resolveCall(p,1,1,'5\n6\n7');await done(p);assert.equal(await p.locator('#source').inputValue(),'5\n6\n7');await p.close();
  passed.push('新匯入取代舊匯入：舊結果／進度／finally 不影響新工作');

  p=await open();await upload(p);await lastRound(p);await upload(p,'new.png');await lastRound(p,1);await p.locator('#cancel-import').click();
  await p.evaluate(()=>mock.workers[0].calls[1].reject(new Error('late old failure')));await resolveCall(p,1,1);await flush(p);
  assert.equal(await p.locator('#source').inputValue(),'1\n2');assert.equal(await p.locator('#import-status').innerText(),'辨識已取消。');await p.close();
  passed.push('取消只針對當前工作；舊失敗不能覆蓋新工作的取消狀態');

  for(const field of ['source','threading']){
   p=await open();await upload(p);await lastRound(p);await p.locator('#'+field).fill('7.7');await resolveCall(p,0,1);await flush(p);
   assert.equal(await p.locator('#'+field).inputValue(),'7.7');assert.match(await p.locator('#import-status').innerText(),/輸入已變更/);await p.close();
  }
  passed.push('手動修改紋版或穿紗會取消匯入，保留新輸入');

  for(const [flag,queue] of [['holdCreate','creates'],['holdParams','params'],['holdBitmap','bitmaps']]){
   p=await open();await p.evaluate(flag=>mock[flag]=true,flag);await upload(p);await p.waitForFunction(q=>mock[q].length===1,queue);await p.locator('#cancel-import').click();await p.evaluate(q=>mock[q][0].resolve(),queue);await flush(p);
   assert.equal(await p.locator('#source').inputValue(),'1\n2');assert.equal(await p.evaluate(()=>mock.workers[0].terminated),1);await p.close();
  }
  passed.push('worker 建立／參數設定／圖片預處理等待中取消，晚建立的 worker 亦清理');

  p=await open();await p.locator('#file').setInputFiles({name:'hold-old.txt',mimeType:'text/plain',buffer:Buffer.from('8')});await p.waitForFunction(()=>mock.reads.length===1);
  await p.locator('#file').setInputFiles({name:'new.txt',mimeType:'text/plain',buffer:Buffer.from('1\n2')});await p.waitForFunction(()=>document.querySelector('#summary').textContent.includes('2 經'));
  await p.evaluate(()=>mock.reads[0].resolve(new TextEncoder().encode('9').buffer));await flush(p);assert.equal(await p.locator('#source').inputValue(),'1\n2');await p.close();
  passed.push('Word／文字非同步讀取亦受同一工作所有權保護，舊檔不能覆蓋新檔');

  p=await open();await upload(p);await lastRound(p);await p.locator('#file').setInputFiles({name:'new.txt',mimeType:'text/plain',buffer:Buffer.from('1\n2')});await p.waitForFunction(()=>document.querySelector('#summary').textContent.includes('2 經'));
  await resolveCall(p,0,1);await flush(p);assert.equal(await p.locator('#source').inputValue(),'1\n2');await p.close();
  passed.push('跨入口匯入：新文件取消尚在 OCR 的圖片工作');

  const zip=new JSZip();zip.file('ppt/slides/slide1.xml','<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:t>紋版：</a:t></a:p><a:p><a:t>1.2</a:t></a:p><a:p><a:t>共1緯一循環</a:t></a:p></p:sld>');zip.file('ppt/slides/_rels/slide1.xml.rels','<Relationships><Relationship Target="../media/image.png"/></Relationships>');zip.file('ppt/media/image.png','image');
  p=await open();await p.locator('#media-file').setInputFiles({name:'test.pptx',mimeType:'application/octet-stream',buffer:await zip.generateAsync({type:'nodebuffer'})});await lastRound(p);await p.locator('#cancel-import').click();await resolveCall(p,0,1);await flush(p);
  assert.equal(await p.locator('#source').inputValue(),'1\n2');assert.equal(await p.locator('#document-choice').isVisible(),false);await p.close();
  passed.push('PPTX 最後一張圖片取消不吞成一般警告，不提交先前已抽出的部分文字');

  p=await open();await upload(p);await lastRound(p);await p.locator('#cloud-ocr').click();await p.waitForFunction(()=>mock.fetches.length===1);await resolveCall(p,0,1);await flush(p);
  assert.match(await p.locator('#import-status').innerText(),/雲端/);await p.locator('#source').fill('7');assert.equal(await p.evaluate(()=>mock.fetches[0].signal.aborted),true);
  await p.evaluate(()=>mock.fetches[0].resolve({ok:true,json:async()=>({patterns:[{title:'remote',rows:[[9]]}]})}));await flush(p);assert.equal(await p.locator('#source').inputValue(),'7');await p.close();
  passed.push('既有雲端流程取代本機 OCR，帶入取消 signal；晚到回應不覆蓋新輸入（服務替身）');

  p=await open();await upload(p);await lastRound(p);await p.locator('#draw').click();await p.waitForFunction(()=>document.querySelector('#summary').textContent.includes('2 經'));await resolveCall(p,0,1);await flush(p);assert.equal(await p.locator('#source').inputValue(),'1\n2');await p.close();
  passed.push('使用者生成正式圖會取消尚未完成的辨識');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/v0.4.0/imports-report.json'),JSON.stringify({browser:await browser.version(),passed,limitations:'OCR 與雲端為可控替身；不代表實際辨識品質或雲端連線驗證。'},null,2));console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
