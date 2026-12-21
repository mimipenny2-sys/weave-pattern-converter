'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
async function test(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const p=await browser.newPage({offline:true});
  p.setDefaultTimeout(5000);
  await p.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=value=>value?.createController&&value?.createStore&&value?.smallestPeriod?
    freeze({...value,createController(...args){return window.testYarn=value.createController(...args)}}):freeze(value);
  });
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  const tab=async name=>{
   await p.click('[data-tab='+name+'-panel]');
   if(await p.getAttribute('#yarn-toggle','aria-expanded')==='false')await p.click('#yarn-toggle');
  };
  await tab('drawing');
  await p.click('#create-drawing');
  for(const axis of ['warp','weft']){
   await p.click('[data-yarn-axis='+axis+']');
   await p.click('#yarn-add');
   const cell=p.locator('.yarn-row.active .yarn-cell').last();
   await cell.locator('[data-field=yarnCode]').fill('T');
   await cell.locator('[data-field=count]').fill('4');
   await p.click('.yarn-row.active :is(#yarn-confirm,#yarn-confirm-weft)');
   await p.evaluate(a=>{void window.testYarn.editThread(a,0)},axis);
   await p.fill('#yarn-thread-code',axis==='warp'?'A':'B');
   await p.click('#yarn-thread-dialog [value=save]');
  }
  for(const [width,height] of [[1366,599],[1366,640],[800,640]]){
   await p.setViewportSize({width,height});
   for(const mode of ['text','drawing']){
    await tab(mode);await p.waitForTimeout(200);
    await p.click('#yarn-toggle');
    const folded=await p.locator('#yarn-editor').boundingBox();
    assert.equal(folded.height,35,mode+' '+width+' folded');
    assert.equal((await p.innerText('#yarn-overview')).includes('請到繪製紋版頁更新'),mode==='text');
    await p.click('#yarn-toggle');
    for(const suffix of ['','-weft']){
     assert.equal(await p.isVisible('#yarn-update'+suffix),mode==='drawing');
     assert.equal(await p.isVisible('#yarn-confirm'+suffix),true);
     assert.equal(await p.innerText('#yarn-canvas-status'+suffix),'畫布 1 根待更新'+(mode==='text'?'，請到繪製紋版頁更新':''));
    }
    const layout=await p.evaluate(()=>{
     const host=document.querySelector('#yarn-editor');
     return {height:host.offsetHeight,overflow:host.scrollHeight-host.clientHeight,
      fit:[...document.querySelectorAll('.yarn-summary')].every(el=>el.scrollWidth<=el.clientWidth+1&&el.offsetHeight<=el.parentElement.offsetHeight)};
    });
    assert.ok(layout.fit&&!layout.overflow,JSON.stringify(layout));
    assert.equal(layout.height,width===1366?157:222,JSON.stringify(layout));
    console.log(width,height,mode,layout);
    if(process.env.FIX1_OUTPUT)await p.screenshot({path:path.join(process.env.FIX1_OUTPUT,mode+'-'+width+'x'+height+'.png')});
   }
  }
  await p.click('#yarn-update-weft');await p.click('#yarn-update-dialog [data-update-mode=canvas]');
  await p.waitForSelector('#yarn-update-dialog',{state:'hidden'});
  await tab('text');
  assert.equal(await p.isVisible('#yarn-canvas-status-weft'),false);
  assert.equal(await p.isVisible('#yarn-canvas-status'),true);
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1});
