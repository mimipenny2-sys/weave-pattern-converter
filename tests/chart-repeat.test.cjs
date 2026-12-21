'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const weave=[[1,0,1,0],[0,1,0,0],[1,1,1,0],[0,0,0,1]];
const warp=['#a42a61','#188a69','#171d3a','#a45024','#334ed2','#56294f'];
const weft=['#fff4bb','#ffffff','#4562d3'];
const shaft=[1,2,1,3];

const colorAt=(colors,index)=>colors[(index%colors.length+colors.length)%colors.length];
const tileStart=count=>Math.floor((count-1)/2)*4;
const weftStart=(side,count)=>side==='back'?tileStart(count):count*4-tileStart(count)-4;

function expected(side,h,v,rotated,warpColors=warp,weftColors=weft) {
 const rows=v*4,cols=h*4;
 return Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
  const row=side==='back'?(rotated?rows-1-r:r):(rotated?r:rows-1-r);
  const col=rotated?cols-1-c:c;
  const mark=weave[row%4][col%4];
  if(side==='actual')return mark?'#1f2b3b':'#ffffff';
  return (side==='back'?!mark:mark)
   ?colorAt(warpColors,col-tileStart(h))
   :colorAt(weftColors,row-weftStart(side,v));
 }));
}
async function painted(popup,selector='canvas') {
 return popup.locator(selector).first().evaluate(el=>{
  const v=el.testView,d=v.win.devicePixelRatio||1,w=el.width/d,h=el.height/d,ctx=el.getContext('2d');
  const {x,y,rows,cols,cell,rotated}=v;
  const rgb=(a,b)=>{
   const color=ctx.getImageData(Math.floor((rotated?w-a:a)*d),Math.floor((rotated?(v.type==='actual'?2*y+rows*cell-b:h-b):b)*d),1,1).data;
   return '#'+[...color.slice(0,3)].map(n=>n.toString(16).padStart(2,'0')).join('');
  };
  const marks=Array.from({length:rows},(_,r)=>Array.from({length:cols},(_,c)=>{
   const vr=rotated?rows-1-r:r,vc=rotated?cols-1-c:c;
   return rgb(x+(vc+.5)*cell,y+(vr+.5)*cell);
  }));
  const bands=v.type==='actual'&&v.yarnColors?{
   warp:Array.from({length:cols},(_,c)=>rgb(x+(c+.5)*cell,rotated?y+rows*cell+5:y-5)),
   weft:Array.from({length:rows},(_,r)=>rgb(x-40,y+(rows-r-.5)*cell)),
  }:null;
  return {marks,bands,labels:el.testLabels};
 });
}
const dimension=p=>p.locator('canvas').first().evaluate(el=>{
 const v=el.testView;
 return {rows:v.rows,cols:v.cols,unitRows:v.data.length,unitCols:v.data[0].length,cell:v.cell,x:v.x,y:v.y,rotated:v.rotated};
});
async function checkFrame(p,h,v,rotated) {
 const canvas=p.locator('canvas').first(),g=await dimension(p);
 const bounds=await canvas.evaluate(el=>el.testFrame);
 assert.ok(bounds);
 const {x,y,cell}=g,unitWidth=g.unitCols*cell,unitHeight=g.unitRows*cell;
 const expected=[x+Math.floor((h-1)/2)*unitWidth,y+(rotated&&await canvas.evaluate(el=>el.testView.type==='actual')?Math.ceil:Math.floor)((v-1)/2)*unitHeight,unitWidth,unitHeight];
 bounds.rect.forEach((n,i)=>assert.ok(Math.abs(n-expected[i])<1e-6));
 assert.equal(Math.sign(bounds.transform.a),rotated?-1:1);
}
async function main() {
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1050}}),page=await context.newPage(),errors=[],checks=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 const mode=(type,value)=>page.locator('[data-simulation='+type+'][data-simulation-mode='+value+']');
 const rotate=type=>page.locator('[data-rotate='+type+']');
 const preview=(p,value)=>p.locator('[data-color='+value+']');
 const rotatePopup=p=>p.locator('[data-a=rotate]');
 const input=(p,axis)=>p.locator('[data-repeat='+axis+']');
 async function generate(rows,threading='1.2.1.3',width=4) {
  await page.locator('#source').fill(rows);
  await page.locator('#threading').fill(threading);
  await page.locator('#draw').click();
  await page.waitForFunction(n=>document.querySelector('#summary').textContent.includes(n+' 經')&&!document.querySelector('#draw').disabled,width);
 }
 async function open(type) {
  await page.locator(type==='actual'||type==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
  const [p]=await Promise.all([page.waitForEvent('popup'),page.locator('[data-expand='+type+']').click()]);
  await p.waitForFunction(()=>!!document.querySelector('canvas')?.testView?.data);
  return p;
 }
 async function repeat(p,h,v) {
  for(const [axis,value] of [['horizontal',h],['vertical',v]]){
   await input(p,axis).fill(String(value));
   await input(p,axis).press('Tab');
  }
  const d=await dimension(p);
  assert.deepEqual([d.cols,d.rows,d.unitCols,d.unitRows],[h*4,v*4,4,4]);
 }
 async function setColor(code,value) {
  await page.locator('.yarn-row.active [data-yarn-color="'+code+'"]').evaluate((el,value)=>{
   el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
 }
 async function configure(axis,codes,colors) {
  await page.locator('[data-yarn-axis='+axis+']').click();
  for(let i=0;i<codes.length;i++){
   await page.locator('#yarn-add').click();
   await page.locator('.yarn-row.active .yarn-cell').last().locator('[data-field=yarnCode]').fill(codes[i]);
   await setColor(codes[i],colors[i]);
  }
  await page.locator('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)').click();
 }
 try {
  await page.goto(pathToFileURL(path.join(root,'index.html')).href); await page.click('#yarn-toggle');
  await page.evaluate(()=>{
   const proto=Weave.charts.MatrixCanvas.prototype,setData=proto.setData,draw=proto.draw;
   proto.setData=function(...args){this.canvas.testView=this;return setData.apply(this,args);};
   proto.draw=function(...args){
    const el=this.canvas,ctx=el.getContext('2d');
    if(!el.recorded){
     const rect=ctx.strokeRect,text=ctx.fillText;
     ctx.strokeRect=function(...v){
      if(this.strokeStyle==='#f4bd4b')el.testFrame={rect:v,transform:this.getTransform().toJSON()};
      return rect.apply(this,v);
     };
     ctx.fillText=function(...v){
      el.testLabels.push({value:v[0],x:v[1],y:v[2],baseline:this.textBaseline});
      return text.apply(this,v);
     };
     el.recorded=true;
    }
    el.testLabels=[];
    return draw.apply(this,args);
   };
  });
  assert.equal(await page.locator('[data-expand=shaft]').count(),0);
  assert.equal(await page.locator('[data-expand=front]').isDisabled(),true);
  await generate('1\n2\n1.2\n3');
  const fallback=await open('back');
  assert.equal(await preview(fallback,'mono').getAttribute('aria-pressed'),'true');
  await preview(fallback,'color').click();
  assert.deepEqual((await painted(fallback)).marks,expected('back',3,3,false,['#203764'],['#ffffff']));
  await fallback.close();

  await configure('warp',['T','T2','T3','N','CD','P'],warp);
  await configure('weft',['T','W','C'],weft);
  await mode('front','color').click();
  await rotate('front').click();
  const front=await open('front');
  assert.equal(await input(front,'horizontal').inputValue(),'3');
  assert.equal(await input(front,'vertical').inputValue(),'3');
  assert.equal(await preview(front,'color').getAttribute('aria-pressed'),'true');
  assert.equal(await rotatePopup(front).getAttribute('aria-pressed'),'true');
  assert.deepEqual((await painted(front)).marks,expected('front',3,3,true));
  await checkFrame(front,3,3,true);
  await rotatePopup(front).click();
  assert.deepEqual((await painted(front)).marks,expected('front',3,3,false));
  for(const [h,v] of [[1,1],[2,3],[4,2],[5,5]]){
   await repeat(front,h,v);
   assert.deepEqual((await painted(front)).marks,expected('front',h,v,false));
   await checkFrame(front,h,v,false);
  }
  await repeat(front,4,2);
  await preview(front,'mono').click();await rotatePopup(front).click();
  await checkFrame(front,4,2,true);
  await front.locator('[data-a=in]').click();
  await checkFrame(front,4,2,true);
  const geom=await dimension(front);
  const box=await front.locator('canvas').first().boundingBox();
  await front.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await front.mouse.down();
  await front.mouse.move(box.x+box.width/2+25,box.y+box.height/2+14,{steps:3});
  await front.mouse.up();
  const panned=await dimension(front);
  assert.ok(Math.abs(geom.x-panned.x-25)<1e-6&&Math.abs(geom.y-panned.y-14)<1e-6);
  await checkFrame(front,4,2,true);
  assert.equal(await rotate('front').getAttribute('aria-pressed'),'true');
  assert.equal(await mode('front','color').getAttribute('aria-pressed'),'true');
  for(const value of ['0','-1','1.5','','33']){
   await input(front,'horizontal').fill(value);
   await input(front,'horizontal').press('Tab');
   assert.equal(await input(front,'horizontal').getAttribute('aria-invalid'),'true');
   assert.match(await front.locator('#repeat-error').innerText(),/1～32/);
   assert.deepEqual(await dimension(front),panned);
  }
  await repeat(front,32,32);
  assert.equal(await front.locator('#repeat-error').innerText(),'');
  assert.equal(await front.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  checks.push('次數、無效及超限保留預覽、框線含奇偶與旋轉、視窗縮放平移及獨立模式');

  const back=await open('back');
  await preview(back,'color').click();
  assert.deepEqual((await painted(back)).marks,expected('back',3,3,false));
  await rotatePopup(back).click();
  assert.deepEqual((await painted(back)).marks,expected('back',3,3,true));
  await checkFrame(back,3,3,true);
  await back.close();
  const actual=await open('actual');
  await preview(actual,'color').click();
  const actualImage=await painted(actual);
  assert.deepEqual(actualImage.marks,expected('actual',3,3,false));
  assert.deepEqual(actualImage.bands.warp,Array.from({length:12},(_,i)=>colorAt(warp,i-4)));
  assert.deepEqual(actualImage.bands.weft,Array.from({length:12},(_,i)=>colorAt(weft,i-4)));
  const dim=await dimension(actual);
  const labels=actualImage.labels.filter(l=>typeof l.value==='number'&&l.baseline==='top'&&l.y===dim.y+dim.rows*dim.cell+25);
  assert.deepEqual(labels,[]);
  const points=await actual.locator('canvas').first().evaluate(el=>{
   const v=el.testView,ctx=el.getContext('2d'),d=devicePixelRatio;
   return Array.from({length:v.cols},(_,c)=>1+Array.from({length:3},(_,i)=>
    ctx.getImageData((v.x+(c+.5)*v.pitch)*d,(v.headerBottom-(i+.5)*v.threadHeight/3)*d,1,1).data[0]).findIndex(red=>red<100));
  });
  assert.deepEqual(points,Array.from({length:12},(_,i)=>shaft[i%4]));
  assert.notEqual(actualImage.bands.warp[0],actualImage.bands.warp[2]);
  await rotatePopup(actual).click();
  const hit=await actual.locator('canvas').first().evaluate(el=>{
   const v=el.testView,b=el.getBoundingClientRect();
   return {x:b.right-v.x-v.cell*4.5,y:b.top+v.y+v.cell*6.5};
  });
  await actual.mouse.move(hit.x,hit.y);
  const hover=await actual.locator('canvas').first().evaluate(el=>{
   const v=el.testView,{x,y,cell}=v,d=v.win.devicePixelRatio||1;
   const layer=v.yarnHints.overlay,ctx=layer.getContext('2d');
   const sample=(a,b)=>'#'+Array.from(ctx.getImageData(
    Math.floor(layer.width-a*d),Math.floor((2*y+v.rows*cell-b)*d),1,1
   ).data.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('');
   return {hit:v.yarnHints.cellKey,warp:sample(x+4*cell+2,y+4.5*cell),weft:sample(x+3.5*cell,y+5*cell+2)};
  });
  assert.deepEqual(hover,{hit:'6:4',warp:warp[0],weft:weft[2]});
  assert.deepEqual((await painted(actual)).marks,expected('actual',3,3,true));
  await actual.close();
  checks.push('4×4 組織與 6／3 根配色循環逐格驗證、背面浮沉、Shaft 重複、旋轉色帶與高亮');

  for(const [side,selector] of Object.entries({front:'#simulation-front',back:'#simulation-back',actual:'#chart'})){
   await page.locator(side==='actual'||side==='shaft'?'#chart-pair-tab':'#chart-simulation-tab').click();
   await mode(side,'color').click();
   for(const rotated of [false,true]){
    if((await rotate(side).getAttribute('aria-pressed'))!==String(rotated))await rotate(side).click();
    const source=await painted(page,selector);
    const expanded=await open(side);
    for(const [h,v] of [[3,3],[4,2],[2,4],[5,5]]){
     await repeat(expanded,h,v);
     await checkFrame(expanded,h,v,rotated);
     const image=await painted(expanded);
     assert.deepEqual(image.marks,expected(side,h,v,rotated));
     const left=rotated?h*4-tileStart(h)-4:tileStart(h);
     const top=rotated?v*4-tileStart(v)-4:tileStart(v);
     assert.deepEqual(image.marks.slice(top,top+4).map(row=>row.slice(left,left+4)),source.marks);
     if(side==='actual'){
      const warpOrigin=tileStart(h),weftOrigin=weftStart(side,v);
      assert.deepEqual(image.bands.warp,Array.from({length:h*4},(_,i)=>colorAt(warp,i-warpOrigin)));
      assert.deepEqual(image.bands.weft,Array.from({length:v*4},(_,i)=>colorAt(weft,i-weftOrigin)));
      assert.deepEqual(image.bands.warp.slice(warpOrigin,warpOrigin+4),source.bands.warp);
      assert.deepEqual(image.bands.weft.slice(weftOrigin,weftOrigin+4),source.bands.weft);
     }
    }
    await expanded.close();
   }
  }
  checks.push('三張圖在 0°／180° 的 3×3、4×2、2×4、5×5 框內與主圖逐格一致，框外配色雙向延續');

  await repeat(front,3,3);
  await preview(front,'color').click();
  assert.deepEqual((await painted(front)).marks,expected('front',3,3,true));
  await page.locator('[data-yarn-axis=warp]').click();
  const changed='#cc184a';
  await setColor('T',changed);
  await generate('1.2\n2\n2\n3');
  assert.deepEqual((await painted(front)).marks,expected('front',3,3,true));
  assert.equal(await rotate('front').getAttribute('aria-pressed'),'false');
  const close=front.waitForEvent('close');
  await front.locator('[data-a=close]').click();await close;
  const reopened=await open('front');
  assert.equal(await preview(reopened,'mono').getAttribute('aria-pressed'),'true');
  assert.equal(await rotatePopup(reopened).getAttribute('aria-pressed'),'false');
  assert.deepEqual([await input(reopened,'horizontal').inputValue(),await input(reopened,'vertical').inputValue()],['3','3']);
  await preview(reopened,'color').click();
  // At this position the new weave has a warp float, while the old weave had a weft float.
  const latest=(await painted(reopened)).marks;
  assert.equal(latest[7][5],warp[1]);
  assert.equal(latest[5][4],weft[2]);
  assert.equal(latest[7][4],changed);
  assert.equal(latest[7][10],changed);
  await reopened.close();

  await page.setViewportSize({width:390,height:900});
  const narrow=await open('front');
  await narrow.setViewportSize({width:360,height:520});
  await narrow.locator('[data-a=fit]').click();
  assert.equal(await narrow.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight),true);
  await narrow.close();
  checks.push('主圖重生和改色後舊快照保留，重開重設 3×3 並繼承最新資料，窄版無溢出');
  await page.setViewportSize({width:1024,height:800});
  await generate(Array.from({length:512},(_,i)=>String(i%3+1)).join('\n'),
   Array.from({length:1024},(_,i)=>String(i%3+1)).join('.'),1024);
  const large=await open('front');
  for(const axis of ['horizontal','vertical']){
   await input(large,axis).fill('32');
   await input(large,axis).press('Tab');
  }
  await preview(large,'color').click();
  const limit=await dimension(large);
  assert.deepEqual([limit.cols,limit.rows,limit.unitCols,limit.unitRows],[32768,16384,1024,512]);
  assert.ok(limit.cell>0&&limit.cell<1);
  await large.close();
  checks.push('1024×512 原始矩陣在 32×32 預覽仍保留原尺寸，只按可見像素取值');
  assert.deepEqual(errors,[]);
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/chart-repeat-report.json'),JSON.stringify({browser:await browser.version(),checks},null,2));
  console.log(checks.join('\n'));
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
