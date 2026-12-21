'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
 const p=await browser.newPage({offline:true,viewport:{width:1366,height:599}});
 p.setDefaultTimeout(4500);
 const errors=[],loc=s=>p.locator(s),click=s=>loc(s).click();
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
 const shot=async name=>{if(process.env.UI6_SHOTS){fs.mkdirSync(process.env.UI6_SHOTS,{recursive:true});await p.screenshot({path:path.join(process.env.UI6_SHOTS,name+'.png')})}};
 await p.evaluate(()=>{
  const proto=Weave.charts.MatrixCanvas.prototype,original=proto.setData;
  proto.setData=function(...args){this.canvas.testView=this;return original.apply(this,args)};
 });
 await loc('#threading').fill('1.2.3.4.5.6.7.8.7.6.5.4.3.2.1.2.3.4.5.6.7.8.7.6');
 await loc('#source').fill(Array.from({length:16},(_,i)=>[1,4,6].map(j=>1+(j+i)%8).sort().join('.')).join('\n'));
 await click('#draw');await loc('#summary').getByText(/24 經/).first().waitFor();await p.waitForTimeout(200);
 for(const width of [1366,800]){
  if(width===800)await p.setViewportSize({width,height:640});
  for(const tab of ['pair','simulation']){
   await click('#chart-'+tab+'-tab');
   for(const state of ['folded','open']){
    if((await loc('#yarn-toggle').getAttribute('aria-expanded')==='true')!==(state==='open'))await click('#yarn-toggle');
    await p.waitForTimeout(200);
    if(width===1366){
     const stats=await p.evaluate(()=>{
      const panel=document.querySelector('.result-panel');
      return [panel.scrollHeight-panel.clientHeight,...Array.from(panel.querySelectorAll('.zoom')).filter(z=>z.offsetWidth).map(z=>{
       const b=z.getBoundingClientRect(),c=z.parentElement.querySelector('canvas').getBoundingClientRect();
       const v=z.parentElement.querySelector('canvas').testView;
       const overlap=b.right>c.left+v.x-(v.pair?32:19)&&b.left<c.left+v.x+v.cols*v.pitch;
       return Math.max(overlap?c.bottom-b.top:0,c.left-b.left,b.right-c.right);
      })];
     });
     assert.ok(stats.length===3&&stats.every(d=>d<=1),tab+state+stats);
    }
    await shot(tab+'-'+width+'-'+state);
   }
  }
 }
 await p.setViewportSize({width:1366,height:599});
 for(const [name,cols] of [['free',5],['overlap',64]]){
  await loc('#threading').fill(Array.from({length:cols},(_,i)=>1+i%5).join('.'));
  await loc('#source').fill('1.3\n2.4\n3.5\n1.4\n2.5\n1.3\n2.4\n3.5\n1.4\n2.5');
  await click('#draw');
  await p.waitForFunction(n=>document.querySelector('#summary').textContent.includes(n+' 經')&&!document.querySelector('#draw').disabled,cols);
  for(const tab of ['pair','simulation']){
   await click('#chart-'+tab+'-tab');await p.waitForTimeout(250);
   const result=await p.evaluate(()=>[...document.querySelectorAll('#result-content .zoom')].filter(b=>b.offsetWidth).map(bar=>{
    const host=bar.parentElement,canvas=host.querySelector('canvas'),v=canvas.testView;
    return {inset:host.clientHeight-canvas.clientHeight,pitch:v.pitch,y:v.y,
     clear:bar.offsetTop>=canvas.clientHeight||bar.offsetLeft+bar.offsetWidth<=v.x-32||bar.offsetLeft>=v.x+v.cols*v.pitch};
   }));
   assert.deepEqual(result.map(v=>v.inset),name==='free'?[0,0]:[36,36],tab+' '+name);
   assert.ok(result.every(v=>v.clear));
   if(tab==='pair'){assert.equal(result[0].pitch,result[1].pitch);assert.equal(result[0].y,result[1].y)}
   await shot(tab+'-'+name+'-1366x599');
   if(name==='free'){
    const canvas=loc(tab==='pair'?'#chart':'#simulation-front'),box=await canvas.boundingBox();
    const start=box.x+box.width/2,y=box.y+box.height/2;
    await p.mouse.move(start,y);await p.mouse.down();
    const delta=await canvas.evaluate(c=>{
     const bar=c.parentElement.querySelector('.zoom'),v=c.testView;
     return v.pair?bar.offsetLeft+bar.offsetWidth-24-v.x:bar.offsetLeft+24-v.x-v.cols*v.pitch;
    });
    await p.mouse.move(start+delta,y,{steps:10});await p.mouse.up();
    assert.ok(await canvas.evaluate(c=>{
     const bar=c.parentElement.querySelector('.zoom'),v=c.testView;
     return v.x<bar.offsetLeft+bar.offsetWidth&&v.x+v.cols*v.pitch>bar.offsetLeft;
    }));
    await shot(tab+'-panned-1366x599');
    assert.ok(await canvas.evaluate(c=>c.parentElement.clientHeight-c.clientHeight===36));
    await click('[data-controls='+(tab==='pair'?'actual':'front')+'] [data-z=fit]');
    assert.ok(await canvas.evaluate(c=>c.parentElement.clientHeight===c.clientHeight));
   }
  }
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
