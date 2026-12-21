'use strict';
const path=require('path'),assert=require('node:assert/strict'),{pathToFileURL}=require('url');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright')),JSZip=require(path.join(packages,'jszip'));
const {word}=require('./ocr-fixture.cjs');
async function main(){
 const zip=new JSZip();
 zip.file('ppt/presentation.xml','<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="1" r:id="B"/><p:sldId id="2" r:id="A"/></p:sldIdLst></p:presentation>');
 zip.file('ppt/_rels/presentation.xml.rels','<Relationships><Relationship Id="A" Target="slides/slide1.xml"/><Relationship Id="B" Target="slides/slide2.xml"/></Relationships>');
 for(const num of [1,2]){
  zip.file('ppt/slides/slide'+num+'.xml','<sld/>');
  zip.file('ppt/slides/_rels/slide'+num+'.xml.rels','<Relationships><Relationship Target="../media/'+num+'.png"/></Relationships>');
  zip.file('ppt/media/'+num+'.png',String(num));
 }
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const p=await browser.newPage();p.setDefaultTimeout(5000);
  await p.route(/^https?:/,r=>r.abort());
  await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  await p.addScriptTag({path:path.join(packages,'jszip/dist/jszip.min.js')});
  await p.evaluate(data=>window.Tesseract={createWorker:async()=>({
   async setParameters(){},async terminate(){},async recognize(blob){return {data:data[await blob.text()]}}
  })},Object.fromEntries([1,2].map(i=>[i,{width:500,height:500,words:[word(i+'.7',30,60),word('×2',140,60),word('8.9',300,60),word('3.5',30,100),word('5.6',300,100)]}])));
  await p.setInputFiles('#media-file',{name:'demo.pptx',mimeType:'application/octet-stream',buffer:await zip.generateAsync({type:'nodebuffer'})});
  await p.waitForFunction(()=>document.querySelector('#import-actions').hidden);
  assert.equal(await p.inputValue('#source'),'2.7\n2.7\n3.5\n8.9\n5.6');
  await p.selectOption('#pattern-select','1');
  assert.equal(await p.inputValue('#source'),'1.7\n1.7\n3.5\n8.9\n5.6');
  assert.match(await p.innerText('#import-status'),/已辨識 5 緯（展開前 4 緯）/);
  assert.equal(await p.locator('#import-status button').count(),0);
  // In a mixed slide, keep the selected native text and image notices separate.
  zip.file('ppt/slides/slide2.xml','<sld><p><t>紋版：</t></p><p><t>1.2</t></p><p><t>共1緯一循環</t></p></sld>');
  await p.setInputFiles('#media-file',{name:'mixed.pptx',mimeType:'application/octet-stream',buffer:await zip.generateAsync({type:'nodebuffer'})});
  await p.waitForFunction(()=>document.querySelector('#import-actions').hidden);
  assert.equal(await p.locator('#pattern-select option').count(),3);
  assert.match(await p.innerText('#import-status'),/已辨識 3 個紋版/);
  await p.selectOption('#pattern-select','1');
  assert.equal(await p.inputValue('#source'),'2.7\n2.7\n3.5\n8.9\n5.6');
  assert.match(await p.innerText('#import-status'),/已辨識 5 緯（展開前 4 緯）/);
  assert.equal(await p.locator('#import-status button').count(),0);
  console.log('PPTX manifest order and separate choices OK');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
