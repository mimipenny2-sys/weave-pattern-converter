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
  const page=await browser.newPage({acceptDownloads:true,offline:true,viewport:{width:1440,height:1100}});
  const checks=[],errors=[],dialogs=[];
  let accept=true,downloadCount=0;
  page.on('pageerror',error=>errors.push(error.message));
  page.on('download',()=>downloadCount++);
  page.on('dialog',async dialog=>{
   dialogs.push(dialog.message());
   if(accept)await dialog.accept();else await dialog.dismiss();
  });
  await page.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=function(value){
    if(value?.updateMain&&value?.prepareRestore){
     const prepare=value.prepareRestore;
     return freeze({...value,prepareRestore(...args){
      const step=prepare(...args);
      return {...step,apply(){step.apply();if(window.failNewProject)throw Error('模擬新建提交錯誤');}};
     }});
    }
    return freeze(value);
   };
   const original=HTMLAnchorElement.prototype.click;
   HTMLAnchorElement.prototype.click=function(){
    if(this.download&&window.failDownload)throw Error('模擬下載失敗');
    if(this.download&&window.editDuringDownload){
     const source=document.querySelector('#source');
     source.value='下載期間的新文字';
     source.dispatchEvent(new Event('input',{bubbles:true}));
    }
    return original.call(this);
   };
   const getContext=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=getContext.apply(this,args);
    if(this.id==='drawing-grid'&&ctx&&!ctx.projectObserved){
     ctx.projectObserved=true;
     const canvas=this,clear=ctx.clearRect,fillRect=ctx.fillRect,rect=ctx.rect,fill=ctx.fill;
     ctx.clearRect=function(...args){canvas.projectCells=[];canvas.projectYarns=[];return clear.apply(this,args);};
     ctx.fillRect=function(...args){
      if(['#ffffff','#1f2b3b'].includes(ctx.fillStyle))canvas.projectCells.push(args);
      return fillRect.apply(this,args);
     };
     ctx.rect=function(...args){canvas.projectRect=args;return rect.apply(this,args);};
     ctx.fill=function(...args){
      if(canvas.projectRect)canvas.projectYarns.push(canvas.projectRect.slice());
      return fill.apply(this,args);
     };
    }
    return ctx;
   };
  });
  const loc=s=>page.locator(s),name=loc('#project-name'),status=loc('#project-save-status');
  const dirty=expected=>page.waitForFunction(expected=>document.querySelector('#project-dirty').hidden!==expected,expected);
  const tab=type=>loc('[data-tab="'+type+'-panel"]').click();
  const newProject=()=>loc('#new-project').click();
  async function rename(value){
   await name.fill(value);await name.press('Enter');
  }
  async function save(filename){
   const [download]=await Promise.all([page.waitForEvent('download'),loc('#save-project-as').click()]);
   assert.equal(download.suggestedFilename(),filename);
   assert.match(await status.innerText(),/已儲存/);
   return JSON.parse(await fs.readFile(await download.path(),'utf8'));
  }
  async function open(data,expected='已開啟專案'){
   const buffer=Buffer.from(typeof data==='string'?data:JSON.stringify(data));
   await loc('#project-file').setInputFiles({name:'專案.json',mimeType:'application/json',buffer});
   await page.waitForFunction(expected=>document.querySelector('#project-save-status').textContent.includes(expected),expected);
  }
  async function canvasPoint(type,index=0){
   const canvas=loc('#drawing-grid');
   await canvas.scrollIntoViewIfNeeded();
   return canvas.evaluate((c,{type,index})=>{
    const list=type==='cell'?c.projectCells:c.projectYarns.filter(r=>r[3]===32);
    const [x,y,w,h]=list[index],box=c.getBoundingClientRect();
    return {x:box.x+x+w/2,y:box.y+y+h/2};
   },{type,index});
  }
  async function paint(index=0,button='left'){
   const p=await canvasPoint('cell',index);
   await page.mouse.click(p.x,p.y,{button});
  }
  async function generate(){
   await loc('#source').fill('1\n2\n1.2');
   await loc('#threading').fill('1.2.1');
   await loc('#draw').click();
   await page.waitForFunction(()=>!document.querySelector('#draw').disabled&&document.querySelector('#summary').textContent.includes('3 經'));
  }

  await require('./project-file-fixture.cjs')(page);
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  assert.equal(await name.inputValue(),'未命名專案');
  await dirty(false);
  await newProject();
  assert.equal(dialogs.length,0);
  await dirty(true);
  await save('未命名專案.json');
  await dirty(false);
  await rename('　藍／粉:組織　');
  assert.equal(await name.inputValue(),'藍／粉:組織');
  await dirty(true);
  const blank=await save('藍_粉_組織.json');
  assert.equal(blank.project.name,'藍／粉:組織');
  await dirty(false);
  for(const value of ['   ','紗'.repeat(121)]){
   await rename(value);
   assert.equal(await name.inputValue(),blank.project.name);
   assert.match(await status.innerText(),/120/);
   await dirty(false);
  }
  await rename('CON');
  assert.equal((await save('_CON.json')).project.name,'CON');
  await rename('紗'.repeat(120));
  assert.equal((await save('紗'.repeat(80)+'.json')).project.name,'紗'.repeat(120));
  await open(blank);
  assert.equal(await name.inputValue(),blank.project.name);
  const legacy={...blank,project:{name:'舊檔\n名稱'}};
  await open(legacy);
  assert.equal((await save('舊檔_名稱.json')).project.name,legacy.project.name);
  await open(blank);
  assert.equal(dialogs.length,0);
  await dirty(false);
  checks.push('名稱、空白與過長拒絕、中文字安全檔名、保留原名，以及已儲存時直接開啟');

  await loc('#source').fill('未完成');
  await dirty(true);
  await loc('#source').fill('');
  await dirty(false);
  await generate();
  await dirty(true);
  await save('藍_粉_組織.json');
  await tab('drawing');
  await loc('#drawing-fit').click();
  await save('藍_粉_組織.json');
  await paint();
  await dirty(true);
  await loc('#undo').click();
  await dirty(false);
  await loc('#redo').click();
  await dirty(true);
  await save('藍_粉_組織.json');
  await paint(1,'right');
  await dirty(true);
  await save('藍_粉_組織.json');
  await loc('#warp-count').fill('25');
  await dirty(true);
  await loc('#warp-count').fill('12');
  await dirty(false);
  await loc('[name=thread-mode][value=pattern]').check();
  await dirty(true);
  await save('藍_粉_組織.json');
  await loc('#yarn-toggle').click();
  await loc('#yarn-add').click();
  await dirty(true);
  await loc('.yarn-cell').first().locator('[data-field=yarnCode]').fill('T');
  await loc('#yarn-confirm').click();
  await save('藍_粉_組織.json');
  await loc('.yarn-cell').first().locator('[data-field=count]').fill('');
  await dirty(true);
  await save('藍_粉_組織.json');
  const yarnPoint=await canvasPoint('warp',0);
  await page.mouse.click(yarnPoint.x,yarnPoint.y);
  await loc('#yarn-thread-color').evaluate(el=>el.value='#123456');
  await loc('#yarn-thread-dialog [value=save]').click();
  await dirty(true);
  const A=await save('藍_粉_組織.json');
  assert.equal(A.yarn.warp.overrides[0].code,'T2');
  assert.equal(A.yarn.warp.draft.cycleLength,null);
  checks.push('正式文字、草稿、標記、設定、未套用尺寸、排列與逐根改色，以及復原回基準、重做再顯示');

  await loc('[data-yarn-axis=weft]').click();
  const canvas=loc('#drawing-grid');
  await canvas.scrollIntoViewIfNeeded();
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.wheel(0,-100);
  await page.mouse.down({button:'middle'});
  await page.mouse.move(box.x+box.width/2+15,box.y+box.height/2+12);
  await page.mouse.up({button:'middle'});
  await loc('[popovertarget=drawing-help].help').click();
  await tab('text');
  await loc('[data-simulation=actual][data-simulation-mode=color]').click();
  await loc('[data-rotate=actual]').click();
  await loc('[data-controls=actual] [data-z=in]').click();
  await page.locator('#chart-simulation-tab').click();
  const [expanded]=await Promise.all([page.waitForEvent('popup'),loc('[data-expand=front]').click()]);
  await expanded.locator('[data-repeat=horizontal]').fill('4');
  await expanded.locator('[data-repeat=horizontal]').press('Tab');
  await page.locator('#chart-pair-tab').click();
  const [detail]=await Promise.all([page.waitForEvent('popup'),loc('[data-detail=actual]').click()]);
  await dirty(false);
  checks.push('圖表顏色、旋轉、縮放、繪製平移與縮放、頁籤、說明及預覽不觸發未儲存');

  await loc('#source').fill('本次修改');
  await dirty(true);
  const count=downloadCount;
  await page.evaluate(()=>window.failDownload=true);
  await loc('#save-project').click();
  await page.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('模擬下載失敗'));
  assert.match(await status.innerText(),/模擬下載失敗/);
  assert.equal(downloadCount,count);
  await dirty(true);
  await page.evaluate(()=>{window.failDownload=false;window.editDuringDownload=true;});
  const snapshot=await save('藍_粉_組織.json');
  assert.equal(snapshot.inputs.source,'本次修改');
  assert.equal(await loc('#source').inputValue(),'下載期間的新文字');
  await dirty(true);
  await page.evaluate(()=>window.editDuringDownload=false);
  const savedA=await save('藍_粉_組織.json');
  await dirty(false);
  assert.equal(savedA.inputs.source,'下載期間的新文字');
  checks.push('下載啟動失敗保留未儲存，下載期間修改仍與實際下載快照區分');

  await rename('保留中的專案');
  await dirty(true);
  accept=false;
  await newProject();
  assert.match(await status.innerText(),/已取消建立/);
  assert.match(dialogs.at(-1),/建立新專案/);
  await open(A,'已取消開啟');
  assert.match(dialogs.at(-1),/開啟其他專案/);
  assert.equal(await name.inputValue(),'保留中的專案');
  await dirty(true);
  const dialogCount=dialogs.length;
  await open('{壞 JSON','無法開啟');
  await loc('#project-file').setInputFiles([]);
  assert.equal(dialogs.length,dialogCount);
  accept=true;
  await page.evaluate(()=>window.failNewProject=true);
  await newProject();
  assert.match(await status.innerText(),/模擬新建提交錯誤/);
  assert.equal(await name.inputValue(),'保留中的專案');
  assert.equal(await loc('#source').inputValue(),savedA.inputs.source);
  assert.equal(await loc('[data-rotate=actual]').getAttribute('aria-pressed'),'true');
  await dirty(true);
  assert.equal(expanded.isClosed(),false);assert.equal(detail.isClosed(),false);
  await page.evaluate(()=>window.failNewProject=false);
  const closed=Promise.all([expanded.waitForEvent('close'),detail.waitForEvent('close')]);
  await newProject();await closed;
  await dirty(true);
  assert.equal(await name.inputValue(),'未命名專案');
  assert.equal(await loc('#source').inputValue(),'');
  assert.equal(await loc('#summary').innerText(),'等待輸入');
  assert.equal(await loc('#undo').isDisabled(),true);
  const B=await save('未命名專案.json');
  assert.equal(B.formal,null);assert.equal(B.drawing.rows,null);
  assert.equal(B.drawing.marks.length,0);
  for(const axis of ['warp','weft']){
   assert.equal(B.yarn[axis].applied.cells.length,0);
   assert.equal(B.yarn[axis].draft.cells.length,0);
   assert.equal(B.yarn[axis].catalog.length,0);
   assert.equal(B.yarn[axis].overrides.length,0);
  }
  await rename('專案 B');
  await generate();
  await dirty(true);
  await save('專案 B.json');
  await open(savedA);
  await dirty(false);
  assert.equal(await name.inputValue(),savedA.project.name);
  assert.equal(await loc('#source').inputValue(),savedA.inputs.source);
  assert.deepEqual(await save('藍_粉_組織.json'),savedA);
  await loc('#threading').fill('3');
  await dirty(true);
  assert.equal((await save('藍_粉_組織.json')).inputs.threading,'3');
  await dirty(false);
  checks.push('新建／開啟取消、錯誤回滾、清理舊歷史與視窗，以及 A→B→A 繼續編輯並命名下載');

  await page.setViewportSize({width:320,height:850});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
  checks.push('320 px 窄版無整頁水平溢出');
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/project-manage-report.json'),JSON.stringify({browser:await browser.version(),checks},null,2));
  console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
