'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),{chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true}),p=await browser.newPage({viewport:{width:1440,height:1050},acceptDownloads:true}),passed=[],errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 try{
  await p.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(...args){const ctx=original.apply(this,args);if(this.id==='drawing-grid'&&ctx&&!ctx.uiObserved){ctx.uiObserved=true;const clear=ctx.clearRect,fill=ctx.fillRect,stroke=ctx.strokeRect;ctx.clearRect=function(...a){ctx.canvas.uiCells=[];ctx.canvas.uiMarks=[];return clear.apply(this,a)};ctx.fillRect=function(...a){if(['#1f2b3b','#ffffff'].includes(ctx.fillStyle))ctx.canvas.uiCells.push({rect:a,value:ctx.fillStyle==='#1f2b3b'?1:0});return fill.apply(this,a)};ctx.strokeRect=function(...a){if(ctx.strokeStyle!=='#c3cad2')ctx.canvas.uiMarks.push(ctx.strokeStyle);return stroke.apply(this,a)};}return ctx;};});
  await p.route('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',r=>r.fulfill({contentType:'application/javascript',path:path.join(packages,'jszip/dist/jszip.min.js')}));
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  await p.locator('#source').fill('1\n2');await p.locator('#threading').fill('1.2.1');await p.locator('#draw').click();await p.waitForFunction(()=>!document.querySelector('#draw').disabled);
  const downloading=p.waitForEvent('download');await p.locator('#xlsx-actual').click();const bytes=await fs.readFile(await (await downloading).path());
  await p.locator('[data-tab="drawing-panel"]').click();
  const state=()=>p.evaluate(()=>({values:document.querySelector('#drawing-grid').uiCells.map(c=>c.value),marks:document.querySelector('#drawing-grid').uiMarks,w:document.querySelector('#warp-count').value,h:document.querySelector('#weft-count').value,undo:document.querySelector('#undo').disabled,redo:document.querySelector('#redo').disabled,clearMarks:document.querySelector('#clear-marks').disabled,inspection:document.querySelector('#inspection-mode').getAttribute('aria-pressed')}));
  for(const id of ['warp-count','weft-count','create-drawing','load-current','excel-paste','choose-excel-file','excel-file','excel-sheets'])assert.equal(await p.locator('.input-panel #'+id).count(),1,id);
  assert.equal(await p.locator('#drawing-panel .excel-drawing-tools').count(),0);assert.equal(await p.locator('#drawing-panel .drawing-controls').count(),0);assert.equal(await p.locator('#warp-count').inputValue(),'12');assert.equal(await p.locator('#weft-count').inputValue(),'12');
  await p.locator('#warp-count').fill('4');await p.locator('#weft-count').fill('3');await p.locator('#create-drawing').click();assert.deepEqual((await state()).values,Array(12).fill(0));
  await p.locator('#load-current').click();assert.deepEqual((await state()).values,[1,0,1,0,1,0]);
  passed.push('left controls single instance; defaults, custom blank dimensions and load-current unchanged');
  // Browser-native copy/paste uses generated non-private HTML, never desktop Excel.
  // Native keyboard shortcuts are required here: dispatching a synthetic paste cannot prove button behavior.
  const fixture='<table><tr><td bgcolor=red></td><td bgcolor=white></td><td bgcolor=blue></td></tr><tr><td bgcolor=white></td><td bgcolor=yellow></td><td bgcolor=white></td></tr></table>';
  async function copyForKeyboard(html){
   await p.evaluate(html=>{document.getElementById('ui-copy-source')?.remove();const source=document.createElement('textarea');source.id='ui-copy-source';source.value='synthetic clipboard test';source.style.cssText='position:fixed;top:0;left:0;width:100px;height:30px';source.addEventListener('copy',event=>{event.preventDefault();if(html)event.clipboardData.setData('text/html',html);event.clipboardData.setData('text/plain','test only');});document.body.append(source);source.focus();source.select();},html);
   await p.keyboard.press('Control+c');await p.locator('#ui-copy-source').evaluate(el=>el.remove());
  }
  await p.evaluate(()=>{window.uiPasteEvents=[];document.getElementById('excel-paste').addEventListener('paste',event=>uiPasteEvents.push({trusted:event.isTrusted,html:event.clipboardData.types.includes('text/html')}));});
  async function keyboardPaste(html){await copyForKeyboard(html);const count=await p.evaluate(()=>uiPasteEvents.length);await p.locator('#excel-paste').click();assert.equal(await p.locator('#excel-paste').evaluate(el=>document.activeElement===el),true);await p.keyboard.press('Control+v');await p.waitForFunction(n=>uiPasteEvents.length===n+1,count);}
  await keyboardPaste(fixture);assert.deepEqual((await state()).values,[0,1,0,1,0,1]);assert.equal((await state()).undo,true);assert.deepEqual(await p.evaluate(()=>uiPasteEvents),[{trusted:true,html:true}]);
  assert.equal(await p.locator('#excel-paste').evaluate(el=>el.tagName),'BUTTON');assert.notEqual(await p.locator('#excel-paste').evaluate(el=>getComputedStyle(el).borderTopStyle),'dashed');
  passed.push('native focused button Ctrl+V fires trusted paste and imports generated HTML correctly (not desktop Excel)');
  async function mark(index){await p.locator('#drawing-grid').scrollIntoViewIfNeeded();const point=await p.locator('#drawing-grid').evaluate((canvas,index)=>{const b=canvas.getBoundingClientRect(),r=canvas.uiCells[index].rect;return{x:b.x+r[0]+r[2]/2,y:b.y+r[1]+r[3]/2};},index);await p.mouse.click(point.x,point.y,{button:'right'});}
  await p.locator('#fill-all').click();await mark(0);await mark(1);await p.locator('#undo').click();const withHistory=await state();assert.equal(withHistory.marks.length,1);assert.equal(withHistory.undo,false);assert.equal(withHistory.redo,false);
  await keyboardPaste('');assert.deepEqual(await state(),withHistory);assert.match(await p.locator('#drawing-error').innerText(),/填色資訊/);
  await p.locator('#inspection-mode').click();const locked=await state();assert.equal(await p.locator('#excel-paste').isDisabled(),true);await copyForKeyboard(fixture);await p.locator('#drawing-grid').focus();await p.keyboard.press('Control+v');assert.deepEqual(await state(),locked);assert.match(await p.locator('#drawing-error').innerText(),/退出檢查模式/);
  let chooserCount=0;p.on('filechooser',()=>chooserCount++);assert.equal(await p.locator('#choose-excel-file').isDisabled(),true);await p.locator('#choose-excel-file').evaluate(b=>b.onclick());assert.equal(chooserCount,0);assert.match(await p.locator('#drawing-error').innerText(),/退出檢查模式/);
  await p.locator('#excel-file').setInputFiles({name:'locked.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes});assert.deepEqual(await state(),locked);
  passed.push('failed native paste preserves marks and undo/redo; inspection blocks paste, file chooser and file change without exiting');
  await p.locator('#inspection-mode').click();
  const choose=p.waitForEvent('filechooser');await p.locator('#choose-excel-file').click();await (await choose).setFiles({name:'ui-input.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes});await p.waitForFunction(()=>document.querySelector('#excel-import-status').textContent.includes('已取代'));
  assert.deepEqual((await state()).values,[1,0,1,0,1,0]);assert.equal((await state()).w,'3');assert.equal((await state()).h,'2');assert.equal((await state()).marks.length,0);assert.equal((await state()).undo,true);
  passed.push('moved XLSX button opens chooser and imports actual downloaded workbook via existing reader');
  await p.locator('#fill-all').click();await mark(0);await mark(1);await p.locator('#undo').click();const stable=await state();
  async function collapseAndExpand(){const width=await p.locator('#drawing-grid').evaluate(c=>c.clientWidth);await p.locator('#collapse-drawing-input').click();await p.waitForFunction(w=>document.querySelector('#app-main').classList.contains('collapsed')&&document.querySelector('#drawing-grid').clientWidth>w,width);await p.waitForFunction(()=>{const c=document.querySelector('#drawing-grid');return Math.abs(c.width-c.clientWidth*devicePixelRatio)<2});assert.deepEqual(await state(),stable);await p.locator('#collapse-drawing-input').click();await p.waitForFunction(()=>!document.querySelector('#app-main').classList.contains('collapsed'));await p.waitForFunction(()=>{const c=document.querySelector('#drawing-grid');return Math.abs(c.width-c.clientWidth*devicePixelRatio)<2});assert.deepEqual(await state(),stable);}
  await collapseAndExpand();await p.locator('[data-tab="text-panel"]').click();await p.locator('[data-tab="drawing-panel"]').click();assert.deepEqual(await state(),stable);
  await p.locator('#redo').click();assert.equal((await state()).marks.length,2);await p.locator('#undo').click();assert.deepEqual(await state(),stable);
  await p.locator('#inspection-mode').click();const lockedSwitch=await state();await p.locator('[data-tab="text-panel"]').click();await p.locator('[data-tab="drawing-panel"]').click();assert.deepEqual(await state(),lockedSwitch);await p.locator('#inspection-mode').click();
  passed.push('collapse/expand resizes canvas; tabs preserve organization, marks, undo/redo and inspection mode');
  // Check responsive placement and control boundaries after clearing status-only errors.
  await keyboardPaste(fixture);
  for(const width of [1440,1100,760,390,320]){
   await p.setViewportSize({width,height:1050});await p.locator('#drawing-input-panel').scrollIntoViewIfNeeded();
   const layout=await p.evaluate(()=>{const panel=document.querySelector('.input-panel').getBoundingClientRect(),paste=document.querySelector('#excel-paste').getBoundingClientRect(),history=document.querySelector('#drawing-history-status');return {overflow:document.documentElement.scrollWidth>innerWidth+1,pasteInside:paste.left>=panel.left&&paste.right<=panel.right,historyEmptyHidden:!history.textContent&&getComputedStyle(history).display==='none',rightHasPasteHint:document.querySelector('#drawing-panel').textContent.includes('貼上保留選取範圍'),top:document.querySelector('#create-drawing').getBoundingClientRect().bottom,bottom:paste.top};});
   assert.equal(layout.overflow,false,'overflow '+width);assert.equal(layout.pasteInside,true);assert.equal(layout.historyEmptyHidden,true);assert.equal(layout.rightHasPasteHint,false);assert.ok(layout.bottom>layout.top);
   const boxes=await p.locator('#drawing-input-panel button:visible').evaluateAll(bs=>bs.map(b=>{const r=b.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}}));for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];assert.ok(a.x+a.w<=b.x+1||b.x+b.w<=a.x+1||a.y+a.h<=b.y+1||b.y+b.h<=a.y+1,'buttons overlap '+width);}
   if([1440,390].includes(width))await p.screenshot({path:path.join(root,'.verification','drawing-ui-'+width+'.png'),fullPage:true});
  }
  passed.push('1440/1100/760/390/320px: left control order, no overflow/overlap, empty reminder gap removed; screenshots saved');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/drawing-ui-report.json'),JSON.stringify({date:new Date().toISOString(),timezone:'Asia/Taipei',browser:await browser.version(),passed,limitations:'Native browser copy/paste used generated HTML. No real desktop Excel interaction. Existing XLSX loader served locally for test only.'},null,2));console.log('Drawing UI '+passed.length+' groups PASS');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
