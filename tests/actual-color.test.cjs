'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const JSZip=require(path.join(packages,'jszip'));

const warp=['#a42a61','#188a69','#188a69','#171d3a','#a42a61'];
const weft=['#fff4bb','#ffffff','#4562d3'];
const marks=[[0,0,1,0,0],[0,1,0,0,1],[1,1,0,1,1]];
const outline='#283650';

async function inspect(canvas) {
 return canvas.evaluate(element=>{
  const view=element.testView,{x,y,cell,rows,cols,bottom}=view;
  const ctx=element.getContext('2d'),d=view.win.devicePixelRatio||1;
  const left=Math.max(46,x),end=Math.min(element.height/d-bottom,y+rows*cell);
  const color=(a,b)=>{
   const rgb=ctx.getImageData(Math.floor(a*d),Math.floor(b*d),1,1).data;
   return '#'+Array.from(rgb.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('');
  };
  return {
   geometry:{x,y,cell}, threading:[...view.thread],
   structure:Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>color(x+(c+.5)*cell,y+(r+.5)*cell))),
   warp:Array.from({length:cols},(_,c)=>color(x+(c+.5)*cell,Math.max(view.bodyTop,y)-5)),
   weft:Array.from({length:rows},(_,r)=>color(left-40,y+(r+.5)*cell)).reverse(),
  };
 });
}

async function hover(page,canvas,row,col) {
 await canvas.scrollIntoViewIfNeeded();
 const pos=await canvas.evaluate((element,{row,col})=>{
  const {x,y,cell}=element.testView,box=element.getBoundingClientRect();
  return {x:box.x+x+(col+.5)*cell,y:box.y+y+(row+.5)*cell};
 },{row,col});
 await page.mouse.move(pos.x,pos.y);
}

async function hoverPixels(canvas,row,col) {
 return canvas.evaluate((element,{row,col})=>{
  const layer=element.parentElement.querySelector('.yarn-hover-layer');
  const ctx=layer.getContext('2d'),d=element.ownerDocument.defaultView.devicePixelRatio||1;
  const {x,y,cell}=element.testView;
  const inset=Math.min(2,cell*.15);
  function pixel(a,b) {
   const rgba=[...ctx.getImageData(Math.floor(a*d),Math.floor(b*d),1,1).data];
   return {color:'#'+rgba.slice(0,3).map(n=>n.toString(16).padStart(2,'0')).join(''),alpha:rgba[3]};
  }
  const otherRow=row===0?1:row-1,otherCol=col===0?1:col-1;
  const vertical=x+col*cell+inset,horizontal=y+row*cell+inset;
  return {
   warp:pixel(vertical,y+(otherRow+.5)*cell),
   weft:pixel(x+(otherCol+.5)*cell,horizontal),
   contrast:pixel(x+(otherCol+.5)*cell,horizontal+1.5),
   crossing:pixel(x+(col+.5)*cell,horizontal),
   center:pixel(x+(col+.5)*cell,y+(row+.5)*cell),
  };
 },{row,col});
}

