'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
const root=path.resolve(__dirname,'..'),output=process.env.SAVE_OUTPUT;
const url=dir=>pathToFileURL(path.join(dir,'index.html')).href;

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const p=await browser.newPage({offline:true,acceptDownloads:true});
  p.setDefaultTimeout(6000);
  const errors=[],dialogs=[];
  let accept=true;
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',async d=>{dialogs.push(d.message());await (accept?d.accept():d.dismiss());});
  const click=id=>p.click('#'+id),status=()=>p.textContent('#project-save-status');
  const dirty=()=>p.isVisible('#project-dirty'),label=()=>p.textContent('#current-file');
  const reminder=()=>p.evaluate(()=>!dispatchEvent(new Event('beforeunload',{cancelable:true})));
  const save=async(as=false)=>p.evaluate(as=>document.querySelector(as?'#save-project-as':'#save-project').onclick(),as);
  const open=()=>p.evaluate(()=>document.querySelector('#open-project').onclick());
  const download=async page=>{
   const [d]=await Promise.all([page.waitForEvent('download'),page.click('#save-project')]);
   return fs.readFileSync(await d.path());
  };
  const edit=async page=>{
   await page.fill('#project-name','離線測試');
   await page.fill('#source','1010\n0101');
  };
  await p.goto(url(root));
  assert.equal(await reminder(),false);
  await p.fill('#project-name','暫存');
  assert.equal(await reminder(),true);
  await p.press('#project-name','Escape');
  assert.equal(await reminder(),false);
  // File handles commit their staged bytes only on close.
  await p.evaluate(async()=>{
   if(!isSecureContext||typeof showOpenFilePicker!=='function'||typeof showSaveFilePicker!=='function')throw Error('file API unavailable');
   class Handle{
    constructor(name){this.name=name;this.bytes=new Uint8Array();}
    async isSameEntry(other){return other===this;}
    async getFile(){return new File([this.bytes],this.name);}
    async createWritable(){
     let staged;
     return {write:async data=>{staged=data;},close:async()=>{this.bytes=staged;},abort:async()=>{}};
    }
   }
   window.a=new Handle('A.json');
   window.b=new Handle('B.json');
   window.target=a;
   window.picks=[];
   window.showSaveFilePicker=async options=>{
    window.suggestion=options.suggestedName;
    picks.push(options.suggestedName);
    if(window.cancelPicker)throw new DOMException('cancel','AbortError');
    return target;
   };
   window.showOpenFilePicker=async()=>[target];
  });
  await click('new-project');
  assert.ok(await dirty());
  await edit(p);
  await p.keyboard.press('Control+s');
  await p.waitForFunction(()=>document.querySelector('#current-file').textContent.endsWith('A.json'));
  assert.equal(await p.evaluate(()=>suggestion),'離線測試.json');
  assert.equal(await reminder(),false);
  const bytes=async key=>Buffer.from(await p.evaluate(async key=>Array.from(new Uint8Array(await (await window[key].getFile()).arrayBuffer())),key));
  const first=await bytes('a');
  assert.equal(JSON.parse(first).schemaVersion,1);
  if(process.env.WEAVE_UI_BASELINE_DIR){
   const old=await browser.newPage({offline:true});
   await old.goto(url(process.env.WEAVE_UI_BASELINE_DIR));
   await old.evaluate(()=>window.showSaveFilePicker=undefined);
   await edit(old);
   assert.deepEqual(first,await download(old));
   await old.close();
  }
  await p.fill('#project-name','修改名稱');
  const leaving=p.waitForEvent('dialog');
  accept=false;
  const reload=p.reload().catch(error=>error);
  assert.equal((await leaving).type(),'beforeunload');
  await reload;
  accept=true;
  assert.match(await label(),/A.json/);
  const picks=()=>p.evaluate(()=>window.picks);
  // A.json is bound to the project named 離線測試. Cancelling must keep that association.
  await p.evaluate(()=>window.cancelPicker=true);
  await click('save-project');
  assert.deepEqual(await picks(),['離線測試.json','修改名稱.json']);
  assert.match(await status(),/取消/);
  assert.ok(await dirty()&&await reminder());
  assert.match(await label(),/A.json/);
  assert.deepEqual(await bytes('a'),first);
  await p.fill('#project-name','離線測試');
  await p.fill('#source','改回名稱');
  await save();
  assert.equal((await picks()).length,2);
  const original=await bytes('a');
  assert.equal(JSON.parse(original).inputs.source,'改回名稱');
  assert.equal(await dirty(),false);

  await p.fill('#project-name','修改名稱');
  await p.evaluate(()=>{window.cancelPicker=false;window.target=b;});
  await p.keyboard.press('Control+s');
  await p.waitForFunction(()=>document.querySelector('#current-file').textContent.endsWith('B.json'));
  assert.equal((await picks()).length,3);
  assert.equal(await p.evaluate(()=>suggestion),'修改名稱.json');
  assert.deepEqual(await bytes('a'),original);
  assert.equal(JSON.parse(await bytes('b')).project.name,'修改名稱');
  assert.equal(await dirty(),false);
  await p.fill('#source','新內容');
  await save();
  assert.equal((await picks()).length,3);
  assert.equal(JSON.parse(await bytes('b')).inputs.source,'新內容');
  await p.evaluate(()=>window.cancelPicker=true);
  await save(true);
  assert.match(await status(),/取消/);
  assert.ok(!await dirty());
  assert.match(await label(),/B.json/);
  await p.evaluate(()=>window.cancelPicker=false);
  await save(true);
  assert.equal((await picks()).length,5);
  assert.equal(await p.evaluate(()=>suggestion),'修改名稱.json');
  assert.match(await label(),/B.json/);
  assert.equal(await dirty(),false);
  await p.fill('#source','未存內容');
  await p.evaluate(()=>{window.target={getFile:async()=>new File(['bad'],'broken.json')};});
  await open();
  assert.match(await status(),/無法開啟/);
  assert.match(await label(),/B.json/);
  assert.equal(await p.inputValue('#source'),'未存內容');
  await p.evaluate(()=>window.target=b);
  for(const failure of ['NotAllowedError','NoModificationAllowedError','write','close']){
   await p.evaluate(failure=>{
    b.createWritable=async()=>{
     if(failure.endsWith('Error'))throw new DOMException('denied',failure);
     return {async write(){if(failure==='write')throw Error('寫入失敗');},async close(){throw Error('關閉失敗');},async abort(){}};
    };
   },failure);
   await save();
   assert.match(await status(),/權限|占用|寫入失敗|關閉失敗/);
   assert.ok(await dirty()&&await reminder());
   assert.match(await label(),/B.json/);
  }
  await p.evaluate(async()=>{
   delete b.createWritable;
   const stream=await b.createWritable();
   const bytes=new Uint8Array(await (await b.getFile()).arrayBuffer());
   bytes[0]=32;
   await stream.write(bytes);await stream.close();
  });
  accept=false;
  await save();
  assert.match(dialogs.at(-1),/原檔/);
  assert.equal((await bytes('b'))[0],32);
  assert.ok(await dirty());
  accept=true;
  await save();
  assert.equal(await reminder(),false);
  await p.evaluate(()=>{
   const create=b.createWritable.bind(b);
   b.createWritable=async()=>{await new Promise(resolve=>window.release=resolve);return create();};
   window.pending=document.querySelector('#save-project').onclick();
  });
  await p.waitForFunction(()=>window.release);
  assert.ok(await reminder());
  await p.fill('#source','儲存途中修改');
  await p.keyboard.press('Control+s');
  await p.evaluate(async()=>{release();await pending;delete b.createWritable;});
  assert.ok(await dirty());
  assert.equal(JSON.parse(await bytes('b')).inputs.source,'未存內容');
  accept=false;
  await p.evaluate(()=>window.target=a);
  await open();
  assert.match(await label(),/B.json/);
  accept=true;
  await click('new-project');
  assert.match(await label(),/未指定/);
  await open();
  assert.match(await label(),/A.json/);
  assert.equal(await dirty(),false);
  const count=(await picks()).length;
  await p.fill('#source','開啟後直接覆蓋');
  await save();
  assert.equal((await picks()).length,count);
  assert.equal(JSON.parse(await bytes('a')).inputs.source,'開啟後直接覆蓋');
  const reopened=await bytes('a');
  // A different handle object may point to the same disk entry.
  await p.evaluate(()=>{window.target=Object.create(a);target.isSameEntry=async other=>other===a;});
  await p.fill('#project-name','修改名稱');
  accept=false;
  await save();
  assert.match(dialogs.at(-1),/將會覆蓋此檔案，是否確認/);
  assert.deepEqual(await bytes('a'),reopened);
  assert.ok(await dirty()&&await reminder());
  assert.match(await label(),/A.json/);
  accept=true;
  await p.evaluate(()=>window.target=a);
  await save();
  assert.equal((await picks()).length,count+2);
  assert.match(dialogs.at(-1),/將會覆蓋此檔案，是否確認/);
  await save();
  assert.equal((await picks()).length,count+2);
  const api=await bytes('a');
  assert.equal(await reminder(),false);
  assert.equal(JSON.parse(api).project.name,'修改名稱');
  if(output)fs.mkdirSync(output,{recursive:true});
  for(const [width,height] of [[1366,599],[1366,640],[800,640]]){
   await p.setViewportSize({width,height});
   assert.ok(await p.evaluate(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect();
    const left=rect('.workspace-tabs'),right=rect('.project-actions');
    return right.right<=innerWidth&&[...document.querySelectorAll('.project-actions button')].every(el=>el.offsetWidth>0)
     &&(left.right<=right.left||left.bottom<=right.top||right.bottom<=left.top);
   }),String(width));
   if(output)await p.screenshot({path:path.join(output,width+'x'+height+'.png')});
  }
  await p.reload();
  assert.match(await label(),/未指定/);
  await p.evaluate(()=>{window.showSaveFilePicker=undefined;});
  await edit(p);
  assert.deepEqual(await download(p),first);
  assert.equal(await status(),'已觸發下載，請確認檔案已保存');
  assert.ok(await dirty()&&await reminder());
  const [chooser]=await Promise.all([p.waitForEvent('filechooser'),click('open-project')]);
  await chooser.setFiles({name:'A.json',mimeType:'application/json',buffer:api});
  await p.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('已開啟'));
  assert.equal(await dirty(),false);
  assert.deepEqual(await download(p),api);
  assert.deepEqual(errors,[]);
  console.log('SAVE-1 PASS',browser.version(),'offline file://, handle and picker doubles, byte equality, fallback, failures, reminders, layout');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
