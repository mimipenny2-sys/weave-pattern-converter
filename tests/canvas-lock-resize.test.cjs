'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '../node_modules');
const {chromium} = require(path.join(packages, 'playwright'));

async function main(){
 const browser = await chromium.launch({
  executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless:true
 });
 try{
  const page = await browser.newPage({offline:true,viewport:{width:1440,height:1000}});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>dialog.accept());
  await page.addInitScript(()=>{
   const fill = CanvasRenderingContext2D.prototype.fillRect;
   const clear = CanvasRenderingContext2D.prototype.clearRect;
   CanvasRenderingContext2D.prototype.clearRect = function(...args){
    if(this.canvas.id==='drawing-grid')this.canvas.organizationRects=[];
    return clear.apply(this,args);
   };
   CanvasRenderingContext2D.prototype.fillRect = function(...args){
    if(this.canvas.id==='drawing-grid'&&['#ffffff','#1f2b3b'].includes(this.fillStyle)){
     this.canvas.organizationRects.push({color:this.fillStyle,rect:args});
    }
    return fill.apply(this,args);
   };
  });
  const loc = selector=>page.locator(selector);
  const canvas = loc('#drawing-grid');
  const viewport = loc('.drawing-wrap');
  const lock = loc('#canvas-lock');
  const resize = loc('#drawing-resize');
  const fit = ()=>loc('#drawing-fit').click();
  const drawingTab = ()=>loc('[data-tab="drawing-panel"]').click();
  const dirty = expected=>page.waitForFunction(expected=>!document.querySelector('#project-dirty').hidden===expected,expected);
  const dimensions = ()=>page.evaluate(()=>['warp-count','weft-count'].map(id=>Number(document.getElementById(id).value)));
  const sizeInputs = async (width,height)=>{
   await loc('#warp-count').fill(String(width));
   await loc('#weft-count').fill(String(height));
  };
  const layout = async ()=>{
   const {width,height} = await viewport.boundingBox();
   return [width,height];
  };
  const waitForRedraw = ()=>page.waitForFunction(()=>{
   const c=document.querySelector('#drawing-grid');
   return c.width===c.clientWidth&&c.height===c.clientHeight&&c.organizationRects?.length>0;
  });
  const rects = ()=>canvas.evaluate(c=>c.organizationRects);
  async function point(index){
   await canvas.scrollIntoViewIfNeeded();
   const box = await canvas.boundingBox();
   const {rect:[x,y,w,h]} = (await rects()).at(index);
   return [box.x+x+w/2,box.y+y+h/2];
  }
  async function save(){
   const [download] = await Promise.all([page.waitForEvent('download'),loc('#save-project').click()]);
   return JSON.parse(await fs.readFile(await download.path(),'utf8'));
  }
  async function open(project){
   await loc('#project-file').setInputFiles({
    name:'驗收.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))
   });
   await page.waitForFunction(()=>document.querySelector('#project-save-status').textContent.includes('已開啟專案'));
   if(!await canvas.isVisible())await drawingTab();
  }

  await require('./project-file-fixture.cjs')(page);
  await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  await drawingTab();
  await sizeInputs(8,8);
  await loc('#create-drawing').click();
  await waitForRedraw();
  assert.equal(await lock.getAttribute('aria-pressed'),'false');
  await save();
  await dirty(false);
  await lock.click();
  await dirty(true);
  const [x,y] = await point(-1);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+60,y-55,{steps:4});
  await page.mouse.up();
  assert.deepEqual(await dimensions(),[8,8]);
  const filledEdge = await save();
  assert.equal(filledEdge.drawing.rows[7],'00000001');
  assert.equal(filledEdge.drawing.rows.join('').replaceAll('0',''),'1');
  assert.equal(filledEdge.drawing.settings.canvasLocked,true);

  const [firstX,firstY] = await point(0);
  await page.mouse.click(firstX,firstY);
  await page.keyboard.down('Shift');
  await page.mouse.click(x,y);
  await page.keyboard.up('Shift');
  assert.deepEqual(await dimensions(),[8,8]);
  await page.mouse.click(firstX,firstY,{button:'right'});

  await sizeInputs(9,10);
  await loc('#create-drawing').click();
  assert.deepEqual(await dimensions(),[9,10]);
  assert.equal(await lock.getAttribute('aria-pressed'),'true');
  await loc('#undo').click();
  assert.deepEqual(await dimensions(),[8,8]);
  await loc('#redo').click();
  assert.deepEqual(await dimensions(),[9,10]);
  await fit();
  const locked = await save();
  assert.deepEqual(locked.drawing.rows.slice(0,8),Array.from({length:8},(_,row)=>'0'.repeat(row)+'1'+'0'.repeat(8-row)));
  assert.deepEqual(locked.drawing.marks,[{row:0,column:0,color:'#ffff00'}]);
  await lock.click();
  await dirty(true);
  await loc('[data-mode="paint"]').click();
  await page.mouse.click(...await point(-1));
  assert.deepEqual(await dimensions(),[25,26]);
  await loc('#undo').click();
  assert.deepEqual(await dimensions(),[9,10]);
  await open(locked);
  await waitForRedraw();
  assert.equal(await lock.getAttribute('aria-pressed'),'true');
  await dirty(false);

  await fit();
  const before = await layout();
  const expected = (await rects()).find(item=>item.color==='#1f2b3b').rect;
  await resize.scrollIntoViewIfNeeded();
  const grip = await resize.boundingBox();
  await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
  await page.mouse.down();
  await page.mouse.move(grip.x+grip.width/2-90,grip.y+grip.height/2-60,{steps:5});
  await page.mouse.up();
  await waitForRedraw();
  assert.deepEqual(await layout(),[before[0]-90,before[1]-60]);
  assert.deepEqual((await rects()).find(item=>item.color==='#1f2b3b').rect,expected);
  await resize.press('ArrowRight');
  await resize.press('ArrowDown');
  await waitForRedraw();
  assert.deepEqual(await layout(),[before[0]-70,before[1]-40]);
  await dirty(false);
  assert.deepEqual(await save(),locked);

  const [px,py] = await point(26);
  await page.mouse.move(px,py);
  await page.mouse.wheel(0,-100);
  await page.waitForFunction(previous=>document.querySelector('#drawing-grid').organizationRects.some(item=>item.color==='#1f2b3b'&&item.rect[2]>previous),expected[2]);
  const zoomed=(await rects()).find(item=>item.color==='#1f2b3b').rect;
  await page.mouse.down({button:'middle'});
  await page.mouse.move(px+17,py-11,{steps:4});
  await page.mouse.up({button:'middle'});
  const panned=(await rects()).find(item=>item.color==='#1f2b3b').rect;
  assert.ok(Math.abs(panned[0]-zoomed[0]-17)<.01);
  assert.ok(Math.abs(panned[1]-zoomed[1]+11)<.01);

  await page.reload();
  await drawingTab();
  await waitForRedraw();
  assert.deepEqual(await layout(),before);
  await page.setViewportSize({width:700,height:800});
  await waitForRedraw();
  assert.equal((await layout())[1],384);
  await resize.press('ArrowLeft');
  await resize.press('ArrowUp');
  await waitForRedraw();
  assert.equal((await layout())[1],364);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth),true);

  const legacy=structuredClone(locked);
  delete legacy.drawing.settings.canvasLocked;
  await open(locked);
  assert.equal(await lock.getAttribute('aria-pressed'),'true');
  await open(legacy);
  assert.equal(await lock.getAttribute('aria-pressed'),'false');
  await dirty(false);
  assert.deepEqual(await save(),{...legacy,drawing:{...legacy.drawing,settings:{...legacy.drawing.settings,canvasLocked:false}}});
  assert.deepEqual(errors,[]);
  console.log('畫布鎖定、滑鼠與 Shift 邊界、手動尺寸與歷史、JSON 往返、拖曳與鍵盤調整、視圖穩定及響應式重設通過。');
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
