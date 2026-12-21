'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const packages = process.env.WEAVE_TEST_PACKAGES || path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium} = require(path.join(packages,'playwright'));

async function run(){
 const browser = await chromium.launch({
  executablePath: process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless:true
 });
 try {
  const page = await browser.newPage({viewport:{width:1366,height:640}});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  const loc = s=>page.locator(s);
  const press = key=>page.keyboard.press(key);
  const mode = ()=>loc('.draw-tools [aria-pressed=true]').getAttribute('data-mode');
  const finish = async disabled=>{
   for(const id of ['generate-text','generate-compact'])assert.equal(await loc('#'+id).isDisabled(),disabled);
  };
  const settle = ()=>page.evaluate(async()=>{
   await new Promise(requestAnimationFrame);
   await Promise.all(document.querySelector('#app-main').getAnimations().map(a=>a.finished));
  });
  const shot = async name=>{
   if(process.env.UI5_DIR)await page.screenshot({path:path.join(process.env.UI5_DIR,name+'.png')});
  };
  const layout = async desktop=>{
   const boxes = await loc('.drawing-tool-layout button:visible,#drawing-grid,.mark-tip').evaluateAll(nodes=>nodes.map(n=>{
    const r=n.getBoundingClientRect();
    return {id:n.id,x:r.x,y:r.y,right:r.right,bottom:r.bottom};
   }));
   for(const b of boxes){
    assert.ok(b.x>=0 && b.right<=page.viewportSize().width,JSON.stringify(b));
    if(desktop)assert.ok(b.y>=0 && b.bottom<=640,JSON.stringify(b));
   }
   if(desktop){
    const at = id=>boxes.find(b=>b.id===id);
    assert.ok(Math.abs(at('undo').y-at('fill-all').y)<3);
    assert.ok(at('fill-all').bottom<=at('custom-mark-color').y);
    assert.ok(at('clear-marks').bottom<=at('drawing-grid').y);
    assert.ok(await loc('#drawing-grid').evaluate(n=>n.getBoundingClientRect().bottom<=n.closest('.result-panel').getBoundingClientRect().bottom));
   }
  };
  await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  await press('b');
  assert.equal(await mode(),'toggle');
  await loc('[data-tab="drawing-panel"]').click();
  assert.equal(await loc('#generate-compact').isVisible(),false);
  assert.equal(await loc('#generate-text').isVisible(),true);
  assert.ok(await page.evaluate(()=>document.querySelector('#generate-text').onclick===document.querySelector('#generate-compact').onclick));
  assert.equal(await loc('#inspection-status').innerText(),'編輯模式');
  assert.equal(await loc('#mark-presets button').count(),4);
  assert.ok(await loc('#generate-text').evaluate(n=>n.getBoundingClientRect().bottom<=n.closest('.input-panel').getBoundingClientRect().bottom));
  await layout(true);
  await shot('drawing-1366x640');
  for(const [key,value] of [['b','paint'],['e','erase'],['t','toggle']]){
   await press(key);
   assert.equal(await mode(),value);
  }
  await loc('[data-mode=paint] kbd').click();
  assert.equal(await mode(),'paint');
  await loc('#fill-all').click();
  await loc('#warp-count').focus();
  await press('e');
  await press('Control+z');
  assert.equal(await mode(),'paint');
  assert.ok(await loc('#undo').isEnabled());
  await loc('#custom-mark-color').click();
  await loc('#mark-color').focus();
  await press('t');
  assert.equal(await mode(),'paint');
  await press('Escape');
  await loc('#drawing-grid').focus();
  for(const redo of ['Control+y','Control+Shift+z']){
   await press('Control+z');
   assert.ok(await loc('#redo').isEnabled());
   await press(redo);
   assert.ok(await loc('#redo').isDisabled());
  }
  await loc('#collapse-drawing-input').click();
  await settle();
  await loc('#generate-compact').waitFor();
  await loc('#generate-compact').hover();
  assert.equal(await loc('#generate-text').isVisible(),false);
  await finish(false);
  await layout(true);
  await shot('collapsed-1366x640');
  await loc('#inspection-mode').click();
  await finish(true);
  assert.equal(await loc('#inspection-status').innerText(),'檢查模式');
  await press('e');
  assert.equal(await mode(),'paint');
  await loc('#drawing-grid').click({button:'right'});
  assert.ok(await loc('#clear-marks').isEnabled());
  await press('Control+z');
  assert.ok(await loc('#clear-marks').isDisabled());
  assert.ok(await loc('#undo').isDisabled());
  await press('Control+z');
  await press('Control+y');
  assert.ok(await loc('#clear-marks').isEnabled());
  await shot('inspection-1366x640');
  await loc('#collapse-drawing-input').click();
  await settle();
  await finish(true);
  await loc('#inspection-mode').click();
  await finish(false);
  await page.setViewportSize({width:800,height:640});
  await loc('#drawing-fit').click();
  await layout(false);
  await shot('drawing-800x640');
  await loc('#collapse-drawing-input').click();
  await settle();
  await loc('#generate-compact').hover();
  await layout(false);
  await shot('collapsed-800x640');
  // Capture both buttons even if a small draft finishes within one task.
  await page.evaluate(()=>{
   const buttons = ['generate-text','generate-compact'].map(id=>document.getElementById(id));
   window.lockChanges = buttons.map(button=>{
    const values = [];
    new MutationObserver(records=>values.push(...records.map(r=>r.oldValue)))
     .observe(button,{attributes:true,attributeFilter:['disabled'],attributeOldValue:true});
    return values;
   });
  });
  await loc('#generate-compact').click();
  await loc('#formal-sync').getByText('文字與紋版已同步').waitFor({timeout:5000});
  assert.equal(await loc('#drawing-panel').isVisible(),false);
  const [main,compact] = await page.evaluate(()=>window.lockChanges);
  assert.deepEqual(main,compact);
  assert.ok(main.includes(null) && main.includes(''));
  await finish(false);
  assert.deepEqual(errors,[]);
  console.log('UI-5 Edge '+browser.version()+' toolbar, shortcuts, inspection and shared generation passed');
 } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
