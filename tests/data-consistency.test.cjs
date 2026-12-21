'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));

async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1100},offline:true,acceptDownloads:true});
  const errors=[],checks=[];
  let downloads=0;
  page.on('dialog',dialog=>dialog.accept());
  page.on('pageerror',error=>errors.push(error.message));
  page.on('download',()=>downloads++);
  await page.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=value=>{
    if(value?.buildModel&&value?.flipModel){
     return freeze({...value,prepareInput(...args){
      if(window.rejectParse)throw Error('injected parse failure');
      return value.prepareInput(...args);
     },async buildModel(input,options){
      if(window.holdBuild){
       options.onProgress(20);
       await new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('cancelled','AbortError')),{once:true}));
      }
      return value.buildModel(input,options);
     }});
    }
    if(value?.updateMain&&value?.prepareRestore){
     return freeze({...value,updateMain(...args){
      value.updateMain(...args);
      if(window.rejectChart)throw Error('injected chart failure');
     }});
    }
    return freeze(value);
   };
   const read=File.prototype.arrayBuffer;
   File.prototype.arrayBuffer=function(){
    if(this.name==='held.txt')return new Promise(resolve=>{window.releaseFile=()=>resolve(new TextEncoder().encode('9').buffer);});
    return read.call(this);
   };
   window.yarnEvents=0;
   document.addEventListener('weave:yarn-applied',()=>window.yarnEvents++);
  });
  await require('./project-file-fixture.cjs')(page);
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype,original=proto.setData;
   proto.setData=function(...args){this.canvas.observedView=this;return original.apply(this,args);};
  });
  const loc=s=>page.locator(s);
  const upload=(s,name,text)=>loc(s).setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
  const input=()=>loc('#source').inputValue();
  const thread=()=>loc('#threading').inputValue();
  const summary=()=>loc('#summary').textContent();
  const idle=()=>page.waitForFunction(()=>!document.querySelector('#draw').disabled&&!document.querySelector('#build-progress').classList.contains('show'));
  const importDone=()=>page.waitForFunction(()=>document.querySelector('#import-actions').hidden);
  const save=async()=>{
   const [download]=await Promise.all([page.waitForEvent('download'),loc('#save-project').click()]);
   return JSON.parse(await fs.readFile(await download.path(),'utf8'));
  };
  const open=async data=>{
   await upload('#project-file','roundtrip.json',JSON.stringify(data));
   await page.waitForFunction(()=>/已開啟專案。|無法開啟專案。/.test(document.querySelector('#project-save-status').textContent));
   assert.equal(await loc('#project-save-status').textContent(),'已開啟專案。');
  };
  const charts=()=>page.evaluate(()=>['chart','shaft-chart','simulation-front','simulation-back'].map(id=>{
   const view=document.getElementById(id).observedView;
   return {data:view.data.map(row=>Array.from(row)),thread:view.thread,color:Boolean(view.yarnColors),rotated:view.rotated};
  }));
  const structured='甲款 TITLE\n穿紗：3.1.3.2\n紋版：\n1\n3\n共2緯一循環\n乙款 TITLE\n穿紗：2.1\n紋版：\n2\n1\n共2緯一循環';
  await upload('#file','with-threading.doc',structured);
  await importDone();
  assert.equal(await thread(),'3.1.3.2');
  assert.match(await summary(),/甲款 TITLE/);
  assert.equal(await loc('#pattern-select option').count(),2);
  const previous={source:await input(),thread:await thread(),summary:await summary(),charts:await charts()};
  const sameImport=async()=>assert.deepEqual({source:await input(),thread:await thread(),summary:await summary(),charts:await charts()},previous);
  await upload('#file','bad.txt','沒有紋版');
  await importDone();
  await sameImport();
  assert.equal(await loc('#pattern-select option').count(),2);
  await upload('#file','held.txt','9');
  await page.waitForFunction(()=>window.releaseFile);
  await loc('#cancel-import').click();
  await page.evaluate(()=>window.releaseFile());
  await sameImport();
  await upload('#file','plain.txt','1\n2');
  await importDone();
  assert.equal(await input(),'1\n2');
  assert.equal(await thread(),'');
  assert.doesNotMatch(await summary(),/甲款 TITLE/);
  assert.match(await summary(),/2 經/);
  assert.equal(await loc('#pattern-select option').count(),0);
  checks.push('結構化 DOC／純 TXT 後備／失敗與取消完整保留');

  const fixture=await save();
  fixture.drawing={...fixture.drawing,width:4,height:4,rows:['1010','0100','0000','0000'],
   sizeInput:{warp:'4',weft:'4'},marks:[{row:0,column:0,color:'#ffff00'}]};
  const arrangement={schemaVersion:1,cells:[{id:'warp-fixture',yarnCode:'T',count:4,groupId:null}],groups:[],cycleLength:4};
  fixture.yarn.warp={applied:arrangement,draft:arrangement,dirty:false,
   catalog:[{code:'T',sourceCode:'T',color:'#112233'},{code:'X',sourceCode:'X',color:'#445566'}],
   overrides:[{index:1,code:'X'}]};
  await open(fixture);
  await page.locator('#chart-simulation-tab').click();
  await loc('[data-simulation="front"][data-simulation-mode="color"]').click();
  await loc('[data-rotate="front"]').click();
  await loc('[data-tab="drawing-panel"]').click();
  await loc('#fill-all').click();
  await loc('#clear-all').click();
  await loc('#undo').click();
  assert.equal(await loc('#undo').isEnabled(),true);
  assert.equal(await loc('#redo').isEnabled(),true);
  const before=await save(),beforeViews=await charts();
  const startGeneration=async()=>{
   await loc('#generate-text').click();
   await loc('[data-update-mode="canvas"]').click();
   await loc('#yarn-update-dialog').waitFor({state:'hidden'});
  };
  const unchanged=async()=>{
   assert.ok(await loc('#drawing-panel').isVisible());
   assert.deepEqual(await charts(),beforeViews);
   assert.deepEqual(await save(),before);
   assert.equal(await loc('#undo').isEnabled(),true);
   assert.equal(await loc('#redo').isEnabled(),true);
   assert.equal(await page.evaluate(()=>window.yarnEvents),0);
  };
  await page.evaluate(()=>window.holdBuild=true);
  await startGeneration();
  await loc('#cancel-build').click();
  await idle();
  await unchanged();
  await page.evaluate(()=>{window.holdBuild=false;window.rejectParse=true;});
  await startGeneration();
  await idle();
  assert.match(await loc('#drawing-error').innerText(),/injected parse failure/);
  await unchanged();
  await page.evaluate(()=>{window.rejectParse=false;window.rejectChart=true;});
  await startGeneration();
  await idle();
  assert.match(await loc('#drawing-error').innerText(),/injected chart failure/);
  await unchanged();
  await page.evaluate(()=>window.rejectChart=false);
  await startGeneration();
  await loc('#result-content').waitFor({state:'visible'});
  await idle();
  const successful=await save();
  assert.deepEqual(successful.formal.input,successful.inputs);
  assert.equal(successful.formal.width,4);
  assert.equal(successful.yarn.warp.overrides.length,0);
  assert.deepEqual(successful.drawing,before.drawing);
  assert.equal(await page.evaluate(()=>window.yarnEvents),1);
  await loc('[data-tab="drawing-panel"]').click();
  assert.ok(await loc('#undo').isEnabled());
  assert.ok(await loc('#redo').isEnabled());
  await loc('#undo').click();
  assert.deepEqual((await save()).drawing.rows,fixture.drawing.rows);
  await loc('#redo').click();
  assert.deepEqual((await save()).drawing.rows,before.drawing.rows);
  checks.push('繪製成功／取消／解析與提交例外，核對正式圖、文字、紗線、草稿、標記與歷史');

  await open(successful);
  assert.deepEqual(await save(),successful);
  await loc('[data-tab="text-panel"]').click();
  await loc('#source').fill(Array(2100).fill('1').join('\n'));
  await loc('#threading').fill(Array(2100).fill('1').join('.'));
  await loc('#draw').click();
  await idle();
  assert.match(await summary(),/2100 經 × 2100 緯/);
  await page.waitForFunction(()=>!document.querySelector('#project-dirty').hidden);
  const priorDownloads=downloads;
  await loc('#save-project').click();
  assert.match(await loc('#project-save-status').innerText(),/正式紋版超過可讀取/);
  assert.ok(await loc('#project-dirty').isVisible());
  assert.equal(downloads,priorDownloads);

  await page.evaluate(data=>{
   const serialize=(current,drawing=data.drawing,yarn=data.yarn,inputs=data.inputs)=>Weave.project.serialize({
    name:data.project.name,inputs,current,formalInput:data.inputs,drawing,yarn
   });
   const reject=(run,pattern)=>{
    try{run();}catch(error){if(pattern.test(error.message))return;throw error;}
    throw Error('Expected rejection: '+pattern);
   };
   reject(()=>serialize(null,{...data.drawing,width:4000001,height:1}),/繪製草稿超過/);
   const cells=Array.from({length:20001},(_,i)=>({id:'limit-'+i,yarnCode:'T',count:1,groupId:null}));
   reject(()=>serialize(null,data.drawing,{...data.yarn,warp:{...data.yarn.warp,draft:{schemaVersion:1,cells,groups:[]}}}),/排列超過/);
   reject(()=>serialize(null,data.drawing,data.yarn,{...data.inputs,source:'紋'.repeat(23000000)}),/64 MiB/);
  },successful);
  checks.push('schemaVersion 1 往返，正式矩陣／草稿／排列／UTF-8 位元組限制，超限保留尚未儲存');
  assert.deepEqual(errors,[]);
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification','data-consistency.json'),JSON.stringify({checks,errors},null,2)+'\n');
  console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
