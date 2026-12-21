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
 const context=await browser.newContext({viewport:{width:1440,height:1100},acceptDownloads:true,offline:true});
 const page=await context.newPage(),checks=[],errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('dialog',dialog=>dialog.accept());
 let downloads=0;
 page.on('download',()=>downloads++);

 const loc=s=>page.locator(s);
 const tab=name=>loc('[data-tab="'+name+'-panel"]').click();
 const axis=name=>loc('[data-yarn-axis="'+name+'"]').click();
 async function save(){
  const [download]=await Promise.all([page.waitForEvent('download'),loc('#save-project').click()]);
  assert.equal(download.suggestedFilename(),'未命名專案.json');
  assert.match(await loc('#project-save-status').innerText(),/已觸發/);
  const bytes=await fs.readFile(await download.path());
  const json=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  return {data:JSON.parse(json),bytes:bytes.length};
 }
 async function generate(source,threading){
  await loc('#source').fill(source);
  await loc('#threading').fill(threading);
  await loc('#draw').click();
  await page.waitForFunction(()=>!document.querySelector('#draw').disabled);
 }
 async function size(width,height){
  await loc('#warp-count').fill(String(width));
  await loc('#weft-count').fill(String(height));
  await loc('#create-drawing').click();
  await loc('#drawing-fit').click();
 }
 async function add(code,count){
  await loc('#yarn-add').click();
  const cell=loc('.yarn-row.active .yarn-cell').last();
  await cell.locator('[data-field="yarnCode"]').fill(code);
  await cell.locator('[data-field="count"]').fill(String(count));
 }
 async function color(selector,value){
  await loc(selector).evaluate((element,value)=>{
   element.value=value;element.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
 }
 async function markOrPaint(button){
  const canvas=loc('#drawing-grid');
  await canvas.scrollIntoViewIfNeeded();
  const point=await canvas.evaluate(c=>{
   const rect=c.projectCells[0],box=c.getBoundingClientRect();
   return {x:box.x+rect[0]+rect[2]/2,y:box.y+rect[1]+rect[3]/2};
  });
  await page.mouse.click(point.x,point.y,{button});
 }
 async function editThread(direction,index,value){
  const canvas=loc('#drawing-grid');
  await canvas.scrollIntoViewIfNeeded();
  const point=await canvas.evaluate((c,{direction,index})=>{
   const boxes=c.projectYarns.filter(r=>direction==='warp'?r[3]===32:r[2]===64);
   const r=boxes[index],b=c.getBoundingClientRect();
   return {x:b.x+r[0]+r[2]/2,y:b.y+r[1]+r[3]/2};
  },{direction,index});
  await page.mouse.click(point.x,point.y);
  await color('#yarn-thread-color',value);
  await loc('#yarn-thread-dialog [value="save"]').click();
 }

 try{
  await page.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=function(value){
    if(value?.replaceDraft&&value?.projectSnapshot){
     const snapshot=value.projectSnapshot;
     return freeze({...value,projectSnapshot:()=>{
      const data=snapshot();
      if(window.corruptProjectSnapshot)data.marks=[{row:9999,column:0,color:'#ffffff'}];
      return data;
     }});
    }
    return freeze(value);
   };
   const get=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=get.apply(this,args);
    if(this.id==='drawing-grid'&&ctx&&!ctx.projectObserved){
     ctx.projectObserved=true;
     const canvas=this,clear=ctx.clearRect,fillRect=ctx.fillRect,rect=ctx.rect,fill=ctx.fill;
     ctx.clearRect=function(...args){canvas.projectCells=[];canvas.projectYarns=[];return clear.apply(this,args);};
     ctx.fillRect=function(...args){
      if(['#ffffff','#1f2b3b'].includes(ctx.fillStyle))canvas.projectCells.push(args);
      return fillRect.apply(this,args);
     };
     ctx.rect=function(...args){canvas.projectLastRect=args;return rect.apply(this,args);};
     ctx.fill=function(...args){
      if(canvas.projectLastRect)canvas.projectYarns.push(canvas.projectLastRect.slice());
      return fill.apply(this,args);
     };
    }
    return ctx;
   };
  });
  await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
  await page.goto(pathToFileURL(path.join(root,'index.html')).href); await page.click('#yarn-toggle');
  const empty=(await save()).data;
  assert.deepEqual(Object.keys(empty),['format','schemaVersion','project','inputs','formal','drawing','yarn']);
  assert.equal(empty.format,'weave-project');
  assert.equal(empty.schemaVersion,1);
  assert.equal(empty.project.name,'未命名專案');
  assert.equal(empty.formal,null);
  assert.equal(empty.drawing.rows,null);
  assert.equal(empty.yarn.warp.applied.cycleLength,0);
  assert.equal(empty.yarn.weft.dirty,false);
  checks.push('離線下載、UTF-8 中文檔名、空白專案');

  const original=Array.from({length:16},(_,i)=>String(i+1)).join('\n')+'\n\n共16緯一循環';
  const originalThread=Array.from({length:16},(_,i)=>String(i+1)).join('、');
  await generate(original,originalThread);
  const formalOnly=(await save()).data;
  assert.equal(formalOnly.drawing.rows,null);
  assert.deepEqual([formalOnly.formal.width,formalOnly.formal.height,formalOnly.formal.shaftCount,formalOnly.formal.cycle],[16,16,16,16]);
  assert.equal(formalOnly.formal.input.threading,originalThread);
  assert.equal(formalOnly.formal.input.source,original);
  const rebuilt=await page.evaluate(async formal=>{
   const {shaftCount:n,rows,thread,title,cycle}=formal;
   const model=await Weave.core.buildModel({n,rows,thread,title,cycle});
   return model.actualMatrix.map(row=>Array.from(row));
  },formalOnly.formal);
  assert.deepEqual(rebuilt,Array.from({length:16},(_,r)=>Array.from({length:16},(_,c)=>Number(r===c))));
  for(const type of ['actual','front','back']){
   await page.locator(type==='actual'||type==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
   await loc('[data-simulation="'+type+'"][data-simulation-mode="color"]').click();
   await loc('[data-rotate="'+type+'"]').click();
  }
  const [popup]=await Promise.all([page.waitForEvent('popup'),loc('[data-expand=front]').click()]);
  await popup.locator('[data-repeat=horizontal]').fill('5');
  await popup.locator('[data-repeat=horizontal]').press('Tab');
  const views=(await save()).data;
  assert.deepEqual(views,formalOnly);
  for(const type of ['actual','front','back']){
   assert.equal(await loc('[data-simulation="'+type+'"][data-simulation-mode="color"]').getAttribute('aria-pressed'),'true');
   assert.equal(await loc('[data-rotate="'+type+'"]').getAttribute('aria-pressed'),'true');
  }
  assert.equal(await popup.locator('[data-repeat=horizontal]').inputValue(),'5');
  await popup.close();
  await loc('#source').fill('尚未提交的新文字');
  await loc('#threading').fill('2、1');

  await axis('warp');
  await add('T',1000000000);await add('CD / 「絲」 & #',2);await add('N',3);
  for(const index of [0,2]){
   await loc('[data-select="'+index+'"]').click();
   await loc('#yarn-group').click();
  }
  await loc('[data-repeat]').nth(0).fill('3');
  await loc('[data-repeat]').nth(1).fill('5');
  await loc('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
  await color('.yarn-row.active [data-yarn-color="T"]','#123456');
  await loc('.yarn-row.active .yarn-cell').first().locator('[data-field=count]').fill('8');

  await axis('weft');
  await add('T',10);await loc('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
  await color('.yarn-row.active [data-yarn-color="T"]','#fedcba');
  await loc('#yarn-add').click();
  await loc('.yarn-row.active .yarn-cell').last().locator('[data-field=count]').fill('');

  await tab('drawing');
  await size(20,20);
  await markOrPaint('left');
  await markOrPaint('right');
  await editThread('warp',6,'#112233');
  await editThread('warp',7,'#445566');
  await editThread('weft',2,'#aabbcc');
  await loc('#toggle-marks').click();
  await loc('[name=thread-mode][value=pattern]').check();
  await loc('#warp-count').fill('21');
  await loc('#weft-count').fill('');
  const summary=await loc('#summary').textContent();
  const {data:combined,bytes}=await save();
  assert.ok(bytes<30000);
  assert.deepEqual(combined.formal,formalOnly.formal);
  assert.equal(combined.inputs.source,'尚未提交的新文字');
  assert.equal(combined.inputs.threading,'2、1');
  assert.deepEqual([combined.drawing.width,combined.drawing.height],[20,20]);
  assert.equal(combined.drawing.rows.length,20);
  assert.equal(combined.drawing.rows.join('').replace(/0/g,'').length,1);
  assert.ok(combined.drawing.rows.every(row=>row.length===20));
  assert.equal(combined.drawing.marks.length,1);
  assert.equal(combined.drawing.rows[combined.drawing.marks[0].row][combined.drawing.marks[0].column],'1');
  assert.deepEqual(combined.drawing.sizeInput,{warp:'21',weft:''});
  assert.equal(combined.drawing.settings.marksVisible,false);
  assert.equal(combined.drawing.settings.threadMode,'pattern');
  const {warp,weft}=combined.yarn;
  assert.equal(warp.applied.cycleLength,3000000017);
  assert.equal(warp.applied.cells[1].yarnCode,'CD / 「絲」 & #');
  assert.deepEqual(warp.applied.groups.map(group=>group.repeat),[3,5]);
  assert.equal(warp.draft.cells[0].count,'8');
  assert.equal(warp.draft.cycleLength,41);
  assert.equal(warp.dirty,true);
  assert.equal(weft.dirty,true);
  assert.equal(weft.draft.cells.at(-1).count,'');
  assert.equal(weft.draft.cells.at(-1).yarnCode,'');
  assert.equal(weft.draft.cycleLength,null);
  assert.equal(warp.catalog.find(item=>item.code==='T').color,'#123456');
  assert.equal(weft.catalog.find(item=>item.code==='T').color,'#fedcba');
  assert.deepEqual(warp.overrides,[{index:6,code:'T2'},{index:7,code:'T3'}]);
  assert.deepEqual(weft.overrides,[{index:2,code:'T2'}]);
  assert.deepEqual(warp.catalog.filter(item=>item.code!=='T'&&item.sourceCode==='T'),[
   {code:'T2',sourceCode:'T',color:'#112233'},{code:'T3',sourceCode:'T',color:'#445566'}
  ]);
  assert.deepEqual(weft.catalog.find(item=>item.code==='T2'),{code:'T2',sourceCode:'T',color:'#aabbcc'});
  assert.equal(await loc('#summary').textContent(),summary);
  assert.deepEqual((await save()).data,combined);
  await loc('#undo').click();
  assert.equal((await save()).data.drawing.marks.length,0);
  await loc('#redo').click();
  assert.deepEqual((await save()).data.drawing.marks,combined.drawing.marks);
  checks.push('16×16 正式與 20×20 草稿獨立、目前與正式提交文字、待套用尺寸、提醒標記及復原重做');
  checks.push('經緯同名異色、兩組局部循環、特殊代號、未套用數量及空白輸入、T2／T3 與超過 30 億根完整循環');

  const validation=await page.evaluate(data=>{
   const validate=Weave.project.validate;
   const invalid=[
    d=>d.format='other',d=>d.schemaVersion=0,d=>delete d.inputs,d=>d.formal.width=0,
    d=>d.formal.thread[0]=99,d=>d.formal.rows[0][0]=99,d=>d.drawing.rows[0]='9'.repeat(20),
    d=>d.drawing.marks[0].row=20,d=>d.yarn.warp.catalog[0].color='red',
    d=>d.yarn.warp.catalog.find(x=>x.code==='T2').sourceCode='missing',
    d=>d.yarn.warp.applied.cells[0].count=0,d=>d.yarn.warp.applied.groups[0].repeat=-1,
    d=>d.yarn.warp.draft.cells[0].groupId='missing',d=>d.yarn.weft.overrides[0].index=20,
    d=>d.yarn.warp.applied.cycleLength=1,d=>d.yarn.warp.dirty=false
   ];
   const rejected=invalid.map(change=>{const candidate=structuredClone(data);change(candidate);try{validate(candidate);return false;}catch{return true;}});
   const optional=structuredClone(data);delete optional.drawing.settings;delete optional.drawing.sizeInput;
   delete optional.drawing.marks;delete optional.formal.input;
   return {rejected,defaults:validate(optional).drawing};
  },combined);
  assert.equal(validation.rejected.length,16);
  assert.ok(validation.rejected.every(Boolean));
  assert.equal(validation.defaults.settings.threadMode,'straight');
  assert.deepEqual(validation.defaults.marks,[]);
  assert.deepEqual(validation.defaults.sizeInput,{warp:'20',weft:'20'});
  const beforeFailure=downloads;
  await page.evaluate(()=>window.corruptProjectSnapshot=true);
  await loc('#save-project').click();
  assert.match(await loc('#project-save-status').innerText(),/無法匯出專案.*提醒標記/);
  assert.equal(downloads,beforeFailure);
  await page.evaluate(()=>window.corruptProjectSnapshot=false);
  assert.deepEqual((await save()).data.drawing.marks,combined.drawing.marks);
  checks.push('驗證器拒絕 16 類錯誤、可選欄位預設、失敗阻止下載及重試');

  assert.equal(await loc('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').isDisabled(),true);
  assert.equal((await save()).data.yarn.warp.overrides.length,2);
  await loc('#yarn-toggle').click();
  await axis('warp');
  await loc('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
  const partial=(await save()).data;
  assert.equal(partial.yarn.warp.overrides.length,0);
  assert.equal(partial.yarn.weft.overrides.length,1);
  await loc('#yarn-clear').click();
  const cleared=(await save()).data;
  assert.deepEqual(cleared.yarn,empty.yarn);
  checks.push('單方向套用只清該方向待更新修改，全部清空可匯出');

  await page.reload();
  await tab('drawing');
  await loc('#excel-paste').evaluate(element=>{
   const clipboardData=new DataTransfer();
   clipboardData.setData('text/html','<meta name="ProgId" content="Excel.Sheet"><table><tr><td bgcolor="#123456"></td><td bgcolor="#ffffff"></td></tr><tr><td bgcolor="#ffffff"></td><td bgcolor="#123456"></td></tr></table>');
   element.dispatchEvent(new ClipboardEvent('paste',{clipboardData,cancelable:true,bubbles:true}));
  });
  const draftOnly=(await save()).data;
  assert.equal(draftOnly.formal,null);
  assert.deepEqual(draftOnly.drawing.rows,['01','10']);
  await loc('#generate-text').click();
  await page.waitForFunction(()=>document.querySelector('#summary').textContent.includes('2 經'));
  const fromDrawing=(await save()).data;
  assert.deepEqual(fromDrawing.formal.rows,[[2],[1]]);
  assert.deepEqual(fromDrawing.drawing.rows,draftOnly.drawing.rows);
  const dimension=512;
  const input=Array.from({length:dimension},(_,i)=>String(i%8+1)).join('\n');
  const threading=Array.from({length:1024},(_,i)=>String(i%8+1)).join('.');
  await generate(input,threading);
  const large=(await save()).data;
  assert.deepEqual([large.formal.width,large.formal.height],[1024,512]);
  assert.equal(large.formal.rows.length,dimension);
  assert.equal(Object.hasOwn(large.formal,'actualMatrix'),false);
  await tab('drawing');
  await size(2000,2000);
  const largeDraft=await save();
  assert.equal(largeDraft.data.drawing.rows.length,2000);
  assert.ok(largeDraft.data.drawing.rows.every(row=>row.length===2000));
  assert.ok(largeDraft.bytes<4100000);
  checks.push('Excel 草稿及繪製生成的正式資料、1024×512 正式圖、400 萬格草稿與圖表快取排除');
  assert.deepEqual(errors,[]);
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/project-export-report.json'),JSON.stringify({browser:await browser.version(),checks},null,2));
  console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
