'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1366,height:640}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(5000);
  await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  await p.click('#yarn-toggle');
  const row=key=>p.locator('[data-row='+key+']');
  assert.equal(await p.locator('#yarn-editor [role=tab]').count(),0);
  assert.ok(await p.evaluate(()=>new Set([...document.querySelectorAll('[id]')].map(e=>e.id)).size===document.querySelectorAll('[id]').length));
  for(const [key,count,color] of [['warp',3,'#abcd12'],['weft',5,'#123456']]){
   await row(key).locator('[data-yarn-axis]').click();
   await p.click('#yarn-add');
   await row(key).locator('[data-field=yarnCode]').fill('T');
   await row(key).locator('[data-field=count]').fill(String(count));
   await p.click('#yarn-group');
   await row(key).locator('[data-yarn-color]').evaluate((e,c)=>{e.value=c;e.dispatchEvent(new Event('input',{bubbles:true}))},color);
  }
  await p.click('#yarn-confirm');
  assert.equal(await p.innerText('#yarn-dirty-weft'),'尚未套用');
  await p.click('#yarn-confirm-weft');
  assert.deepEqual(await p.locator('[data-yarn-color]').evaluateAll(es=>es.map(e=>e.value)),['#abcd12','#123456']);
  assert.deepEqual(await p.evaluate(()=>['warp','weft'].map(k=>Weave.yarnData.expandApplied(k).length)),[6,10]);
  await row('warp').locator('[data-select]').click();
  assert.equal(await row('weft').locator('.selected').count(),0);
  await row('warp').locator('.yarn-cell').dragTo(row('weft').locator('.yarn-slot').last());
  assert.deepEqual(await p.locator('.yarn-row').evaluateAll(rs=>rs.map(r=>r.querySelectorAll('.yarn-cell').length)),[1,1]);
  for(const width of [1366,800]){
   await p.setViewportSize({width,height:640});
   await p.waitForTimeout(150);
   assert.ok(await p.evaluate(()=>{
    const dock=document.querySelector('#yarn-editor'),b=dock.getBoundingClientRect();
    return !dock.scrollTop&&dock.scrollWidth<=dock.clientWidth&&[...dock.querySelectorAll('.yarn-row, .yarn-transfer-actions button, .yarn-group')].every(e=>{
     const a=e.getBoundingClientRect();
     if(e.matches('#yarn-update,#yarn-update-weft'))return e.hidden&&a.height===0;
     return a.height&&a.top>=b.top&&a.bottom<=b.bottom+1&&a.right<=b.right;
    });
   }),String(width));
   if(process.env.WEAVE_UI4_OUTPUT){
    fs.mkdirSync(process.env.WEAVE_UI4_OUTPUT,{recursive:true});
    await p.screenshot({path:path.join(process.env.WEAVE_UI4_OUTPUT,'dual-'+width+'x640.png')});
   }
  }
  await p.click('[data-tab=drawing-panel]');
  if(await p.getAttribute('#yarn-toggle','aria-expanded')==='false')await p.click('#yarn-toggle');
  for(const width of [1366,800]){
   await p.setViewportSize({width,height:640});
   await p.waitForTimeout(150);
   assert.ok(await p.evaluate(()=>{
    const dock=document.querySelector('#yarn-editor'),b=dock.getBoundingClientRect();
    const buttons=dock.querySelectorAll('.yarn-transfer-actions button');
    return buttons.length===4&&[...buttons].every(e=>{
     const a=e.getBoundingClientRect();
     return a.height&&a.top>=b.top&&a.bottom<=b.bottom+1&&a.right<=b.right;
    });
   }),String(width));
  }
  await p.click('[data-tab=text-panel]');
  await row('weft').locator('[data-select]').click();
  await p.click('#yarn-insert-after');
  assert.equal(await row('weft').locator('.yarn-group .yarn-cell').count(),2);
  assert.equal(await row('warp').locator('.yarn-cell').count(),1);
  assert.equal(await p.isDisabled('#yarn-confirm-weft'),true);
  assert.equal(await p.isDisabled('#yarn-confirm'),false);
  for(const key of ['warp','weft']){
   await row(key).locator('[data-yarn-axis]').click();
   await p.evaluate(()=>{for(let i=0;i<8;i++)document.querySelector('#yarn-add').click()});
  }
  await p.evaluate(()=>{for(const e of document.querySelectorAll('#yarn-scroll,#yarn-scroll-weft'))e.scrollLeft=0});
  await p.click('#yarn-scroll-next-weft');
  await p.waitForFunction(()=>document.querySelector('#yarn-scroll-weft').scrollLeft>0);
  assert.equal(await p.locator('#yarn-scroll').evaluate(e=>e.scrollLeft),0);
  assert.deepEqual(errors,[]);
  console.log('Dual row selection, cycles, colors, apply, cross-row isolation, visibility and independent scrolling passed');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
