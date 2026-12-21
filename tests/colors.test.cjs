'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const bundled=path.resolve(path.dirname(process.execPath),'..','node_modules');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||bundled,'playwright'));
const key='weave.markColorHistory.v1';
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1100}});
 const page=await context.newPage(),passed=[],errors=[];
 const url=pathToFileURL(path.join(root,'index.html')).href;
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.addInitScript(()=>{
   const original=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=original.apply(this,args);if(this.id!=='drawing-grid'||!ctx||ctx.__colorTest)return ctx;
    ctx.__colorTest=true;const canvas=this,clear=ctx.clearRect,fill=ctx.fillRect,stroke=ctx.strokeRect;
    ctx.clearRect=function(...a){canvas.__cells=[];canvas.__marks=[];return clear.apply(this,a)};
    ctx.fillRect=function(...a){if(this.fillStyle==='#ffffff'||this.fillStyle==='#1f2b3b')canvas.__cells.push({rect:a,color:this.fillStyle});return fill.apply(this,a)};
    ctx.strokeRect=function(...a){if(this.strokeStyle!=='#c3cad2')canvas.__marks.push({rect:a,color:this.strokeStyle});return stroke.apply(this,a)};
    return ctx;
   };
  });
  const click=s=>page.locator(s).click();
  const open=()=>click('#custom-mark-color');
  const history=()=>page.locator('#mark-color-history button').evaluateAll(bs=>bs.map(b=>b.dataset.color));
  const selected=()=>page.locator('#mark-color').inputValue().then(s=>s.toLowerCase());
  const close=()=>click('#mark-color-label');
  const choose=async color=>{await open();await page.locator('#mark-color').fill(color);await close()};
  const marks=()=>page.locator('#drawing-grid').evaluate(c=>c.__marks);
  const cells=()=>page.locator('#drawing-grid').evaluate(c=>c.__cells);
  const touch=async (i,avoidPicker=false)=>{
   await page.locator('#drawing-grid').scrollIntoViewIfNeeded();
   const p=await page.locator('#drawing-grid').evaluate((c,{i,avoidPicker})=>{
    const b=c.getBoundingClientRect();
    // The taller Excel controls can leave the fixed color picker over a lower cell.
    // This scenario requires a right click outside the picker, on a visible canvas cell.
    for(let j=i;j<c.__cells.length;j++){
     const r=c.__cells[j].rect,p={x:b.x+r[0]+r[2]/2,y:b.y+r[1]+r[3]/2};
     if(!avoidPicker||document.elementFromPoint(p.x,p.y)===c)return p;
    }
    throw Error('No visible canvas cell outside color picker');
   },{i,avoidPicker});
   await page.mouse.click(p.x,p.y,{button:'right'});
  };
  await page.goto(url);await click('[data-tab="drawing-panel"]');
  assert.equal(await selected(),'#ffff00');
  const presets=['#ffff00','#ff0000','#00aaff','#00ff00'];
  assert.deepEqual(await page.locator('#mark-presets button').evaluateAll(bs=>bs.map(b=>b.dataset.color)),presets);
  for(const color of presets){await click(`#mark-presets [data-color="${color}"]`);assert.equal(await selected(),color);assert.equal(await page.locator('#mark-presets [aria-pressed="true"]').count(),1)}
  await open();assert.deepEqual(await history(),[]);await close();
  passed.push('固定四色、預設黃色、單擊選取與選取提示；固定色不入歷史');

  await open();await page.locator('#mark-color').fill('#A12345');await page.locator('#mark-color').fill('#B23456');
  assert.equal(await selected(),'#b23456');assert.deepEqual(await history(),[]);
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),null);
  await close();assert.equal(await page.locator('#mark-color-panel').isHidden(),true);
  await open();assert.deepEqual(await history(),['#b23456']);await page.locator('#mark-color').fill('#b23456');await close();
  for(let i=1;i<=9;i++)await choose('#12340'+i);
  await open();assert.deepEqual(await history(),Array.from({length:8},(_,i)=>'#12340'+(9-i)));
  await click('#mark-color-history [data-color="#123404"]');assert.equal(await selected(),'#123404');assert.equal(await page.locator('#mark-color-panel').isHidden(),true);
  await open();assert.deepEqual(await history(),['#123404','#123409','#123408','#123407','#123406','#123405','#123403','#123402']);
  await page.locator('#mark-color').fill('#FF0000');await close();await open();assert.equal((await history()).includes('#ff0000'),false);
  await close();passed.push('點外完成只記最終色、大小寫去重、最近八色與重用移至最前');

  await open();const before=await page.locator('#drawing-grid').boundingBox();
  const box=await page.locator('#mark-color-sv').boundingBox();
  await page.mouse.move(box.x+30,box.y+25);await page.mouse.down();await page.mouse.move(box.x+150,box.y+55,{steps:4});await page.mouse.up();
  const dragged=await selected();assert.notEqual(dragged,'#ff0000');
  assert.deepEqual(await page.locator('#drawing-grid').boundingBox(),before);
  assert.equal((await history()).includes(dragged),false);
  await page.locator('#mark-color-hue').focus();await page.keyboard.press('ArrowRight');const adjusted=await selected();assert.notEqual(adjusted,dragged);
  await page.keyboard.press('Escape');await open();assert.equal((await history())[0],adjusted);
  await page.locator('#mark-color').fill('bad');assert.equal(await page.locator('#mark-color').getAttribute('aria-invalid'),'true');
  await close();assert.equal(await selected(),adjusted);
  await open();await page.locator('#mark-color').fill('#ABCDEF');await click('[data-tab="text-panel"]');
  await click('[data-tab="drawing-panel"]');await open();assert.equal((await history())[0],'#abcdef');await close();
  passed.push('拖曳調色與鍵盤調色、Esc／切頁完成、無效色碼保留有效顏色且畫布不位移');

  await click('#create-drawing');await click('#mark-presets [data-color="#ffff00"]');await touch(13);
  const yellow=await marks(),organization=await cells();await click('#undo');
  await choose('#654321');assert.equal(await page.locator('#redo').isEnabled(),true);await click('#redo');assert.deepEqual(await marks(),yellow);
  await click('#inspection-mode');await choose('#abcdef');assert.deepEqual(await marks(),yellow);assert.deepEqual(await cells(),organization);
  await open();await page.locator('#mark-color').fill('#112233');await touch(14,true);
  assert.equal(await page.locator('#mark-color-panel').isHidden(),true);assert.deepEqual((await marks()).map(m=>m.color),['#ffff00','#112233']);
  await click('#undo');assert.deepEqual(await marks(),yellow);assert.deepEqual(await cells(),organization);
  await click('#redo');assert.equal((await marks())[1].color,'#112233');
  passed.push('檢查模式可選色、外部右鍵即使用新色；不改舊標記／組織／復原或重做');

  await open();const remembered=await history();await close();await page.reload();await click('[data-tab="drawing-panel"]');
  assert.equal(await selected(),'#ffff00');assert.deepEqual(await marks(),[]);await open();assert.deepEqual(await history(),remembered);await close();
  const reopened=await context.newPage();await reopened.goto(url);await reopened.locator('[data-tab="drawing-panel"]').click();await reopened.locator('#custom-mark-color').click();
  assert.deepEqual(await reopened.locator('#mark-color-history button').evaluateAll(bs=>bs.map(b=>b.dataset.color)),remembered);await reopened.close();
  passed.push('同瀏覽器重新整理／新頁保留歷史，草稿標記不保存，預設仍為黃色');

  await open();await page.screenshot({path:path.join(root,'.verification/mark-colors.png'),fullPage:true});
  await page.setViewportSize({width:390,height:760});await page.locator('#custom-mark-color').scrollIntoViewIfNeeded();
  const mobile=await page.locator('#mark-color-panel').boundingBox();assert.ok(mobile.x>=0&&mobile.x+mobile.width<=390&&mobile.y>=0&&mobile.y+mobile.height<=760);
  await page.screenshot({path:path.join(root,'.verification/mark-colors-narrow.png'),fullPage:true});await close();
  passed.push('桌面／窄視窗面板與色票顯示，選色不推移畫布');

  for(const saved of ['broken',JSON.stringify({color:'#123456'}),JSON.stringify(['#ABCDEF','#abcdef','#FFFF00','no',null,123,'#010203'])]){
   await page.evaluate(({key,saved})=>localStorage.setItem(key,saved),{key,saved});await page.reload();await click('[data-tab="drawing-panel"]');await open();
   assert.deepEqual(await history(),saved.startsWith('[')?['#abcdef','#010203']:[]);await close();
  }
  const blocked=await browser.newContext();await blocked.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError')}}));
  const denied=await blocked.newPage();denied.on('pageerror',e=>errors.push(e.message));await denied.goto(url);await denied.locator('[data-tab="drawing-panel"]').click();
  await denied.locator('#custom-mark-color').click();await denied.locator('#mark-color').fill('#abcdef');await denied.locator('#mark-color-label').click();
  await denied.locator('#custom-mark-color').click();assert.equal(await denied.locator('#mark-color-history button').count(),1);await blocked.close();
  passed.push('損壞歷史／不合法資料過濾，瀏覽器拒絕儲存時仍可在本頁選用歷史色');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/colors-report.json'),JSON.stringify({date:new Date().toISOString(),browser:await browser.version(),passed},null,2));
  console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