async function main() {
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1050}});
 const page=await context.newPage(),errors=[],checks=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 page.on('dialog',d=>d.accept());
 const canvas=page.locator('#chart'),layer=page.locator('.yarn-hover-layer');
 const mode=(view,value)=>page.locator('[data-simulation="'+view+'"][data-simulation-mode="'+value+'"]');
 const axis=direction=>page.locator('[data-yarn-axis="'+direction+'"]').click();
 const tab=name=>page.locator('[data-tab="'+name+'-panel"]').click();
 const fit=()=>page.locator('[data-controls=actual] [data-z=fit]').click();
 const apply=()=>page.locator('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
 const color=(code,value)=>page.locator('.yarn-row.active [data-yarn-color="'+code+'"]').evaluate((input,value)=>{
  input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
 },value);
 async function add(code,count=1) {
  await page.locator('#yarn-add').click();
  const cell=page.locator('.yarn-row.active .yarn-cell').last();
  await cell.locator('[data-field=yarnCode]').fill(code);
  await cell.locator('[data-field=count]').fill(String(count));
 }
 async function generate(p) {
  await p.locator('#source').fill('1.2\n2\n3');
  await p.locator('#threading').fill('1.2.3.1.2');
  await p.locator('#draw').click();
  await p.waitForFunction(()=>document.querySelector('#summary').textContent.includes('5 經')&&!document.querySelector('#draw').disabled);
 }
 async function popup() {
  const [p]=await Promise.all([page.waitForEvent('popup'),page.locator('[data-detail=actual]').click()]);
  await p.waitForFunction(()=>!!document.querySelector('canvas')?.testView?.data);
  return p;
 }
 async function verifyHover(p,target,row,col,warpColor,weftColor) {
  await hover(p,target,row,col);
  assert.equal(await p.locator('.yarn-hover-layer').isVisible(),true);
  const sample=await hoverPixels(target,row,col);
  assert.equal(sample.warp.color,warpColor);
  assert.equal(sample.weft.color,weftColor);
  assert.equal(sample.crossing.color,'#ffffff');
  const rgb=hex=>hex.slice(1).match(/../g).map(n=>parseInt(n,16));
  assert.ok(rgb(sample.contrast.color).every((n,i)=>Math.abs(n-rgb(outline)[i])<=2),sample.contrast.color);
  assert.equal(sample.center.alpha,0);
 }
 try {
  await page.goto(pathToFileURL(path.join(root,'index.html')).href); await page.click('#yarn-toggle');
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype,setData=proto.setData,draw=proto.draw;
   proto.setData=function(...args){this.canvas.testView=this;return setData.apply(this,args);};
   proto.draw=function(...args){this.canvas.drawCount=(this.canvas.drawCount||0)+1;return draw.apply(this,args);};
   const ctx=document.getElementById('drawing-grid').getContext('2d');
   const clear=ctx.clearRect,rect=ctx.rect,fill=ctx.fill;
   ctx.clearRect=function(...args){ctx.yarnBoxes=[];return clear.apply(this,args);};
   ctx.rect=function(...args){ctx.lastBox=args;return rect.apply(this,args);};
   ctx.fill=function(...args){ctx.yarnBoxes.push(ctx.lastBox);return fill.apply(this,args);};
  });
  assert.equal(await mode('actual','color').isDisabled(),true);
  await generate(page);
  const black=await inspect(canvas);
  if(process.env.WEAVE_TEST_BASELINE){
   const old=await context.newPage();
   await old.goto(pathToFileURL(path.join(process.env.WEAVE_TEST_BASELINE,'index.html')).href);
   await old.evaluate(()=>{
    const proto=Weave.charts.MatrixCanvas.prototype,setData=proto.setData;
    proto.setData=function(...args){this.canvas.testView=this;return setData.apply(this,args);};
   });
   await generate(old);
   const oldBlack=await inspect(old.locator('#chart'));
   assert.deepEqual(black.structure,oldBlack.structure,'black and white cell fills match the 3A baseline');
   assert.deepEqual(black.threading,oldBlack.threading);
   await old.close();
  }
  assert.deepEqual(black.threading,[1,2,3,1,2]);
  assert.deepEqual(black.structure,marks.map(row=>row.map(v=>v?'#1f2b3b':'#ffffff')));
  await page.locator('#chart-simulation-tab').click();
  await mode('back','color').click();
  await page.locator('#chart-pair-tab').click();
  await mode('actual','color').click();
  assert.equal(await mode('front','mono').getAttribute('aria-pressed'),'true');
  assert.equal(await mode('back','color').getAttribute('aria-pressed'),'true');
  const empty=await inspect(canvas);
  assert.deepEqual(empty.warp,Array(5).fill('#203764'));
  assert.deepEqual(empty.weft,Array(3).fill('#ffffff'));
  assert.deepEqual(empty.structure,black.structure);
  assert.deepEqual(empty.geometry,black.geometry);
  assert.equal(await page.locator('#shaft-chart').evaluate(el=>el.testView.cols),3);
  checks.push('黑白基準、三圖獨立、兩方向缺色與組織格保留');

  await axis('warp');
  await add('T');await add('T2',2);await add('T3');
  await color('T',warp[0]);await color('T2',warp[1]);await color('T3',warp[3]);
  await apply();
  assert.deepEqual((await inspect(canvas)).weft,empty.weft);
  await axis('weft');
  await add('T');await add('P');await add('C');await add('LONG',10000000);
  await color('T',weft[0]);await color('P',weft[1]);await color('C',weft[2]);
  await apply();
  const colored=await inspect(canvas);
  assert.deepEqual(colored.warp,warp);
  assert.deepEqual(colored.weft,weft);
  assert.notEqual(colored.warp[0],colored.warp[3]);
  assert.deepEqual(colored.structure,black.structure);
  const applied=await page.evaluate(()=>Weave.yarnData.getApplied('weft'));
  assert.equal(applied.cells.at(-1).count,10000000);
  checks.push('非對稱組織、同軸不同經紗色、同名經緯、T2／T3、短循環與千萬根長循環');

  await verifyHover(page,canvas,2,0,warp[0],weft[0]);
  const drawCount=await canvas.evaluate(el=>el.drawCount);
  await verifyHover(page,canvas,1,3,warp[3],weft[1]);
  assert.equal(await canvas.evaluate(el=>el.drawCount),drawCount);
  await page.screenshot({path:path.join(root,'.verification/actual-color-hover.png')});
  for(const area of ['weft-swatch','weft-label','warp-swatch','shaft-label','blank']){
   const pos=await canvas.evaluate((el,area)=>{
    const b=el.getBoundingClientRect(),v=el.testView,left=Math.max(46,v.x),bottom=v.y+v.rows*v.cell;
    const positions={
     'weft-swatch':[left-40,v.y+v.cell/2],'weft-label':[left-6,v.y+v.cell/2],
     'warp-swatch':[v.x+v.cell/2,bottom+20],'shaft-label':[v.x+v.cell/2,bottom+29],
     blank:[v.x+v.cols*v.cell+5,v.y+v.cell/2],
    };
    const [x,y]=positions[area];return {x:b.x+x,y:b.y+y};
   },area);
   await page.mouse.move(pos.x,pos.y);
   assert.equal(await layer.isVisible(),false,area);
  }
  await verifyHover(page,canvas,0,1,warp[1],weft[2]);
  await page.mouse.move(0,0);
  assert.equal(await layer.isVisible(),false);
  checks.push('提示色、明暗輔助外框、交會外框與組織中心；外圍、空白及移出清除，底圖未重繪');

  await page.locator('[data-controls=actual] [data-z=in]').click();
  const zoomed=(await inspect(canvas)).geometry;
  await hover(page,canvas,1,2);
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+zoomed.x+zoomed.cell*2.5,box.y+zoomed.y+zoomed.cell*1.5);
  await page.mouse.down();
  await page.mouse.move(box.x+zoomed.x+zoomed.cell*2.5-21,box.y+zoomed.y+zoomed.cell*1.5+13,{steps:4});
  await page.mouse.up();
  const panned=(await inspect(canvas)).geometry;
  assert.ok(Math.abs(panned.x-zoomed.x+21)<1e-6&&Math.abs(panned.y-zoomed.y-13)<1e-6);
  await verifyHover(page,canvas,2,3,warp[3],weft[0]);
  await mode('actual','mono').click();
  assert.deepEqual((await inspect(canvas)).geometry,panned);
  await hover(page,canvas,2,3);
  assert.equal(await layer.isVisible(),false);
  const mono=await popup();
  assert.deepEqual((await inspect(mono.locator('canvas').first())).structure,black.structure);
  await hover(mono,mono.locator('canvas').first(),2,3);
  assert.equal(await mono.locator('.yarn-hover-layer').count(),0);
  await mono.close();
  await mode('actual','color').click();
  assert.deepEqual((await inspect(canvas)).geometry,panned);
  await fit();
  checks.push('縮放、平移、黑白切換保留視角與底圖，縮放平移後高亮仍對齊');

  const detail=await popup(),detailCanvas=detail.locator('canvas').first();
  assert.deepEqual((await inspect(detailCanvas)).warp,warp);
  await verifyHover(detail,detailCanvas,2,3,warp[3],weft[0]);
  await detail.mouse.move(0,0);
  assert.equal(await detail.locator('.yarn-hover-layer').isVisible(),false);
  await axis('warp');
  const changed='#994412';
  await color('T',changed);
  const revised=[changed,...warp.slice(1,-1),changed];
  assert.deepEqual((await inspect(canvas)).warp,revised);
  await page.locator('.yarn-row.active .yarn-cell').first().locator('[data-field=count]').fill('8');
  assert.deepEqual((await inspect(canvas)).warp,revised);
  await tab('drawing');
  await page.locator('#load-current').click();
  await page.locator('#drawing-fit').click();
  const drawing=page.locator('#drawing-grid');
  await drawing.scrollIntoViewIfNeeded();
  const pos=await drawing.evaluate(el=>{
   const r=el.getContext('2d').yarnBoxes.find(box=>box[3]===32),b=el.getBoundingClientRect();
   return {x:b.x+r[0]+r[2]/2,y:b.y+r[1]+r[3]/2};
  });
  await page.mouse.click(pos.x,pos.y);
  const single='#9b530e';
  await page.locator('#yarn-thread-color').evaluate((input,value)=>input.value=value,single);
  await page.locator('#yarn-thread-dialog [value=save]').click();
  assert.equal(await page.evaluate(()=>Weave.yarnData.pending('warp')),1);
  await tab('text');
  await fit();
  assert.deepEqual((await inspect(canvas)).warp,revised);
  await page.click('[data-tab=drawing-panel]');
  if(await page.getAttribute('#yarn-toggle','aria-expanded')==='false')await page.click('#yarn-toggle');
  await page.locator('.yarn-row.active :is(#yarn-update,#yarn-update-weft)').click();
  await page.locator('[data-update-mode=canvas]').click();
  await page.locator('#yarn-update-dialog').waitFor({state:'hidden'});
  await page.click('[data-tab=text-panel]');
  assert.deepEqual((await inspect(canvas)).warp,[single,...revised.slice(1)]);
  assert.deepEqual((await inspect(detailCanvas)).warp,warp);
  await detail.close();
  const reopened=await popup();
  assert.deepEqual((await inspect(reopened.locator('canvas').first())).warp,[single,...revised.slice(1)]);
  await reopened.close();
  checks.push('改色即時更新、排列草稿及未更新單根隔離、從畫布更新、放大視窗快照');

  await page.evaluate(()=>{
   Object.defineProperty(navigator,'clipboard',{value:{write:async ([item])=>{
    window.copied=await Promise.all(item.types.map(async type=>(await item.getType(type)).text()));
   }}});
  });
  async function outputs() {
   await page.evaluate(()=>window.copied=null);
   await page.locator('#copy-actual').click();
   await page.waitForFunction(()=>window.copied!==null);
   const waiting=page.waitForEvent('download');
   await page.locator('#xlsx-actual').click();
   const zip=await JSZip.loadAsync(await fs.readFile(await (await waiting).path()));
   return [await page.evaluate(()=>window.copied),...await Promise.all(
    ['xl/styles.xml','xl/worksheets/sheet1.xml'].map(name=>zip.file(name).async('string'))
   )];
  }
  const colorOutputs=await outputs();
  await mode('actual','mono').click();
  assert.deepEqual(await outputs(),colorOutputs);
  for(const view of ['actual','front','back']){
   await page.locator(view==='actual'||view==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
   await mode(view,'color').click();
  }
  await page.locator('#chart-pair-tab').click();
  await generate(page);
  for(const view of ['actual','front','back'])assert.equal(await mode(view,'mono').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await page.evaluate(()=>Weave.yarnData.getApplied('weft')),applied);
  await mode('actual','color').click();
  assert.deepEqual((await inspect(canvas)).warp,[single,...revised.slice(1)]);
  await page.locator('#yarn-clear').click();
  const cleared=await inspect(canvas);
  assert.deepEqual(cleared.warp,empty.warp);
  assert.deepEqual(cleared.weft,empty.weft);
  assert.equal(await mode('actual','color').getAttribute('aria-pressed'),'true');
  checks.push('Excel 輸出一致、正式生成重設三面、色表保留與清空刷新');

  await page.setViewportSize({width:390,height:900});
  await fit();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/actual-color-report.json'),JSON.stringify({browser:await browser.version(),checks},null,2));
  console.log(checks.join('\n'));
 } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
