'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath), '../node_modules');
const {chromium} = require(path.join(packages, 'playwright'));
const JSZip = require(path.join(packages, 'jszip'));
const ids = {front:'#simulation-front', back:'#simulation-back'};
const marks = [[1,1,0,1,1], [0,1,0,0,1], [0,0,1,0,0]];
const red='#bb2144', green='#229955', blue='#3355dd', yellow='#e4cc12', pink='#f589bb', cyan='#11bbbb';
const warp = [red, green, green, blue, red], weft = [yellow, pink, cyan];

async function pixels(page, selector) {
 return page.locator(selector).evaluate(canvas => {
  const view = canvas.testView, d = canvas.ownerDocument.defaultView.devicePixelRatio;
  const ctx = canvas.getContext('2d');
  return Array.from({length:view.rows}, (_,r) =>
   Array.from({length:view.cols}, (_,c) => {
    const x = Math.floor((view.x + (c + .5) * view.pitch) * d);
    const y = Math.floor((view.y + (r + .5) * view.cell) * d);
    return '#' + [...ctx.getImageData(x,y,1,1).data].slice(0,3).map(n=>n.toString(16).padStart(2,'0')).join('');
   }));
 });
}

function expected(side, w, f) {
 return side === 'front'
  ? [2,1,0].map(r => marks[r].map((mark,c) => mark ? w[c] : f[r]))
  : [0,1,2].map(r => marks[r].map((mark,c) => mark ? f[r] : w[c]));
}

