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
 const page=await browser.newPage({viewport:{width:1440,height:1100},offline:true,acceptDownloads:true});
 const checks=[],errors=[];
 let accept=true,confirmations=0;
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',async dialog=>{
  if(dialog.message().includes('開啟其他專案'))confirmations++;
  if(accept)await dialog.accept();else await dialog.dismiss();
 });
 const loc=selector=>page.locator(selector);
 const tab=name=>loc('[data-tab="'+name+'-panel"]').click();
 async function open(data,status='已開啟專案',name='驗收專案.json'){
  const raw=typeof data==='string'?data:JSON.stringify(data);
  await loc('#project-file').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(raw)});
  await page.waitForFunction(status=>document.querySelector('#project-save-status').textContent.includes(status),status);
  return loc('#project-save-status').innerText();
 }
 async function save(){
  const [download]=await Promise.all([page.waitForEvent('download'),loc('#save-project').click()]);
  const data=JSON.parse(await fs.readFile(await download.path(),'utf8'));
  assert.equal(download.suggestedFilename(),data.project.name+'.json');
  return data;
 }
 async function point(type,index){
  const canvas=loc('#drawing-grid');
  await canvas.scrollIntoViewIfNeeded();
  return canvas.evaluate((c,{type,index})=>{
   const boxes=type==='cell'?c.projectCells:c.projectYarns.filter(r=>type==='warp'?r[3]===32:r[2]===64);
   const rect=boxes[index],box=c.getBoundingClientRect();
   return {x:box.x+rect[0]+rect[2]/2,y:box.y+rect[1]+rect[3]/2};
  },{type,index});
 }
 async function paint(index,button='left'){
  const p=await point('cell',index);await page.mouse.click(p.x,p.y,{button});
 }
 const chartState=()=>loc('#chart').evaluate(canvas=>{
  const v=canvas.projectView;
  return {cell:v.cell,x:v.x,y:v.y,rotated:v.rotated,color:!!v.yarnColors};
 });
 const drawingState=()=>loc('#drawing-grid').evaluate(c=>({first:c.projectCells[0],undo:document.querySelector('#undo').disabled,redo:document.querySelector('#redo').disabled}));
 async function zoomAndPan(){
  const canvas=loc('#drawing-grid');await canvas.scrollIntoViewIfNeeded();
  const b=await canvas.boundingBox(),x=b.x+b.width*.6,y=b.y+b.height*.4;
  await page.mouse.move(x,y);await page.mouse.wheel(0,-100);
  await page.mouse.down({button:'middle'});await page.mouse.move(x+17,y+13);await page.mouse.up({button:'middle'});
 }

 try{
  await page.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=function(value){
    if(value?.updateMain&&value?.prepareRestore){
     const prepare=value.prepareRestore;
     return freeze({...value,prepareRestore(...args){
      const step=prepare(...args);
      return {...step,apply(){
       step.apply();
       if(window.failProjectCommit){window.failProjectCommit=false;throw Error('模擬圖表提交錯誤');}
      }};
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
  await require('./project-file-fixture.cjs')(page);
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  await page.evaluate(()=>{
   window.samePage=true;
   const proto=Weave.charts.MatrixCanvas.prototype,setData=proto.setData;
   proto.setData=function(...args){this.canvas.projectView=this;return setData.apply(this,args);};
  });
  const empty=await save();
  const A=await page.evaluate(empty=>{
   const {drawing,yarn}=empty;
   const rows=Array.from({length:16},(_,r)=>[r+1]),thread=rows.flat();
   const arr=(cells,groups)=>({schemaVersion:1,cells,groups});
   const cell=(id,yarnCode,count,groupId=null)=>({id,yarnCode,count,groupId});
   const swatch=(code,color,sourceCode=code)=>({code,sourceCode,color});
   const warp=arr([cell('cell-1','T',1000000000,'group-2'),cell('cell-3','絲 / &',2),cell('cell-4','N',3,'group-5')],
    [{id:'group-2',repeat:3},{id:'group-5',repeat:5}]);
   const warpDraft=structuredClone(warp);warpDraft.cells[0].count='8';
   const weft=arr([cell('cell-6','T',1)],[]);
   const weftDraft=arr([...weft.cells,cell('cell-7','','')],[]);
   return JSON.parse(Weave.project.serialize({
    name:'中文專案 A',inputs:{source:'尚未提交的文字',threading:'2、1',title:'尚未提交'},
    current:{n:16,rows,thread,title:'已提交',cycle:16},
    formalInput:{source:thread.join('\n')+'\n共16緯一循環',threading:thread.join('、'),title:'已提交'},
    drawing:{...drawing,width:20,height:20,rows:Array.from({length:20},(_,r)=>r===0?'1'+'0'.repeat(19):'0'.repeat(20)),
     marks:[{row:1,column:0,color:'#11aa99'}],sizeInput:{warp:'21',weft:''},
     settings:{...drawing.settings,threadMode:'pattern',markColor:'#11aa99',marksVisible:false}},
    yarn:{
     ...yarn,warp:{applied:warp,draft:warpDraft,catalog:[swatch('T','#123456'),swatch('絲 / &','#445566'),swatch('N','#886644'),
      swatch('T2','#112233','T'),swatch('T3','#223344','T')],overrides:[{index:6,code:'T2'},{index:7,code:'T3'}]},
     weft:{applied:weft,draft:weftDraft,catalog:[swatch('T','#fedcba'),swatch('T2','#aabbcc','T')],overrides:[{index:2,code:'T2'}]}
    }
   }).json);
  },empty);
  await open(empty);
  assert.deepEqual(await save(),empty);
  const formalOnly={...A,drawing:empty.drawing,yarn:empty.yarn};
  await open(formalOnly);
  assert.deepEqual(await save(),formalOnly);
  assert.match(await loc('#summary').innerText(),/16 經 × 16 緯/);
  const draftOnly={...A,formal:null};
  await open(draftOnly);
  assert.deepEqual(await save(),draftOnly);
  assert.equal(await loc('#summary').innerText(),'等待輸入');
  assert.equal(await loc('[data-rotate=actual]').isDisabled(),true);
  checks.push('空白、只有正式、只有草稿，以及空白正式圖表清理');

  await open(A);
  assert.deepEqual(await save(),A);
  assert.equal(await loc('#source').inputValue(),A.inputs.source);
  assert.equal(await loc('#threading').inputValue(),A.inputs.threading);
  assert.match(await loc('#summary').innerText(),/已提交/);
  const rendered=await loc('#chart').evaluate(c=>c.projectView.data.map(row=>Array.from(row)));
  assert.deepEqual(rendered,Array.from({length:16},(_,r)=>Array.from({length:16},(_,c)=>Number(r===c))));
  const exportedA=await save();
  await open({...empty,project:{name:'另一個專案 B'}});
  assert.equal((await save()).project.name,'另一個專案 B');
  await open(exportedA);
  assert.deepEqual(await save(),exportedA);
  assert.equal(await page.evaluate(()=>window.samePage),true);
  const inspection={...A,drawing:{...A.drawing,settings:{...A.drawing.settings,inspection:true}}};
  await open(inspection);
  assert.equal(await loc('#inspection-mode').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await save(),inspection);
  await open(A);
  checks.push('正式 16×16、草稿 20×20、未提交文字、待套用尺寸及中文名稱的 A→B→A 再匯出逐欄一致');

  for(const type of ['actual','front','back']){
   await page.locator(type==='actual'||type==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
   await loc('[data-simulation='+type+'][data-simulation-mode=color]').click();
   await loc('[data-rotate='+type+']').click();
  }
  await page.locator('#chart-pair-tab').click();
  await loc('[data-controls=actual] [data-z=in]').click();
  const oldChart=await chartState();
  await page.locator('#chart-simulation-tab').click();
  const [expansion]=await Promise.all([page.waitForEvent('popup'),loc('[data-expand=front]').click()]);
  await page.locator('#chart-pair-tab').click();
  const [detail]=await Promise.all([page.waitForEvent('popup'),loc('[data-detail=actual]').click()]);
  await tab('drawing');
  assert.equal(await loc('#warp-count').inputValue(),'21');
  assert.equal(await loc('#weft-count').inputValue(),'');
  assert.equal(await loc('[name=thread-mode][value=pattern]').isChecked(),true);
  await paint(2);
  await paint(3,'right');
  await loc('#undo').click();
  await zoomAndPan();
  const working=await save(),oldDrawing=await drawingState();
  assert.equal(oldDrawing.undo,false);assert.equal(oldDrawing.redo,false);

  const invalid=[
   [d=>d.format='alien',/專案識別/],[d=>d.schemaVersion=2,/版本/],[d=>delete d.formal,/正式紋版/],
   [d=>d.drawing.width=19,/草稿組織格/],[d=>d.drawing.height=4000001,/尺寸|上限|4,000,000/],
   [d=>d.drawing.sizeInput.warp='1e999',/待套用畫布尺寸/],
   [d=>d.yarn.weft.draft.cells.at(-1).count='1.',/紗線條數/],
   [d=>d.yarn.warp.applied.cells[0].groupId='missing',/排列格子/],
   [d=>d.yarn.weft.overrides[0].code='missing',/單根修改/],
   [d=>d.yarn.warp.catalog[1].sourceCode='missing',/來源/],
   [d=>{d.extra={};let p=d.extra;for(let i=0;i<22;i++)p=p.child={};},/巢狀/]
  ];
  const confirmedBeforeFailures=confirmations;
  for(const [change,message] of invalid){
   const data=structuredClone(A);change(data);
   assert.match(await open(data,'無法開啟專案'),message);
  }
  assert.match(await open('{壞 JSON','無法開啟專案'),/無法解析/);
  assert.match(await open('{"oversized":['+'[],'.repeat(1500001)+'[]]}','無法開啟專案'),/物件及陣列數量/);
  assert.match(await open('{"format":"weave-project","schemaVersion":1,"__proto__":{}}','無法開啟專案'),/物件鍵/);
  assert.match(await open(A,'無法開啟專案','非專案.txt'),/\.json/);
  assert.equal(confirmations,confirmedBeforeFailures);
  const oversized=await page.evaluate(async()=>{
   try{await Weave.project.prepareOpen({name:'big.json',size:64*1024*1024+1,arrayBuffer(){throw Error('不應讀取');}});}
   catch(error){return error.message;}
  });
  assert.match(oversized,/64 MiB/);
  await loc('#warp-count').fill('22');
  working.drawing.sizeInput.warp='22';
  accept=false;
  await open(empty,'已取消開啟');
  accept=true;
  assert.deepEqual(await save(),working);
  assert.deepEqual(await drawingState(),oldDrawing);
  assert.deepEqual(await chartState(),oldChart);
  assert.equal(expansion.isClosed(),false);
  assert.equal(detail.isClosed(),false);
  checks.push('錯誤格式、版本、欄位、尺寸、循環、代號、檔案大小、巢狀與危險鍵均在確認前拒絕，取消保留工作');

  await page.evaluate(()=>window.failProjectCommit=true);
  assert.match(await open(empty,'無法開啟專案'),/模擬圖表提交錯誤/);
  assert.deepEqual(await save(),working);
  assert.deepEqual(await chartState(),oldChart);
  assert.deepEqual(await drawingState(),oldDrawing);
  assert.equal(expansion.isClosed(),false);
  assert.equal(detail.isClosed(),false);
  await loc('#redo').click();
  assert.ok((await save()).drawing.marks.length>working.drawing.marks.length);
  await loc('#undo').click();
  assert.deepEqual(await save(),working);
  checks.push('三模組已套入後注入圖表錯誤，復原工作、模式、視角、視窗及可操作的復原重做');

  const closed=Promise.all([expansion.waitForEvent('close'),detail.waitForEvent('close')]);
  await open(A);
  await closed;
  assert.equal(await loc('#undo').isDisabled(),true);
  assert.equal(await loc('#redo').isDisabled(),true);
  const resetDrawing=await drawingState();
  assert.notDeepEqual(resetDrawing.first,oldDrawing.first);
  await tab('text');
  await page.waitForFunction(()=>document.querySelector('#chart').projectView.cell>0&&!document.querySelector('#chart').projectView.rotated);
  for(const type of ['actual','front','back']){
   assert.equal(await loc('[data-rotate='+type+']').getAttribute('aria-pressed'),'false');
   assert.equal(await loc('[data-simulation='+type+'][data-simulation-mode=mono]').getAttribute('aria-pressed'),'true');
  }
  assert.deepEqual(await save(),A);
  await tab('drawing');
  const yarnPoint=await point('warp',8);
  await page.mouse.click(yarnPoint.x,yarnPoint.y);
  await loc('#yarn-thread-color').evaluate(e=>e.value='#112233');
  await loc('#yarn-thread-dialog [value=save]').click();
  assert.deepEqual((await save()).yarn.warp.overrides.at(-1),{index:8,code:'T2'});
  await loc('#yarn-toggle').click();
  await loc('[data-yarn-axis=weft]').click();
  assert.equal(await loc('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').isDisabled(),true);
  await loc('.yarn-row.active :is(#yarn-update,#yarn-update-weft)').click();
  await loc('#yarn-update-dialog [data-update-mode=canvas]').click();
  await loc('#yarn-update-dialog').waitFor({state:'hidden'});
  assert.equal((await save()).yarn.weft.overrides.length,0);
  assert.equal((await save()).yarn.warp.overrides.length,3);
  await loc('[data-yarn-axis=warp]').click();
  await loc('#yarn-add').click();
  const last=loc('.yarn-row.active .yarn-cell').last();
  await last.locator('[data-field=yarnCode]').fill('追加');
  const added=await save();
  const ids=added.yarn.warp.draft.cells.map(c=>c.id);
  assert.equal(new Set(ids).size,ids.length);
  assert.notEqual(ids.at(-1),'cell-1');
  await loc('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
  assert.equal((await save()).yarn.warp.dirty,false);
  assert.equal((await save()).yarn.warp.overrides.length,0);
  checks.push('成功重設檢視及歷史，保留三十億根循環、同名異色、群組及未完成草稿，T2 重用、新 ID、套用與從畫布更新可續用');

  await open(empty);
  // Empty project can create a new drawing directly from its pending size fields.
  await loc('#warp-count').fill('6');await loc('#weft-count').fill('5');await loc('#create-drawing').click();
  assert.deepEqual([(await save()).drawing.width,(await save()).drawing.height],[6,5]);
  await loc('#excel-paste').evaluate(element=>{
   const clipboardData=new DataTransfer();
   clipboardData.setData('text/html','<meta name="ProgId" content="Excel.Sheet"><table><tr><td bgcolor="#123456"></td><td bgcolor="#ffffff"></td></tr><tr><td bgcolor="#ffffff"></td><td bgcolor="#123456"></td></tr></table>');
   element.dispatchEvent(new ClipboardEvent('paste',{clipboardData,cancelable:true,bubbles:true}));
  });
  await loc('#generate-text').click();
  await page.waitForFunction(()=>document.querySelector('#summary').textContent.includes('2 經'));
  const fromExcel=await save();
  await open(empty);
  await open(fromExcel);
  assert.deepEqual(await save(),fromExcel);
  const large={...empty,drawing:{...empty.drawing,width:2000,height:2000,rows:Array(2000).fill('0'.repeat(2000))}};
  await open(large);
  assert.deepEqual((await save()).drawing.rows,large.drawing.rows);
  assert.deepEqual(errors,[]);
  checks.push('空白專案續建、Excel 草稿生成正式紋版再開啟，以及 400 萬格草稿離線讀回');
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/project-open-report.json'),JSON.stringify({browser:await browser.version(),checks},null,2));
  console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
