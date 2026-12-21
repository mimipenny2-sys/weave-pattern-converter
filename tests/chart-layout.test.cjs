'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'..','node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1200}}),p=await context.newPage(),errors=[],passed=[];
 p.on('pageerror',e=>errors.push(e.message));
 const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
 const source=Array.from({length:16},(_,r)=>Array.from({length:16},(_,c)=>c+1).filter(c=>(r+c)%16<9).join('.')).join('\n');
 const snapshot=()=>p.evaluate(()=>['chart','shaft-chart','simulation-front','simulation-back'].map(id=>{const v=document.getElementById(id).testView;return{data:v.data.map(r=>[...r]),thread:v.thread}}));
 const layout=()=>p.evaluate(()=>{
  const a=document.querySelector('#chart'),b=document.querySelector('#shaft-chart'),av=a.testView,bv=b.testView,A=a.getBoundingClientRect(),B=b.getBoundingClientRect(),table=document.querySelector('#shaft-counts');
  return{a:{x:A.x,y:A.y,width:A.width,height:A.height},b:{x:B.x,y:B.y,width:B.width,height:B.height},rowTop:[A.y+av.y,B.y+bv.y],rowBottom:[A.y+av.y+av.cell*av.rows,B.y+bv.y+bv.cell*bv.rows],
   countsOverflow:table.scrollWidth>table.clientWidth&&getComputedStyle(table).overflowX!=='hidden',pageOverflow:document.documentElement.scrollWidth>innerWidth,
   square:Math.abs(bv.pitch-bv.cell)<.00001,
   headers:[...table.querySelectorAll('tr:first-child th')].slice(1).map((th,c)=>{const r=th.getBoundingClientRect();return{error:Math.abs(r.x+r.width/2-(B.x+bv.x+(c+.5)*bv.pitch)),text:th.textContent,clipped:th.scrollWidth>th.clientWidth+1}}),
   allRows:bv.y>=0&&bv.y+bv.rows*bv.cell<=b.clientHeight-bv.bottom,order:bv.order?[...bv.order]:null};
 });
 const check=async()=>{await settle();const l=await layout();assert.ok(l.square,'Shafts 格寬必須等於格高');assert.ok(l.a.x<l.b.x);assert.ok(Math.abs(l.a.y-l.b.y)<1);assert.ok(Math.abs(l.a.height-l.b.height)<1);assert.ok(Math.abs(l.rowTop[0]-l.rowTop[1])<1);assert.ok(Math.abs(l.rowBottom[0]-l.rowBottom[1])<1);assert.equal(l.countsOverflow,false);assert.equal(l.pageOverflow,false);assert.equal(l.headers.length,16);assert.ok(l.headers.every(h=>h.error<1.6&&!h.clipped),JSON.stringify(l.headers));return l};
 const dragHandle=async(id,dx,dy)=>{const el=p.locator(id);await el.scrollIntoViewIfNeeded();const b=await el.boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.down();await p.mouse.move(b.x+b.width/2+dx,b.y+b.height/2+dy,{steps:8});await p.mouse.up();await settle()};
 try{
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  await p.evaluate(()=>{const old=Weave.charts.MatrixCanvas.prototype.setData;Weave.charts.MatrixCanvas.prototype.setData=function(...args){this.canvas.testView=this;return old.apply(this,args)}});
  await p.locator('#source').fill(source);await p.locator('#draw').click();await p.waitForFunction(()=>!document.querySelector('#draw').disabled);await check();
  const original=await snapshot();
  for(const width of [390,800,1100,1101,1250,1320,1440,1920]){await p.setViewportSize({width,height:1200});await check()}
  passed.push('16 軸在 8 種寬度均保持雙欄、軸號／數值全顯示且無拉桿、逐欄對齊、兩張圖及緯列上下對齊');
  await p.setViewportSize({width:1440,height:1200});await check();const before=await layout();
  await dragHandle('#chart-width-handle',100,0);const wider=await check();assert.ok(wider.a.width>before.a.width+70);assert.ok(wider.b.width<before.b.width-70);
  await dragHandle('#chart-height-handle',0,160);const taller=await check();assert.ok(taller.a.height>before.a.height+140);
  await dragHandle('#chart-width-handle',-220,0);await check();
  await dragHandle('#chart-height-handle',0,-220);await check();
  assert.deepEqual(await snapshot(),original);
  await p.locator('#chart-width-handle').dblclick();await p.locator('#chart-height-handle').dblclick();await check();
  const defaultHeight=(await layout()).a.height;
  await p.locator('#chart-height-handle').focus();await p.keyboard.press('ArrowDown');await check();assert.equal((await layout()).a.height,defaultHeight+20);
  await p.locator('#chart-width-handle').focus();await p.keyboard.press('ArrowLeft');await check();
  passed.push('左右拖曳改比例、上下共同調高／調低、鍵盤微調及雙擊還原；資料完全不變');
  for(const id of ['#chart-width-handle','#chart-height-handle'])for(const interrupt of ['Escape','pointercancel','lostpointercapture','blur']){
   const handle=p.locator(id);await handle.scrollIntoViewIfNeeded();await check();const saved=await layout(),r=await handle.boundingBox();
   await p.mouse.move(r.x+r.width/2,r.y+r.height/2);await p.mouse.down();await p.mouse.move(r.x+r.width/2+(id.includes('width')?60:0),r.y+r.height/2+(id.includes('height')?60:0),{steps:4});
   const changed=await layout();assert.ok(id.includes('width')?Math.abs(changed.a.width-saved.a.width)>30:Math.abs(changed.a.height-saved.a.height)>30);
   if(interrupt==='Escape')await p.keyboard.press('Escape');
   else if(interrupt==='blur')await p.evaluate(()=>window.dispatchEvent(new Event('blur')));
   else if(interrupt==='lostpointercapture')await handle.evaluate(el=>el.releasePointerCapture(1));
   else await handle.dispatchEvent(interrupt,{pointerId:1});
   await p.mouse.up();const restored=await check();assert.ok(Math.abs(restored.a.width-saved.a.width)<1,interrupt);assert.ok(Math.abs(restored.a.height-saved.a.height)<1,interrupt);
   assert.equal(await handle.evaluate(el=>el.classList.contains('dragging')),false);assert.deepEqual(await snapshot(),original);
  }
  passed.push('雙尺寸拖曳遇 Esc、pointercancel、失去捕捉或失焦均還原尺寸，正式資料不變');
  for(const id of ['#chart','#shaft-chart']){
   const c=p.locator(id);await c.scrollIntoViewIfNeeded();const saved=await check(),r=await c.boundingBox();
   await p.locator(`[data-controls="${id==='#chart'?'actual':'shaft'}"] [data-z="in"]`).click();await check();
   assert.ok((await layout()).rowBottom[0]-(await layout()).rowTop[0]>saved.rowBottom[0]-saved.rowTop[0]);
   const zoomed=await layout();await p.mouse.move(r.x+r.width/2,r.y+r.height/2);await p.mouse.down();await p.mouse.move(r.x+r.width/2+25,r.y+r.height/2+35,{steps:4});await p.mouse.up();const moved=await check();
   assert.ok(Math.abs(moved.rowTop[0]-zoomed.rowTop[0]-35)<1);assert.deepEqual(await snapshot(),original);
   await p.locator('[data-controls="actual"]').getByRole('button',{name:'適合畫面'}).click();await check();
  }
  passed.push('任一主圖縮放／平移同步緯列，Shafts 統計保持逐欄對齊，正式組織不變');
  await p.locator('#reorder-shafts').click();await check();assert.equal(await p.locator('dialog[open]').count(),0);assert.equal(context.pages().length,1);
  assert.equal((await layout()).allRows,true);
  const oldHeader=await p.locator('#shaft-counts [data-shaft="16"]').boundingBox(),newHeader=await p.locator('#shaft-counts [data-shaft="1"]').boundingBox();
  await p.mouse.move(oldHeader.x+oldHeader.width/2,oldHeader.y+oldHeader.height/2);await p.mouse.down();await p.mouse.move(newHeader.x+newHeader.width/2,newHeader.y+newHeader.height/2,{steps:8});
  await check();assert.deepEqual((await layout()).order,[16,...Array.from({length:15},(_,i)=>i+1)]);assert.deepEqual(await snapshot(),original);
  const pixels=await p.evaluate(()=>{const c=document.querySelector('#shaft-chart'),v=c.testView,ctx=c.getContext('2d'),d=devicePixelRatio;return v.order.map((old,col)=>{const row=3,y=v.y+(v.rows-1-row+.5)*v.cell,x=v.x+(col+.5)*v.pitch;const rgba=ctx.getImageData(Math.floor(x*d),Math.floor(y*d),1,1).data;return{old,on:rgba[0]<100,expected:!!v.data[row][old-1]}})});
  assert.ok(pixels.every(p=>p.on===p.expected),JSON.stringify(pixels));
  await p.screenshot({path:path.join(root,'.verification/v0.4.1/inline-drag.png')});await p.mouse.up();
  await dragHandle('#chart-width-handle',80,0);await check();assert.equal((await layout()).order[0],16);
  await p.locator('#shaft-order-cancel').click();await check();assert.deepEqual(await snapshot(),original);assert.equal((await layout()).order,null);
  passed.push('原位置重排無對話框／新視窗，預設全部緯列；拖曳中黑白像素與暫存軸序相符、同時調尺寸保持暫存，取消不提交');
  await p.locator('#reorder-shafts').click();await check();
  const point=await p.locator('#shaft-chart').evaluate(c=>{const r=c.getBoundingClientRect(),v=c.testView;return{x:r.x+v.x+15.5*v.pitch,to:r.x+v.x+.5*v.pitch,y:r.y+v.y+v.cell*.5}});
  await p.mouse.move(point.x,point.y);await p.mouse.down();await p.mouse.move(point.to,point.y,{steps:8});
  await p.locator('#shaft-chart').dispatchEvent('pointercancel',{pointerId:1});await p.mouse.up();await check();assert.equal((await layout()).order[0],1);
  await p.keyboard.press('Escape');await check();assert.deepEqual(await snapshot(),original);
  passed.push('直接拖黑白直列與 pointercancel／Esc 中斷，正式結果不變');
  await p.locator('#collapse-input').click();await p.waitForFunction(()=>document.querySelector('#app-main').classList.contains('collapsed'));await settle();await check();
  await p.screenshot({path:path.join(root,'.verification/v0.4.1/paired-16-shafts.png'),fullPage:true});
  await p.locator('#collapse-input').click();await p.waitForFunction(()=>!document.querySelector('#app-main').classList.contains('collapsed'));await settle();
  await p.locator('#source').evaluate((el,s)=>{el.value=Array(8).fill(s).join('\n');el.dispatchEvent(new Event('input',{bubbles:true}))},source);
  await p.locator('#draw').click();await p.waitForFunction(()=>!document.querySelector('#draw').disabled);await check();
  await p.locator('#reorder-shafts').click();await check();assert.equal((await layout()).allRows,true);await p.locator('#shaft-order-cancel').click();
  passed.push('收合輸入區及 128 緯長圖重新適合畫面；重排仍顯示全部緯列');
  await p.setViewportSize({width:1920,height:1200});await p.locator('#collapse-input').click();await check();
  await p.locator('#reorder-shafts').click();await check();
  const margin=await p.locator('#shaft-chart').evaluate(c=>{const r=c.getBoundingClientRect(),v=c.testView;return{x:r.right-3,to:r.x+v.x+.5*v.pitch,y:r.y+v.y+v.cell*.5,right:r.x+v.x+v.cols*v.pitch}});
  assert.ok(margin.x>margin.right+2,'fixture has a blank margin right of the shaft columns');
  await p.mouse.move(margin.x,margin.y);await p.mouse.down();await p.mouse.move(margin.to,margin.y,{steps:8});await p.mouse.up();
  assert.deepEqual((await check()).order,Array.from({length:16},(_,i)=>i+1),'blank margin must not pick up the last shaft');
  await p.locator('#shaft-order-cancel').click();
  passed.push('Shafts 黑白格右方空白區不會誤抓最後一軸');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/v0.4.1/chart-layout-report.json'),JSON.stringify({date:new Date().toISOString(),browser:await browser.version(),passed},null,2));console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
