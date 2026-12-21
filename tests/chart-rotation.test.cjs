'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const JSZip=require(path.join(packages,'jszip'));
const ids={actual:'#chart',front:'#simulation-front',back:'#simulation-back'};
const fixture=[[1,1,0,1,1],[0,1,0,0,1],[0,0,1,0,0]];

async function sample(canvas) {
 return canvas.evaluate(el=>{
  const v=el.testView,d=v.win.devicePixelRatio||1,w=el.width/d,h=el.height/d,ctx=el.getContext('2d');
  const marks=Array.from({length:v.rows},(_,r)=>Array.from({length:v.cols},(_,c)=>{
   const x=(v.rotated?w-v.x-v.cols*v.cell:v.x)+(c+.5)*v.cell;
   const y=(v.rotated&&v.type!=='actual'?h-v.y-v.rows*v.cell:v.y)+(r+.5)*v.cell;
   return ctx.getImageData(Math.floor(x*d),Math.floor(y*d),1,1).data[0]<100?1:0;
  }));
  return {marks,rotated:v.rotated,geometry:[v.x,v.y,v.cell],data:v.data.map(r=>[...r])};
 });
}
function expected(side,rotated) {
 const rows=side==='back'?fixture.map(r=>r.map(n=>1-n)):[...fixture].reverse();
 return rotated?rows.reverse().map(r=>[...r].reverse()):rows;
}
async function main() {
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1050}}),page=await context.newPage(),errors=[],checks=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 const select=(id,mode)=>page.locator('[data-simulation='+id+'][data-simulation-mode='+mode+']').click();
 const rotate=id=>page.locator('[data-rotate='+id+']');
 const canvas=page.locator(ids.actual);
 async function generate() {
  await page.locator('#source').fill('1.2\n2\n3');
  await page.locator('#threading').fill('1.2.3.1.2');
  await page.locator('#draw').click();
  await page.waitForFunction(()=>document.querySelector('#summary').textContent.includes('5 經')&&!document.querySelector('#draw').disabled);
 }
 try {
  await page.goto(pathToFileURL(path.join(root,'index.html')).href);
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype,set=proto.setData;
   proto.setData=function(...args){this.canvas.testView=this;return set.apply(this,args);};
   Object.defineProperty(navigator,'clipboard',{value:{write:async ([item])=>{
    window.copied=await Promise.all(item.types.map(async t=>(await item.getType(t)).text()));
   }}});
  });
  assert.equal(await rotate('actual').isDisabled(),true);
  assert.equal(await rotate('shaft').count(),0);
  await generate();
  const baseline={};
  for(const [id,selector] of Object.entries(ids)){
   await page.locator(id==='actual'||id==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
   await page.waitForFunction(selector=>{const c=document.querySelector(selector);return c.clientWidth>0&&c.width===Math.round(c.getBoundingClientRect().width*devicePixelRatio)},selector);
   baseline[id]=await sample(page.locator(selector));
   assert.deepEqual(baseline[id].marks,expected(id,false));
   await rotate(id).click();
   const rotated=await sample(page.locator(selector));
   assert.deepEqual(rotated.marks,expected(id,true));
   assert.deepEqual(rotated.data,baseline[id].data);
   assert.deepEqual(rotated.geometry,baseline[id].geometry);
   for(const other of Object.keys(ids).filter(key=>key!==id))assert.equal(await rotate(other).getAttribute('aria-pressed'),'false');
   await rotate(id).click();
   assert.deepEqual(await sample(page.locator(selector)),baseline[id]);
  }
  checks.push('非對稱組織逐格對照、各圖旋轉獨立及資料不變');
  async function exports() {
   await page.evaluate(()=>window.copied=null);
   await page.locator('#copy-actual').click();
   await page.waitForFunction(()=>window.copied!==null);
   const pending=page.waitForEvent('download');
   await page.locator('#xlsx-actual').click();
   const zip=await JSZip.loadAsync(await fs.readFile(await (await pending).path()));
   return [await page.evaluate(()=>window.copied),await zip.file('xl/worksheets/sheet1.xml').async('string')];
  }
  await page.locator('#chart-pair-tab').click();
  const originalOutputs=await exports();
  await rotate('actual').click();
  await select('actual','color');
  assert.equal(await rotate('actual').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await exports(),originalOutputs);
  await page.locator('[data-controls=actual] [data-z=in]').click();
  const zoomed=(await sample(canvas)).geometry;
  assert.ok(zoomed[2]>baseline.actual.geometry[2]);
  await canvas.scrollIntoViewIfNeeded();
  const point=await canvas.evaluate(el=>{
   const v=el.testView,d=v.win.devicePixelRatio||1,b=el.getBoundingClientRect();
   return {x:b.x+el.width/d-v.x-v.cell/2,y:b.y+v.y+v.cell*.5};
  });
  await page.mouse.move(point.x,point.y);
  const hit=await canvas.evaluate(el=>el.testView.yarnHints.cellKey);
  assert.equal(hit,'0:0');
  await page.mouse.down();await page.mouse.move(point.x+19,point.y+11,{steps:3});await page.mouse.up();
  const panned=(await sample(canvas)).geometry;
  assert.ok(Math.abs(panned[0]-zoomed[0]+19)<1e-6&&Math.abs(panned[1]-zoomed[1]-11)<1e-6);
  assert.equal(await canvas.evaluate(el=>el.testView.yarnHints.cellKey),hit);
  assert.deepEqual((await sample(canvas)).marks,expected('actual',true));
  assert.equal(await page.locator('#shaft-chart').evaluate(el=>el.testView.rotated),false);
  checks.push('旋轉後縮放、拖曳、高亮命中與 Excel 原始資料');
  const [popup]=await Promise.all([page.waitForEvent('popup'),page.locator('[data-detail=actual]').click()]);
  await popup.waitForFunction(()=>!!document.querySelector('canvas')?.testView?.data);
  const popupCanvas=popup.locator('canvas').first();
  assert.deepEqual((await sample(popupCanvas)).marks,expected('actual',true));
  assert.equal(await popupCanvas.evaluate(el=>!!el.testView.yarnColors),true);
  await rotate('actual').click();
  await select('actual','mono');
  assert.equal((await sample(popupCanvas)).rotated,true);
  assert.equal(await popupCanvas.evaluate(el=>!!el.testView.yarnColors),true);
  await popup.close();
  for(const id of Object.keys(ids)){
   await page.locator(id==='actual'||id==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
   await rotate(id).click();await select(id,'color');
  }
  await generate();
  for(const id of Object.keys(ids)){
   assert.equal(await rotate(id).getAttribute('aria-pressed'),'false');
   assert.equal(await page.locator('[data-simulation='+id+'][data-simulation-mode=mono]').getAttribute('aria-pressed'),'true');
  }
  assert.deepEqual(errors,[]);
  checks.push('放大視窗繼承角度與顏色，正式生成重設三圖');
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/chart-rotation-report.json'),JSON.stringify({browser:await browser.version(),checks},null,2));
  console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
