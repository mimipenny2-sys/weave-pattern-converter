'use strict';
// Verify reminders through canvas rendering, UI actions and formal outputs only.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const bundled=path.resolve(path.dirname(process.execPath),'..','node_modules');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||bundled,'playwright'));
const JSZip=require(path.join(process.env.WEAVE_TEST_PACKAGES||bundled,'jszip'));

async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1100},acceptDownloads:true});
 const errors=[],passed=[];
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.addInitScript(()=>{
   const getContext=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=getContext.apply(this,args);
    if(this.id==='drawing-grid'&&ctx&&!ctx.__observed){
     ctx.__observed=true;const canvas=this,clear=ctx.clearRect,fill=ctx.fillRect,stroke=ctx.strokeRect;
     ctx.clearRect=function(...a){canvas.__fills=[];canvas.__strokes=[];return clear.apply(this,a)};
     ctx.fillRect=function(...a){canvas.__fills.push({color:this.fillStyle,rect:a});return fill.apply(this,a)};
     ctx.strokeRect=function(...a){canvas.__strokes.push({color:this.strokeStyle,rect:a,width:this.lineWidth});return stroke.apply(this,a)};
    }
    return ctx;
   };
  });
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype,original=proto.setData;
   proto.setData=function(data,options){this.canvas.__view=this;return original.call(this,data,options)};
  });
  const click=id=>page.locator(id).click();
  const idle=()=>page.waitForFunction(()=>!document.querySelector('#draw').disabled);
  const formal=()=>page.locator('#chart').evaluate(c=>c.__view?.data.map(row=>[...row]));
  const state=()=>page.locator('#drawing-grid').evaluate(c=>{
   const cells=c.__fills.filter(f=>f.color==='#ffffff'||f.color==='#1f2b3b');
   const marks=c.__strokes.filter(f=>f.color!=='#c3cad2').map(mark=>{
    const cell=cells.findIndex(f=>Math.abs(f.rect[0]+f.rect[2]/2-mark.rect[0]-mark.rect[2]/2)<1e-6&&Math.abs(f.rect[1]+f.rect[3]/2-mark.rect[1]-mark.rect[3]/2)<1e-6);
    return {...mark,cell};
   });
   return {cells,marks};
  });
  const cells=async()=>(await state()).cells.map(c=>c.color==='#1f2b3b'?1:0);
  const marks=async()=>(await state()).marks.map(m=>[m.cell,m.color]);
  const point=async(r,c,width=8)=>{
   await page.locator('#drawing-grid').scrollIntoViewIfNeeded();
   return page.locator('#drawing-grid').evaluate((canvas,{r,c,width})=>{
    const cell=canvas.__fills.filter(f=>f.color==='#ffffff'||f.color==='#1f2b3b')[r*width+c];
    const box=canvas.getBoundingClientRect();
    return {x:box.x+cell.rect[0]+cell.rect[2]/2,y:box.y+cell.rect[1]+cell.rect[3]/2};
   },{r,c,width});
  };
  const touch=async(r,c,button='right',width=8)=>{const p=await point(r,c,width);await page.mouse.click(p.x,p.y,{button})};
  const color=async value=>page.locator('#mark-color').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))},value);
  const fresh=async()=>{
   if(await page.locator('#inspection-mode').getAttribute('aria-pressed')==='true')await click('#inspection-mode');
   if(await page.locator('#toggle-marks').getAttribute('aria-pressed')!=='true')await click('#toggle-marks');
   await page.locator('#warp-count').fill('8');await page.locator('#weft-count').fill('8');
   await page.locator('#excel-paste').evaluate(el=>{const data=new DataTransfer();data.setData('text/html','<table>'+Array.from({length:8},()=>'<tr>'+Array(8).fill('<td bgcolor="white"></td>').join('')+'</tr>').join('')+'</table>');el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));});await click('[data-mode="paint"]');await color('#ffff00');
  };
  await page.locator('#source').fill('1\n2');await click('#draw');await idle();
  const original=await formal();
  await click('[data-tab="drawing-panel"]');await fresh();
  await touch(1,1,'left');const black=await cells();
  await touch(1,1);assert.deepEqual(await marks(),[[9,'#ffff00']]);assert.deepEqual(await cells(),black);
  await touch(1,1);assert.deepEqual(await marks(),[]);await click('#undo');assert.deepEqual(await marks(),[[9,'#ffff00']]);
  await click('#redo');assert.deepEqual(await marks(),[]);assert.deepEqual(await cells(),black);
  await fresh();await touch(7,7);
  assert.equal((await cells()).length,64);assert.equal(await page.locator('#warp-count').inputValue(),'8');
  await click('#generate-text');assert.match(await page.locator('#drawing-error').innerText(),/沒有填色格/);
  assert.deepEqual(await formal(),original);
  passed.push('單格切換／復原／重做，不改組織、不增格且不影響裁切');

  await fresh();await touch(1,1,'left');await touch(2,2);
  const savedCells=await cells(),savedMarks=await marks(),savedGeometry=(await state()).cells;
  const originalWidth=await page.locator('#drawing-grid').evaluate(c=>c.width);
  for(const inspect of [false,true]){
   if(inspect)await click('#inspection-mode');
   await click('#collapse-drawing-input');await page.waitForTimeout(260);
   assert.equal(await page.locator('#collapse-drawing-input').getAttribute('aria-expanded'),'false');
   assert.ok(await page.locator('#drawing-grid').evaluate((c,w)=>c.width>w,originalWidth));
   assert.deepEqual(await cells(),savedCells);assert.deepEqual(await marks(),savedMarks);
   assert.deepEqual((await state()).cells,savedGeometry,'collapse preserves scale and pan');
   if(inspect)assert.equal(await page.locator('#generate-text').isDisabled(),true);
   // Exercise switching while collapsed without depending on hidden tabs.
   await page.locator('[data-tab="text-panel"]').evaluate(b=>b.click());await page.waitForTimeout(260);
   assert.equal(await page.locator('#collapse-input').getAttribute('aria-expanded'),'true');
   await click('[data-tab="drawing-panel"]');await page.waitForTimeout(260);
   assert.equal(await page.locator('#collapse-drawing-input').getAttribute('aria-expanded'),'false');
   await click('#collapse-drawing-input');await page.waitForTimeout(260);
   assert.deepEqual(await cells(),savedCells);assert.deepEqual(await marks(),savedMarks);
  }
  await click('#undo');assert.deepEqual(await marks(),[]);assert.deepEqual(await cells(),savedCells);
  await click('#redo');assert.deepEqual(await marks(),savedMarks);
  await page.setViewportSize({width:390,height:1000});
  await click('#collapse-drawing-input');await page.waitForTimeout(260);
  assert.equal(await page.locator('.input-panel').isVisible(),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await click('#collapse-drawing-input');await page.setViewportSize({width:1440,height:1100});await page.waitForTimeout(260);
  passed.push('繪製頁獨立收合／展開、窄視窗、檢查鎖定、草稿／標記／縮放平移與分類復原重做均保留');

  await fresh();await color('#ff0000');await touch(2,2);await color('#ffff00');
  let start=await point(2,0),end=await point(2,5);
  await page.mouse.move(start.x,start.y);await page.mouse.down({button:'right'});
  await page.mouse.move(end.x,end.y);await page.mouse.move(start.x,start.y);await page.mouse.up({button:'right'});
  const mixed=Array.from({length:6},(_,i)=>[16+i,i===2?'#ff0000':'#ffff00']);
  assert.deepEqual(await marks(),mixed);
  await click('#undo');assert.deepEqual(await marks(),[[18,'#ff0000']]);
  await click('#redo');assert.deepEqual(await marks(),mixed);
  await page.mouse.move(end.x,end.y);await page.mouse.down({button:'right'});
  await page.mouse.move(start.x,start.y);await page.mouse.move(end.x,end.y);await page.mouse.up({button:'right'});
  assert.deepEqual(await marks(),[]);await click('#undo');assert.deepEqual(await marks(),mixed);
  assert.ok((await cells()).every(v=>!v));
  passed.push('快速拖曳連續格、折返不重複、起點決定增刪、保留混色及整趟復原');

  await click('#fill-all');assert.deepEqual(await marks(),mixed);
  await click('#clear-all');assert.ok((await cells()).every(v=>!v));assert.deepEqual(await marks(),mixed);
  await click('#undo');assert.ok((await cells()).every(Boolean));assert.deepEqual(await marks(),mixed);
  await click('#clear-marks');assert.deepEqual(await marks(),[]);assert.ok((await cells()).every(Boolean));
  await click('#undo');assert.deepEqual(await marks(),mixed);
  passed.push('清除黑格／全部填黑保留標記，清除全部標記獨立可復原');

  await fresh();await touch(1,1,'left');await touch(2,2);await touch(3,3,'left');await touch(4,4);
  const twoBlack=await cells();await click('#inspection-mode');
  await click('#undo');assert.deepEqual(await marks(),[[18,'#ffff00']]);assert.deepEqual(await cells(),twoBlack);
  assert.equal(await page.locator('#undo').isDisabled(),true);assert.match(await page.locator('#undo').getAttribute('title'),/退出檢查模式/);
  await page.locator('#undo').evaluate(b=>b.onclick());assert.deepEqual(await cells(),twoBlack);
  await click('#redo');assert.deepEqual(await marks(),[[18,'#ffff00'],[36,'#ffff00']]);
  await click('#undo');await click('#inspection-mode');await click('#undo');
  const oneBlack=await cells();assert.equal(oneBlack.filter(Boolean).length,1);
  await click('#inspection-mode');await click('#undo');assert.deepEqual(await marks(),[]);assert.deepEqual(await cells(),oneBlack);
  await click('#redo');assert.deepEqual(await marks(),[[18,'#ffff00']]);
  assert.equal(await page.locator('#redo').isDisabled(),true);
  await page.locator('#redo').evaluate(b=>b.onclick());assert.deepEqual(await cells(),oneBlack);
  await color('#00aaff');await click('#toggle-marks');assert.deepEqual(await marks(),[]);await click('#toggle-marks');
  await click('#inspection-mode');await click('#redo');assert.deepEqual(await cells(),twoBlack);
  await click('#inspection-mode');await click('#redo');assert.deepEqual(await marks(),[[18,'#ffff00'],[36,'#ffff00']]);
  await click('#clear-marks');assert.deepEqual(await cells(),twoBlack);assert.deepEqual(await marks(),[]);
  await click('#undo');assert.equal((await marks()).length,2);
  await touch(5,5);assert.equal(await page.locator('#redo').isDisabled(),true,'new marker edit clears redo');
  assert.equal((await marks()).find(m=>m[0]===45)[1],'#00aaff');
  for(const id of ['clear-all','fill-all','create-drawing','load-current','generate-text'])await page.locator('#'+id).evaluate(b=>b.onclick());
  assert.deepEqual(await cells(),twoBlack);
  passed.push('檢查模式可增刪／清空標記；復原重做停在組織紀錄，強制呼叫亦不改組織');

  await fresh();await touch(2,2);await click('#undo');
  await page.locator('#clear-marks').evaluate(b=>b.onclick());
  await color('#ff0000');await click('#toggle-marks');await click('#toggle-marks');
  assert.equal(await page.locator('#redo').isEnabled(),true,'no-op/view settings preserve redo');
  await click('#redo');assert.deepEqual(await marks(),[[18,'#ffff00']]);
  // Existing filled cell painted again must not hide the preceding marker undo.
  await touch(1,1,'left');await touch(3,3);await touch(1,1,'left');
  await click('#inspection-mode');await click('#undo');assert.deepEqual(await marks(),[[18,'#ffff00']]);
  // Changing the blocked-history message must not move the grid during a stroke.
  start=await point(5,0);end=await point(5,2);
  const beforeStroke=await page.locator('#drawing-grid').boundingBox();
  await page.mouse.move(start.x,start.y);await page.mouse.down({button:'right'});
  assert.deepEqual(await page.locator('#drawing-grid').boundingBox(),beforeStroke,'history hint must not shift the canvas');
  await page.mouse.move(end.x,end.y);await page.mouse.up({button:'right'});
  assert.deepEqual(await marks(),[[18,'#ffff00'],[40,'#ff0000'],[41,'#ff0000'],[42,'#ff0000']]);
  await click('#undo');assert.deepEqual(await marks(),[[18,'#ffff00']]);
  passed.push('無變更操作、選色與隱藏顯示不新增歷史；新編輯清除重做');

  // Overlays remain inside their cells, even above the inspection crosshair.
  const alignment=async()=>{
   const rendered=await state();assert.ok(rendered.marks.length);
   for(const mark of rendered.marks){
    assert.ok(mark.cell>=0,'border centered on a rendered cell');
    const cell=rendered.cells[mark.cell],w=mark.width;
    assert.ok(Math.abs(mark.rect[0]-cell.rect[0]-w/2)<1e-6);
    assert.ok(Math.abs(mark.rect[1]-cell.rect[1]-w/2)<1e-6);
    assert.ok(Math.abs(mark.rect[2]+w-cell.rect[2])<1e-6);
   }
  };
  start=await point(2,2);await page.mouse.move(start.x,start.y);await page.mouse.wheel(0,-100);await page.waitForTimeout(100);await alignment();
  await page.mouse.down();await page.mouse.move(start.x+25,start.y-20,{steps:4});await page.mouse.up();await alignment();
  await click('#drawing-fit');await alignment();
  await page.setViewportSize({width:1250,height:1000});await page.waitForTimeout(180);await click('#drawing-fit');await alignment();
  assert.equal((await cells()).filter(Boolean).length,1);
  await color('#ff0000');await touch(4,3);await color('#00aaff');await touch(4,4);
  await page.mouse.move((await point(4,3)).x,(await point(4,3)).y);
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await page.screenshot({path:path.join(root,'.verification/reminder-marks.png'),fullPage:true});
  passed.push('粗框與十字提示疊合、縮放／平移／調整視窗後對齊');

  await page.setViewportSize({width:1440,height:1100});await fresh();
  // Shift + right button must mark, never invoke the organization line tool.
  await touch(1,1,'left');await page.keyboard.down('Shift');await touch(4,4);await page.keyboard.up('Shift');
  assert.equal((await cells()).filter(Boolean).length,1);assert.deepEqual(await marks(),[[36,'#ffff00']]);
  start=await point(2,0);end=await point(2,2);
  await page.mouse.move(start.x,start.y);await page.mouse.down({button:'right'});await page.mouse.move(end.x,end.y);
  await page.locator('#drawing-grid').dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up({button:'right'});
  const cancelled=await marks();await touch(5,5);await click('#undo');assert.deepEqual(await marks(),cancelled);
  await click('#undo');assert.deepEqual(await marks(),[[36,'#ffff00']]);
  start=await point(3,0);end=await point(3,2);
  await page.mouse.move(start.x,start.y);await page.mouse.down({button:'right'});await page.mouse.move(end.x,end.y);
  await page.locator('#inspection-mode').evaluate(b=>b.onclick());await page.mouse.up({button:'right'});
  await click('#undo');assert.deepEqual(await marks(),[[36,'#ffff00']]);
  await click('[data-tab="text-panel"]');await click('[data-tab="drawing-panel"]');
  assert.equal(await page.locator('#inspection-mode').getAttribute('aria-pressed'),'true');assert.deepEqual(await marks(),[[36,'#ffff00']]);
  passed.push('Shift 右鍵不畫組織線，取消拖曳／切模式／切頁保留標記且結束手勢');

  await fresh();await touch(1,2,'left');await touch(3,4,'left');await touch(1,5,'left');
  await touch(0,0);await touch(7,7);await color('#ff0000');await touch(1,2);
  const draft=await cells(),draftMarks=await marks();
  const expected=[[1,0,0,1],[0,0,0,0],[0,0,1,0]];
  const exportBytes=async()=>{
   const pending=page.waitForEvent('download');await click('#xlsx-actual');return fs.readFile(await (await pending).path());
  };
  for(const mode of ['straight','pattern']){
   await page.locator(`[name="thread-mode"][value="${mode}"]`).check();await click('#generate-text');await idle();
   assert.deepEqual(await formal(),expected,'markers outside black bounds do not affect crop');
   const bytes=await exportBytes(),zip=await JSZip.loadAsync(bytes);
   assert.match(await zip.file('xl/worksheets/sheet1.xml').async('text'),/A1:D3/);
   await click('[data-tab="drawing-panel"]');assert.deepEqual(await cells(),draft);assert.deepEqual(await marks(),draftMarks);
   await click('#clear-marks');await click('#generate-text');await idle();
   assert.deepEqual(await exportBytes(),bytes,'XLSX is identical without markers');
   await click('[data-tab="drawing-panel"]');await click('#undo');assert.deepEqual(await marks(),draftMarks);
  }
  await click('#load-current');assert.deepEqual(await marks(),[]);
  assert.equal(await page.locator('#undo').isDisabled(),true);assert.equal(await page.locator('#redo').isDisabled(),true);
  await touch(1,1,'right',4);await fresh();assert.deepEqual(await marks(),[]);
  assert.equal(await page.locator('#undo').isDisabled(),true);
  await touch(1,1);await page.reload();await click('[data-tab="drawing-panel"]');assert.deepEqual(await marks(),[]);
  passed.push('生成保留原草稿標記，順穿／花穿與 XLSX 不帶標記，建立／載入／重開清除');
  assert.deepEqual(errors,[]);
  const report={date:new Date().toISOString(),browser:await browser.version(),passed};
  await fs.writeFile(path.join(root,'.verification/marks-report.json'),JSON.stringify(report,null,2));
  console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
