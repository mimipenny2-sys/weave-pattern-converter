'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const root=path.resolve(__dirname,'..');
const launch=()=>chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const upload=(p,id,name,bytes,mimeType='application/octet-stream')=>p.setInputFiles('#'+id,{name,mimeType,buffer:Buffer.from(bytes)});
const done=p=>p.waitForFunction(()=>document.querySelector('#import-actions').hidden&&!document.querySelector('#draw').disabled);

const JSZip=require(path.join(packages,'jszip'));
const mismatch='甲\n穿紗：1.2\n共3條一循環\n紋版：\n1\n2\n共4緯一循環\n';
const invalid='乙\n穿紗：未知穿法\n紋版：\n1\n共1緯一循環';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
async function presentation(media){
 const zip=new JSZip();
 zip.file('ppt/slides/slide1.xml','<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:t>紋版：</a:t></a:p><a:p><a:t>1.2</a:t></a:p><a:p><a:t>共1緯一循環</a:t></a:p></p:sld>');
 if(media){
  zip.file('ppt/slides/_rels/slide1.xml.rels','<Relationships><Relationship Target="../media/image.png"/></Relationships>');
  zip.file('ppt/media/image.png',png);
 }
 return zip.generateAsync({type:'nodebuffer'});
}
async function exercise(browser,dir,[id,name,bytes]){
 const p=await browser.newPage({viewport:{width:1366,height:599},acceptDownloads:true});
 p.setDefaultTimeout(9000);
 const messages=[],errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 p.on('dialog',async dialog=>{
  messages.push([dialog.type(),dialog.message()]);
  await (id==='cloud-decline'?dialog.dismiss():dialog.accept());
 });
 await p.route(/^https?:/,r=>r.abort());
 await p.addInitScript(({id,png})=>{
  window.Tesseract={createWorker:async()=>({
   async setParameters(){},async terminate(){},
   async recognize(){
    if(id.startsWith('cloud-')&&!window.released){
     await new Promise(resolve=>{window.finishLocal=()=>{window.released=true;resolve()}});
    }
    if(id==='pptx-warning')throw Error('test OCR');
    const text=id==='image-empty'?'':id==='image-warning'?'123\n1\n2':'3\n4';
    return {data:{text}};
   }
  })};
  // A local sentinel intercepted by the double. No external service is contacted.
  window.WEAVE_OCR_ENDPOINT='mock:recognition';
  window.fetch=async url=>{
   if(url===window.WEAVE_OCR_ENDPOINT)return {
    ok:id!=='cloud-http',status:503,
    json:async()=>({patterns:id==='cloud-empty'?[]:[{title:'test',rows:[[2],[1]]}]})
   };
   if(id==='url-cors')throw new TypeError('blocked');
   if(id==='url-http'||url.endsWith('/bad'))return {ok:false,status:404};
   return {ok:true,blob:async()=>new Blob([id==='url-corrupt'?'bad':new Uint8Array(png)],{type:'image/png'})};
  };
 },{id,png:[...png]});
 await require('./project-file-fixture.cjs')(p);
 await p.goto(pathToFileURL(path.join(dir,'index.html')).href);
 if(name==='test.pptx')await p.addScriptTag({path:path.join(packages,'jszip/dist/jszip.min.js')});
 const settle=async()=>{
  for(let i=0;i<5;i++){
   await p.waitForFunction(()=>document.querySelector('dialog[open]')||
    (document.querySelector('#import-actions').hidden&&!document.querySelector('#draw').disabled));
   const dialog=p.locator('dialog[open]').first();
   if(!await dialog.count())return;
   const key=await dialog.getAttribute('id');
   messages.push([key,await dialog.locator('h2,p').allTextContents(),await dialog.locator('button').allTextContents()]);
   if(key==='word-count-dialog'){
    if(id==='doc-esc')await p.keyboard.press('Escape');
    else await dialog.locator(id==='doc-close'?'.confirm-heading button':'.confirm-actions button').click();
   }else{
    assert.equal(key,'operation-confirm');
    await dialog.locator(id==='thread-no'?'[value=no]':'[value=yes]').click();
   }
  }
  throw Error('Unexpected repeated prompt');
 };
 if(id.startsWith('drop-')){
  await p.evaluate(id=>{
   const dataTransfer=new DataTransfer();
   if(id==='drop-file')dataTransfer.items.add(new File(['1\n2'],'file.txt',{type:'text/plain'}));
   else dataTransfer.setData('text/uri-list','https://example.invalid/bad\nhttps://example.invalid/ok');
   document.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
  },id);
 }else if(id.startsWith('url-')){
  await p.click('[data-import-source=url-source]');
  await p.fill('#image-url','https://example.invalid/test');
  await p.press('#image-url','Enter');
 }else if(name){
  await upload(p,/\.(pptx?|png)$/.test(name)?'media-file':'file',name,bytes);
 }else await upload(p,'media-file','test.png',png,'image/png');
 if(id.startsWith('cloud-')){
  await p.waitForFunction(()=>!!window.finishLocal);
  await p.click('#cloud-ocr');
  await p.evaluate(()=>window.finishLocal());
 }
 await settle();
 if(id==='doc-select'){
  await p.selectOption('#pattern-select','1');await settle();
 }
 if(id.startsWith('thread-')){
  if(id!=='thread-block')await p.fill('#threading',id==='thread-fixed'?'2.1':'');
  await p.click('#draw');await settle();
 }
 await done(p);
 await p.waitForTimeout(160);
 const state=await p.evaluate(()=>{
  const $=id=>document.getElementById(id);
  const fields=['import-status','error','formal-sync','summary','drawing-error','excel-import-status'];
  return {
   source:$('source').value,threading:$('threading').value,
   options:Array.from($('pattern-select').options,o=>[o.textContent,o.value,o.selected]),
   choice:$('document-choice').style.display,actionsHidden:$('import-actions').hidden,
   tab:document.querySelector('[data-import-source][aria-pressed=true]').dataset.importSource,
   statuses:fields.map(id=>[$(id).textContent,$(id).className,$(id).style.display])
  };
 });
 const [download]=await Promise.all([p.waitForEvent('download'),p.click('#save-project')]);
 const project=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
 assert.deepEqual(errors,[]);
 assert.ok(state.statuses[0][0],id+' missing import status');
 if(id.startsWith('cloud-')||['doc-close','doc-esc','doc-both','thread-yes','thread-no'].includes(id))assert.ok(messages.length,id);
 if(id==='doc-select')assert.ok(messages.length>=2);
 if(id==='thread-block')assert.match(state.statuses[1][0],/穿紗無法完整辨識/);
 if(id==='pptx-warning')assert.match(state.statuses[0][0],/test OCR/);
 if(id==='url-success'||id==='drop-url')assert.equal(state.source,'3\n4');
 await p.close();
 return {state,messages,inputs:project.inputs,formal:project.formal};
}
async function syntheticCases(){
 return [
  ['txt','test.txt','1\n2'],['txt-empty','test.txt',''],['txt-invalid','test.txt','abc'],
  ['csv','test.csv','1,2\n2,3'],['doc-fallback','test.doc','紋版：\n1\n2\n共2緯一循環'],
  ...['doc-both','doc-close','doc-esc'].map(id=>[id,'test.doc',mismatch]),
  ['doc-select','test.doc',mismatch+mismatch.replace('甲','乙').replace('1.2','2.1')],
  ...['thread-block','thread-yes','thread-no','thread-fixed'].map(id=>[id,'test.doc',invalid]),
  ['ppt','test.ppt',Buffer.from('紋版：\n1.2\n共1緯一循環','utf16le')],
  ['pptx-text','test.pptx',await presentation(false)],
  ['pptx-mixed','test.pptx',await presentation(true)],['pptx-warning','test.pptx',await presentation(true)],
  ...['image','image-empty','image-warning','url-success','url-http','url-cors','url-corrupt','drop-file','drop-url',
   'cloud-success','cloud-decline','cloud-http','cloud-empty'].map(id=>[id]),
  ['unsupported','test.xyz','test']
 ];
}

