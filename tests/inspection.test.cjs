'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const bundled = path.resolve(path.dirname(process.execPath), '..', 'node_modules');
const {chromium} = require(path.join(process.env.WEAVE_TEST_PACKAGES || bundled, 'playwright'));

async function main() {
 const browser = await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page = await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 try {
  // Observe actual canvas drawing without exposing the application's private state.
  await page.addInitScript(()=>{
   const getContext=HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext=function(...args){
    const ctx=getContext.apply(this,args);
    if(this.id==='drawing-grid'&&ctx&&!ctx.__observed){
     ctx.__observed=true;const canvas=this,clear=ctx.clearRect,fill=ctx.fillRect;
     ctx.clearRect=function(...a){canvas.__fills=[];return clear.apply(this,a)};
     ctx.fillRect=function(...a){canvas.__fills.push({color:this.fillStyle,rect:a});return fill.apply(this,a)};
    }
    return ctx;
   };
  });
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  await page.locator('#source').fill('1\n2\n1.2');
  await page.locator('#draw').click();
  await page.waitForFunction(()=>document.querySelector('#summary').innerText.includes('2 經'));
  const formal=await page.locator('#chart').evaluate(c=>c.toDataURL());
  const source=await page.locator('#source').inputValue();
  await page.locator('[data-tab="drawing-panel"]').click();
  await page.locator('#warp-count').fill('8');await page.locator('#weft-count').fill('8');
  await page.locator('#create-drawing').click();await page.locator('#drawing-fit').click();
  await page.locator('#drawing-grid').scrollIntoViewIfNeeded();
  const snapshot=()=>page.evaluate(()=>{
   const fills=document.querySelector('#drawing-grid').__fills;
   return {cells:fills.filter(f=>f.color==='#ffffff'||f.color==='#1f2b3b'),width:document.querySelector('#warp-count').value,height:document.querySelector('#weft-count').value};
  });
  const cellPoint=async(r,c)=>page.locator('#drawing-grid').evaluate((canvas,{r,c})=>{
   const cells=canvas.__fills.filter(f=>f.color==='#ffffff'||f.color==='#1f2b3b');
   const {rect}=cells[r*8+c],box=canvas.getBoundingClientRect();
   return {x:box.x+rect[0]+rect[2]/2,y:box.y+rect[1]+rect[3]/2};
  },{r,c});
  let point=await cellPoint(1,1);
  await page.mouse.click(point.x,point.y);
  const painted=await snapshot();
  await page.locator('#clear-all').click();await page.locator('#undo').click();
  assert.deepEqual(await snapshot(),painted);
  // Both stacks exist before inspection; neither may be consumed by a blocked action.
  await page.locator('#inspection-mode').click();
  const locked=['#warp-count','#weft-count','#create-drawing','#load-current','#undo','#redo','#clear-all','#fill-all','#generate-text','[data-mode="toggle"]','[data-mode="paint"]','[data-mode="erase"]','[name="thread-mode"][value="straight"]','[name="thread-mode"][value="pattern"]'];
  for(const id of locked)assert.equal(await page.locator(id).isDisabled(),true,id);
  await page.evaluate(()=>{
   for(const id of ['create-drawing','load-current','undo','redo','clear-all','fill-all','generate-text'])document.getElementById(id).onclick();
   document.querySelector('.draw-tools').onclick({target:document.querySelector('[data-mode="paint"]')});
  });
  point=await cellPoint(1,1);
  await page.keyboard.down('Shift');await page.mouse.click(point.x,point.y);await page.keyboard.up('Shift');
  assert.deepEqual(await snapshot(),painted);
  assert.equal(await page.locator('#source').inputValue(),source);
  assert.equal(await page.locator('#chart').evaluate(c=>c.toDataURL()),formal);
  // Row and column spans must cover the whole grid without doubling the intersection.
  for(const [r,c] of [[0,0],[1,1],[7,7]]){
   point=await cellPoint(r,c);await page.mouse.move(point.x,point.y);
   const overlay=await page.locator('#drawing-grid').evaluate(canvas=>canvas.__fills.filter(f=>f.color.startsWith('rgba')));
   const {cells}=await snapshot(),s=cells[0].rect[2],left=cells[0].rect[0],bottom=cells[0].rect[1]+s;
   assert.deepEqual(overlay.map(f=>f.rect),[[left,bottom-(r+1)*s,8*s,s],[left+c*s,bottom-8*s,s,(7-r)*s],[left+c*s,bottom-r*s,s,r*s]]);
  }
  await page.screenshot({path:path.join(root,'.verification/inspection-mode.png'),fullPage:true});
  await page.mouse.move(0,0);
  assert.equal(await page.locator('#drawing-grid').evaluate(c=>c.__fills.filter(f=>f.color.startsWith('rgba')).length),0);
  // The cursor remains aligned after zoom and left-button pan.
  point=await cellPoint(1,1);await page.mouse.move(point.x,point.y);await page.mouse.wheel(0,-100);await page.waitForTimeout(100);
  let cells=(await snapshot()).cells;let s=cells[0].rect[2];
  let box=await page.locator('#drawing-grid').boundingBox();
  let row=Math.floor((cells[0].rect[1]+s-(point.y-box.y))/s),col=Math.floor((point.x-box.x-cells[0].rect[0])/s);
  let overlay=await page.locator('#drawing-grid').evaluate(c=>c.__fills.filter(f=>f.color.startsWith('rgba')));
  assert.ok(Math.abs(overlay[0].rect[1]-(cells[0].rect[1]+s-(row+1)*s))<1e-8);assert.ok(Math.abs(overlay[1].rect[0]-(cells[0].rect[0]+col*s))<1e-8);
  const beforePan=cells[0].rect;
  await page.mouse.down();await page.mouse.move(point.x+30,point.y-20,{steps:4});await page.mouse.up();
  cells=(await snapshot()).cells;
  assert.ok(Math.abs(cells[0].rect[0]-(beforePan[0]+30))<1e-8);assert.ok(Math.abs(cells[0].rect[1]-(beforePan[1]-20))<1e-8);
  assert.deepEqual(cells.map(f=>f.color),painted.cells.map(f=>f.color));
  await page.locator('#drawing-fit').click();assert.deepEqual(await snapshot(),painted);
  await page.locator('[data-tab="text-panel"]').click();await page.locator('[data-tab="drawing-panel"]').click();
  assert.equal(await page.locator('#inspection-mode').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('#drawing-grid').evaluate(c=>c.__fills.filter(f=>f.color.startsWith('rgba')).length),0);
  await page.locator('#inspection-mode').click();
  assert.equal(await page.locator('#undo').isEnabled(),true);assert.equal(await page.locator('#redo').isEnabled(),true);
  await page.locator('#redo').click();assert.ok((await snapshot()).cells.every(f=>f.color==='#ffffff'));
  await page.locator('#undo').click();assert.deepEqual(await snapshot(),painted);
  // Existing editing gestures, preview cancellation and automatic extension still work.
  await page.locator('[data-mode="erase"]').click();await page.locator('#drawing-grid').scrollIntoViewIfNeeded();point=await cellPoint(1,1);await page.mouse.click(point.x,point.y);
  assert.ok((await snapshot()).cells.every(f=>f.color==='#ffffff'));
  await page.locator('[data-mode="paint"]').click();await page.locator('#drawing-grid').scrollIntoViewIfNeeded();point=await cellPoint(1,1);await page.mouse.click(point.x,point.y);
  let end=await cellPoint(3,3);await page.keyboard.down('Shift');await page.mouse.move(end.x,end.y);
  assert.ok(await page.locator('#drawing-grid').evaluate(c=>c.__fills.some(f=>f.color.startsWith('rgba'))));
  await page.locator('#inspection-mode').click();await page.keyboard.up('Shift');
  assert.equal(await page.locator('#drawing-grid').evaluate(c=>c.__fills.filter(f=>f.color.startsWith('rgba')).length),0);
  await page.locator('#inspection-mode').click();await page.mouse.move(end.x,end.y);
  assert.equal((await snapshot()).cells.filter(f=>f.color==='#1f2b3b').length,1);
  await page.keyboard.down('Shift');await page.mouse.click(end.x,end.y);await page.keyboard.up('Shift');
  assert.equal((await snapshot()).cells.filter(f=>f.color==='#1f2b3b').length,2,'old line anchor was cleared');
  point=await cellPoint(7,7);await page.mouse.click(point.x,point.y);
  assert.equal(await page.locator('#warp-count').inputValue(),'24');assert.equal(await page.locator('#weft-count').inputValue(),'24');
  assert.deepEqual(errors,[]);
  const result={passed:['檢查鎖定組織修改入口及正式結果','十字提示角落／中間／離開畫布','縮放、左鍵平移與適合畫面','切頁保留模式並清除提示','復原／重做紀錄保留','退出後清除工具、畫線起點清除與自動增格'],browser:await browser.version()};
  await fs.writeFile(path.join(root,'.verification/inspection-report.json'),JSON.stringify(result,null,2));
  console.log(result.passed.join('\n'));
 } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