async function main() {
 const browser = await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true});
 const context = await browser.newContext({viewport:{width:1440,height:1000}});
 const page = await context.newPage(), errors=[], checks=[];
 context.on('page', p=>p.on('pageerror', e=>errors.push(e.message)));
 page.on('dialog', dialog=>dialog.accept());
 const button = (side,mode) => page.locator('[data-simulation="'+side+'"][data-simulation-mode="'+mode+'"]');
 const select = (side,mode) => button(side,mode).click();
 const pressed = (side,mode) => button(side,mode).getAttribute('aria-pressed');
 const image = async (p,selector) => createHash('sha256').update(await p.locator(selector).evaluate(canvas=>canvas.toDataURL())).digest('hex');
 const axis = direction => page.locator('[data-yarn-axis="'+direction+'"]').click();
 const apply = () => page.locator('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
 const switchTab = name => page.locator('[data-tab="'+name+'-panel"]').click();
 async function add(code,count=1) {
  await page.locator('#yarn-add').click();
  const cell = page.locator('.yarn-row.active .yarn-cell').last();
  await cell.locator('[data-field=yarnCode]').fill(code);
  await cell.locator('[data-field=count]').fill(String(count));
 }
 async function color(code,value) {
  await page.locator('.yarn-row.active [data-yarn-color="'+code+'"]').evaluate((input,value)=>{
   input.value=value;
   input.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
 }
 async function generate(p=page) {
  await p.locator('#source').fill('1.2\n2\n3');
  await p.locator('#threading').fill('1.2.3.1.2');
  await p.locator('#draw').click();
  await p.waitForFunction(()=>document.getElementById('summary').textContent.includes('5 經')&&!document.getElementById('draw').disabled);
 }
 async function openDetail(side) {
  const [popup] = await Promise.all([page.waitForEvent('popup'),page.locator('[data-detail="'+side+'"]').click()]);
  await popup.locator('canvas').waitFor();
  await popup.waitForFunction(()=>!!document.querySelector('canvas').testView?.data);
  return popup;
 }
 try {
  await page.goto(pathToFileURL(path.join(root,'index.html')).href); await page.click('#yarn-toggle');
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype, setData=proto.setData;
   proto.setData=function(...args){this.canvas.testView=this;return setData.apply(this,args)};
   const ctx=document.getElementById('drawing-grid').getContext('2d');
   const clear=ctx.clearRect, rect=ctx.rect, fill=ctx.fill;
   ctx.clearRect=function(...args){ctx.yarnBoxes=[];return clear.apply(this,args)};
   ctx.rect=function(...args){ctx.lastBox=args;return rect.apply(this,args)};
   ctx.fill=function(...args){ctx.yarnBoxes.push(ctx.lastBox);return fill.apply(this,args)};
  });
  assert.equal(await button('front','color').isDisabled(),true);
  await generate();
  await page.locator('#chart-simulation-tab').click();
  // Hidden canvases still have their initial backing store until the tab is laid out.
  await page.waitForFunction(()=>['simulation-front','simulation-back'].every(id=>{
   const c=document.getElementById(id),rect=c.getBoundingClientRect();
   return rect.width>0&&rect.height>0&&c.width===Math.round(rect.width*devicePixelRatio)&&
    c.height===Math.round(rect.height*devicePixelRatio)&&c.testView?.data;
  }));
  const mono = {front:await image(page,ids.front),back:await image(page,ids.back)};
  const baseline=process.env.WEAVE_TEST_BASELINE;
  if (baseline) {
   const old=await context.newPage();
   await old.goto(pathToFileURL(path.join(baseline,'index.html')).href);
   await old.evaluate(()=>{
    const proto=Weave.charts.MatrixCanvas.prototype,setData=proto.setData;
    proto.setData=function(...args){this.canvas.testView=this;return setData.apply(this,args);};
   });
   await generate(old);
   for(const selector of Object.values(ids)) {
    assert.deepEqual(await pixels(page,selector),await pixels(old,selector),'black and white yarn colors match the pre-color baseline');
   }
   await old.close();
  }
  const grayWarp=Array(5).fill('#203764'), blackWarp=Array(5).fill('#1f2b3b'), whiteWeft=Array(3).fill('#ffffff');
  await select('front','color');
  assert.deepEqual(await pixels(page,ids.front),expected('front',grayWarp,whiteWeft));
  assert.equal(await pressed('back','mono'),'true');
  assert.equal(await image(page,ids.back),mono.back);
  await select('front','mono');
  assert.deepEqual(await pixels(page,ids.front),expected('front',blackWarp,whiteWeft));
  await select('back','color');
  assert.equal(await pressed('front','mono'),'true');
  assert.deepEqual(await pixels(page,ids.back),expected('back',grayWarp,whiteWeft));
  checks.push('獨立開關、雙向缺色補色與修改前黑白像素');

  await axis('warp');
  await add('T');await add('T2');await add('T3');
  await page.locator('[data-select="1"]').click();
  await page.locator('#yarn-group').click();
  await color('T',red);await color('T2',green);await color('T3',blue);
  await apply();
  assert.deepEqual(await pixels(page,ids.back),expected('back',warp,whiteWeft));
  await select('front','color');
  assert.deepEqual(await pixels(page,ids.front),expected('front',warp,whiteWeft));
  await axis('weft');
  await add('T');await add('P');await add('C');await add('LONG',10000000);
  await color('T',yellow);await color('P',pink);await color('C',cyan);
  await apply();
  assert.deepEqual(await pixels(page,ids.front),expected('front',warp,weft));
  assert.deepEqual(await pixels(page,ids.back),expected('back',warp,weft));
  const applied = await page.evaluate(()=>({
   warp:Weave.yarnData.getApplied('warp'), weft:Weave.yarnData.getApplied('weft')
  }));
  assert.equal(applied.weft.cells.at(-1).count,10000000);
  assert.equal(applied.warp.groups[0].repeat,2);
  checks.push('非對稱組織逐格比對、經緯同名不同色、T2／T3、局部循環及千萬根長週期');

  const colored = await openDetail('front');
  assert.deepEqual(await pixels(colored,'canvas'),expected('front',warp,weft));
  const frozen = await image(colored,'canvas');
  const revisedWarp = ['#a64078',green,green,blue,'#a64078'];
  await axis('warp');
  await color('T',revisedWarp[0]);
  assert.deepEqual(await pixels(page,ids.front),expected('front',revisedWarp,weft));
  assert.deepEqual(await pixels(page,ids.back),expected('back',revisedWarp,weft));
  await page.locator('.yarn-row.active .yarn-cell').first().locator('[data-field=count]').fill('8');
  assert.deepEqual(await pixels(page,ids.front),expected('front',revisedWarp,weft));

  await switchTab('drawing');
  await page.locator('#load-current').click();
  await page.locator('#drawing-fit').click();
  const drawing = page.locator('#drawing-grid');
  await drawing.scrollIntoViewIfNeeded();
  const hit = await drawing.evaluate(canvas=>{
   const rect = canvas.getContext('2d').yarnBoxes.find(box=>box[3]===32);
   const bounds = canvas.getBoundingClientRect();
   return {x:bounds.x+rect[0]+rect[2]/2,y:bounds.y+rect[1]+rect[3]/2};
  });
  await page.mouse.click(hit.x,hit.y);
  await page.locator('#yarn-thread-color').evaluate(input=>input.value='#994412');
  await page.locator('#yarn-thread-dialog [value="save"]').click();
  assert.equal(await page.evaluate(()=>Weave.yarnData.pending('warp')),1);
  await switchTab('text');
  assert.deepEqual(await pixels(page,ids.front),expected('front',revisedWarp,weft));
  assert.equal(await image(colored,'canvas'),frozen);
  checks.push('已確認色表即時刷新，排列草稿及未更新的單根改色與正式圖隔離');

  await select('front','mono');await select('back','mono');
  for(const side of Object.keys(ids)) assert.deepEqual(await pixels(page,ids[side]),expected(side,blackWarp,whiteWeft));
  assert.equal(await image(colored,'canvas'),frozen);
  await colored.close();
  const monochrome = await openDetail('front');
  assert.deepEqual(await pixels(monochrome,'canvas'),expected('front',Array(5).fill('#1f2b3b'),whiteWeft));
  await monochrome.close();
  checks.push('彩色放大快照保留，重開顯示當前黑白，切回黑白像素一致');

  const viewState = () => page.locator(ids.front).evaluate(canvas=>{
   const {x,y,cell}=canvas.testView;return {x,y,cell};
  });
  await select('front','color');
  const fitted = await viewState();
  await page.locator('[data-controls=front] [data-z=in]').click();
  const zoomed = await viewState();
  assert.ok(zoomed.cell > fitted.cell);
  await page.locator(ids.front).scrollIntoViewIfNeeded();
  const box=await page.locator(ids.front).boundingBox();
  await page.mouse.move(box.x+120,box.y+100);
  await page.mouse.down();await page.mouse.move(box.x+141,box.y+113,{steps:4});await page.mouse.up();
  const panned=await viewState();
  assert.ok(Math.abs(panned.x-zoomed.x-21)<1e-6);
  assert.ok(Math.abs(panned.y-zoomed.y-13)<1e-6);
  await select('front','mono');await select('front','color');
  assert.deepEqual(await viewState(),panned);
  assert.deepEqual(await pixels(page,ids.front),expected('front',revisedWarp,weft));
  // Subpixel rendering can encounter fractional offsets after zoom or fit.
  await page.locator(ids.front).evaluate(canvas=>{
   Object.assign(canvas.testView,{x:60,y:10.25,cell:.75});canvas.testView.draw();
  });
  const tinyPixel=await page.locator(ids.front).evaluate(canvas=>[...canvas.getContext('2d').getImageData(60,11,1,1).data].slice(0,3));
  assert.deepEqual(tinyPixel,[245,137,187]);
  checks.push('縮放平移、模式切換保留檢視位置及次像素著色');

  await select('back','color');
  await generate();
  for(const side of Object.keys(ids)) {
   assert.equal(await pressed(side,'mono'),'true');
   assert.deepEqual(await pixels(page,ids[side]),expected(side,blackWarp,whiteWeft));
  }
  assert.deepEqual(await page.evaluate(()=>Weave.yarnData.getApplied('weft')),applied.weft);
  await select('front','color');
  assert.deepEqual(await pixels(page,ids.front),expected('front',revisedWarp,weft));
  checks.push('重新生成重設兩面模式，保留已套用紗線及顏色');

  await select('back','color');
  await axis('warp');
  await page.click('[data-tab=drawing-panel]');
  if(await page.getAttribute('#yarn-toggle','aria-expanded')==='false')await page.click('#yarn-toggle');
  await page.locator('.yarn-row.active :is(#yarn-update,#yarn-update-weft)').click();
  await page.locator('[data-update-mode=canvas]').click();
  await page.locator('#yarn-update-dialog').waitFor({state:'hidden'});
  await page.click('[data-tab=text-panel]');
  assert.equal(await page.evaluate(()=>Weave.yarnData.pending('warp')),0);
  const updatedWarp = ['#994412',...revisedWarp.slice(1)];
  for(const side of Object.keys(ids)) assert.deepEqual(await pixels(page,ids[side]),expected(side,updatedWarp,weft));
  await page.locator('#yarn-clear').click();
  for(const side of Object.keys(ids)) assert.deepEqual(await pixels(page,ids[side]),expected(side,grayWarp,whiteWeft));
  await axis('weft');
  await add('T');await color('T',yellow);await apply();
  const solidWeft=Array(3).fill(yellow);
  for(const side of Object.keys(ids)) assert.deepEqual(await pixels(page,ids[side]),expected(side,grayWarp,solidWeft));
  await axis('warp');
  await add('T');await color('T',red);await apply();
  for(const side of Object.keys(ids)) assert.deepEqual(await pixels(page,ids[side]),expected(side,Array(5).fill(red),solidWeft));
  checks.push('從畫布更新納入單根改色、清空、僅緯排與兩方向單色');
  await page.evaluate(()=>{
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:async ([item])=>{
    const payload={};
    for(const type of item.types) payload[type]=await (await item.getType(type)).text();
    window.simulationCopy=payload;
   }}});
  });
  async function exportSimulation(side) {
   await page.evaluate(()=>window.simulationCopy=null);
   await page.locator('#copy-'+side).click();
   await page.waitForFunction(()=>window.simulationCopy!==null);
   const clipboard=await page.evaluate(()=>window.simulationCopy);
   const downloading=page.waitForEvent('download');
   await page.locator('#xlsx-'+side).click();
   const download=await downloading;
   const zip=await JSZip.loadAsync(await fs.readFile(await download.path()));
   const xml=await Promise.all(['xl/styles.xml','xl/worksheets/sheet1.xml'].map(name=>zip.file(name).async('string')));
   return {clipboard,xml};
  }
  for(const side of Object.keys(ids)) {
   const colorExport=await exportSimulation(side);
   await select(side,'mono');
   assert.deepEqual(await exportSimulation(side),colorExport);
  }
  checks.push('彩色及黑白模式輸出的 Excel 剪貼簿內容及 XLSX XML 一致');
  assert.deepEqual(errors,[]);
  const result={browser:await browser.version(),checks};
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/simulation-color-report.json'),JSON.stringify(result,null,2));
  console.log(checks.join('\n'));
 } finally {
  await browser.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1});
