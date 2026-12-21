'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
const root=path.resolve(__dirname,'..'),output=process.env.FIX2_SHOTS;
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const page=await browser.newPage({offline:true}),errors=[],sizes=[];
  page.setDefaultTimeout(20000);
  page.on('pageerror',err=>errors.push(err.message));
  const open=(dir=root)=>page.goto(pathToFileURL(path.join(dir,'index.html')).href);
  const button=id=>page.locator('#'+id+' + .notice-confirm');
  const showError=id=>page.locator('#'+id).evaluate(el=>{el.textContent='輸入資料有誤，請確認後重試。';el.style.display='block'});
  const doc='甲\n穿紗：1.2\n共2條一循環\n紋版：\n1\n2\n共2緯一循環\n';
  const upload=async()=>{
   await page.setInputFiles('#file',{name:'test.doc',mimeType:'application/msword',buffer:Buffer.from(doc+doc.replace('甲','乙'))});
   await page.waitForFunction(()=>document.querySelector('#import-actions').hidden&&!document.querySelector('#draw').disabled);
  };
  if(output)fs.mkdirSync(output,{recursive:true});
  for(const [width,height] of [[1366,599],[1366,640],[800,640]]){
   await page.setViewportSize({width,height});
   const heights=async()=>page.evaluate(()=>['error','import-status'].map(id=>document.getElementById(id).offsetHeight));
   const baseline=process.env.WEAVE_UI_BASELINE_DIR;
   let before;
   if(baseline){await open(baseline);await upload();await showError('error');before=await heights()}
   await open();await upload();await showError('error');
   const after=await heights();
   if(before)assert.deepEqual(after,before);
   assert.ok(after.every(h=>h>0));
   sizes.push({width,height,before,after});
   assert.equal(await page.locator('.notice-confirm:visible').count(),2);
   assert.equal(await page.locator('.notice-confirm[data-lock-during-busy]').count(),0);
   assert.ok(await page.evaluate(()=>{
    const notices=document.querySelector('.notices').getBoundingClientRect();
    const controls=[...document.querySelectorAll('#result-content button')].filter(b=>b.offsetWidth);
    return controls.every(b=>{
     const r=b.getBoundingClientRect();
     const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
     if(b.role==='separator')return !hit?.closest('.notice-confirm');
     return (r.bottom<=notices.top||r.top>=notices.bottom)&&b.contains(hit);
    })&&[...document.querySelectorAll('.notice-confirm')].filter(b=>b.offsetWidth).every(b=>b.getBoundingClientRect().right<=innerWidth);
   }));
   if(output)await page.screenshot({path:path.join(output,width+'x'+height+'.png')});
   await button('error').click();
   assert.equal(await page.isVisible('#error'),false);
   await showError('error');await button('error').click();
   const source=await page.inputValue('#source');
   await button('import-status').click();
   assert.equal(await page.isVisible('#import-status'),false);
   assert.equal(await page.inputValue('#source'),source);
   assert.equal(await page.locator('#pattern-select option').count(),2);
   await page.selectOption('#pattern-select','1');await button('import-status').click();
   await upload();await button('import-status').click();
  }
  // Hold a real build at the model boundary to exercise the busy lock.
  await page.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=api=>api?.buildModel&&api.flipModel?freeze({...api,async buildModel(...args){
    await new Promise(resolve=>window.releaseBuild=resolve);
    return api.buildModel(...args);
   }}):freeze(api);
  });
  await open();
  await page.fill('#source','1\n2');
  await page.evaluate(()=>Weave.notices.update(document.querySelector('#import-status'),'已取消。'));
  await page.click('#draw');
  await page.waitForFunction(()=>window.releaseBuild!==undefined);
  await button('import-status').click();
  assert.ok(await page.isDisabled('#draw'));
  await page.evaluate(()=>window.releaseBuild());
  await page.waitForFunction(()=>!document.querySelector('#draw').disabled);
  await page.evaluate(()=>{window.JSZip={};File.prototype.arrayBuffer=()=>new Promise(()=>{})});
  const pending={name:'test.doc',mimeType:'application/msword',buffer:Buffer.from(doc)};
  await page.setInputFiles('#file',pending);
  await page.waitForSelector('#cancel-import');
  assert.equal(await button('import-status').isVisible(),false);
  await page.click('#cancel-import');await button('import-status').click();
  await page.click('[data-tab=drawing-panel]');
  await page.setInputFiles('#excel-file',{...pending,name:'test.xlsx'});
  await page.waitForSelector('#excel-import-cancel');
  assert.equal(await button('excel-import-status').isVisible(),false);
  await page.click('#excel-import-cancel');
  await showError('drawing-error');
  assert.ok(await page.evaluate(()=>document.querySelector('.drawing-tool-layout').getBoundingClientRect().bottom<=document.querySelector('.notices').getBoundingClientRect().top));
  if(output)await page.screenshot({path:path.join(output,'drawing-800x640.png')});
  await button('drawing-error').click();
  await button('excel-import-status').click();
  assert.equal(await page.isVisible('#excel-import-status'),false);
  // Use the actual workbook reader with a controlled decompression boundary.
  await page.evaluate(()=>{
   File.prototype.arrayBuffer=async()=>new ArrayBuffer(0);
   const xml={
    'xl/workbook.xml':'<workbook><sheets><sheet id="1" name="A"/><sheet id="2" name="B"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="1" Type="/worksheet" Target="a.xml"/><Relationship Id="2" Type="/worksheet" Target="b.xml"/></Relationships>'
   };
   window.JSZip.loadAsync=async()=>({files:{},file:name=>({async:()=>xml[name]||new Promise(resolve=>window.releaseSheet=resolve)})});
  });
  await page.setInputFiles('#excel-file',{...pending,name:'test.xlsx'});
  await page.waitForSelector('#excel-sheet-read');
  assert.equal(await button('excel-import-status').isVisible(),false);
  await page.click('#excel-sheet-read');
  await page.waitForFunction(()=>window.releaseSheet!==undefined);
  assert.equal(await button('excel-import-status').isVisible(),false);
  await page.click('#excel-import-cancel');
  await button('excel-import-status').click();
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({edge:browser.version(),sizes}));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