function checkFeedback(id,after){
 // Only FIX-2 OCR feedback changes. Keep every input, saved field and choice exact.
 if(['image','image-warning','url-success','drop-url','pptx-mixed','cloud-decline','image-empty'].includes(id)){
  const status=after.state.statuses[0];
  if(id==='pptx-mixed')assert.match(status[0],/已辨識 2 個紋版/);
  else assert.match(status[0],/缺少字詞座標/);
  if(id==='image-empty')assert.match(status[0],/辨識失敗.*未找到/);
  else if(id!=='pptx-mixed')assert.match(status[0],/已辨識 2 緯.*第 1 頁 2/);
  if(id==='image-warning'){
   assert.match(status[0],/已略過 1 行非紋版內容/);
   assert.match(status[0],/單欄第 1 行『123』未收入/);
  }
  assert.equal(status[1],id==='pptx-mixed'?'status ok':'status');
  return status;
 }
}

module.exports={launch,syntheticCases,exercise,checkFeedback};

async function main(){
 const cases=await syntheticCases();
 const browser=await launch();
 try{
  for(const entry of cases){
   const id=entry[0];
   try{checkFeedback(id,await exercise(browser,root,entry))}
   catch(e){console.error('Case:',id);throw e}
  }
  console.log(cases.length+' synthetic imports passed');
 }finally{await browser.close()}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});
