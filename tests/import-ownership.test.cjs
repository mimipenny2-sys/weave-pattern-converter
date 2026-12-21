'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const root=path.resolve(__dirname,'..');
const launch=()=>chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const upload=(p,id,name,bytes,mimeType='application/octet-stream')=>p.setInputFiles('#'+id,{name,mimeType,buffer:Buffer.from(bytes)});
const done=p=>p.waitForFunction(()=>document.querySelector('#import-actions').hidden&&!document.querySelector('#draw').disabled);

async function main(){
 const browser=await launch(),passed=[],errors=[];
 const directory=process.env.WEAVE_OWNERSHIP_ROOT||root;
 try{
  for(const action of ['create','cancel','source','threading','selection','new','open','success','failure','cleanup','excel','word']){
   const p=await browser.newPage({offline:true});
   p.setDefaultTimeout(10000);
   p.on('pageerror',e=>errors.push(e.message));
   p.on('dialog',d=>d.accept());
   await p.addInitScript(action=>{
    const deferred=()=>{const d={};d.promise=new Promise((resolve,reject)=>Object.assign(d,{resolve,reject}));return d};
    window.gate=deferred();window.stops=[];window.ready=false;
    window.Tesseract={createWorker:async(_lang,_mode,options)=>{
     const i=stops.push(0)-1;
     if(!i){
      window.progress=options.logger;
      if(action==='create'){window.ready=true;await gate.promise}
     }
     return {
      async setParameters(){},
      async recognize(){
       if(!i&&!['create','cleanup'].includes(action)){window.ready=true;await gate.promise}
       return {data:{text:i?'3\n4':'8\n9'}};
      },
      async terminate(){
       stops[i]++;
       if(!i&&action==='cleanup'){window.ready=true;await gate.promise}
      }
     };
    }};
   },action);
   await require('./project-file-fixture.cjs')(p);
   await p.goto(pathToFileURL(path.join(directory,'index.html')).href);
   const snapshot=()=>p.evaluate(()=>{
    const $=id=>document.getElementById(id);
    return ['source','threading','pattern-select'].map(id=>$(id).value).concat(
     ['import-status','summary','error','excel-import-status','pattern-select'].map(id=>$(id).textContent),
     $('import-actions').hidden,$('word-count-dialog').open);
   });
   const image=name=>upload(p,'media-file',name,'test','image/png');
   await p.fill('#source','1\n2');
   if(action==='word'){
    await upload(p,'file','test.doc','穿紗：1.2\n紋版：\n1\n2\n共4緯一循環');
    await p.waitForSelector('#word-count-dialog[open]');
    await p.evaluate(()=>document.querySelector('#cancel-import').click());
    await p.waitForSelector('#word-count-dialog:not([open])',{state:'attached'});
    await done(p);
    assert.equal(await p.inputValue('#source'),'1\n2');
    assert.equal(await p.textContent('#import-status'),'辨識已取消。');
   }else{
    if(action==='selection'){
     await upload(p,'file','two.txt','甲\n紋版：\n1\n共1緯一循環\n乙\n紋版：\n2\n共1緯一循環');
     await done(p);
    }
    if(action==='excel'){
     await p.evaluate(()=>{
      window.JSZip={loadAsync:()=>new Promise((_,reject)=>{window.failExcel=reject})};
     });
     await upload(p,'excel-file','hold.xlsx','test');
     await p.waitForFunction(()=>!!window.failExcel);
    }
    let project;
    if(action==='open'){
     const [file]=await Promise.all([p.waitForEvent('download'),p.click('#save-project')]);
     project=fs.readFileSync(await file.path());
     await p.fill('#source','2');
    }
    await image('old.png');await p.waitForFunction(()=>window.ready);
    if(action==='excel'){
     await p.evaluate(()=>window.failExcel(Error('late workbook')));
     assert.equal(await p.textContent('#excel-import-status'),'');
     await p.evaluate(()=>document.querySelector('#excel-paste').dispatchEvent(new ClipboardEvent('paste')));
    }else if(action==='source'||action==='threading')await p.fill('#'+action,'7');
    else if(action==='selection')await p.selectOption('#pattern-select','1');
    else if(action==='new')await p.click('#new-project');
    else if(action==='open'){
     await upload(p,'project-file','project.json',project,'application/json');
     await p.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('已開啟專案'));
    }else if(['failure','success','cleanup'].includes(action))await image('new.png');
    else await p.click('#cancel-import');
    await done(p);
    const state=await snapshot();
    if(action==='selection')assert.match(state[0],/^2/);
    if(action==='open')assert.equal(state[0],'1\n2');
    if(action==='new')assert.equal(state[0],'');
    if(action==='source'||action==='threading')assert.equal(state[Number(action==='threading')],'7');
    if(['failure','success','cleanup'].includes(action))assert.equal(state[0],'3\n4');
    await p.evaluate(action=>{
     progress({status:'recognizing text',progress:.95});
     if(action==='failure')gate.reject(Error('late OCR'));else gate.resolve();
    },action);
    await p.evaluate(()=>new Promise(r=>setTimeout(r,0)));
    assert.deepEqual(await snapshot(),state,action);
    assert.ok(await p.evaluate(()=>stops.every(n=>n===1)),action);
   }
   assert.deepEqual(errors,[]);
   passed.push(action);await p.close();
  }
  console.log('Ownership passed:',passed.length,passed.join(', '));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
