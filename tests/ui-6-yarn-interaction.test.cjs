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
 await loc('#threading').fill('1.2.3.4.5.6.7.8.7.6.5.4.3.2.1.2.3.4.5.6.7.8.7.6');
 await loc('#source').fill(Array.from({length:16},(_,i)=>[1,4,6].map(j=>1+(j+i)%8).sort().join('.')).join('\n'));
 await click('#draw');await loc('#summary').getByText(/24 經/).first().waitFor();await p.waitForTimeout(200);
 const key=k=>p.keyboard.press(k),cells=loc('#yarn-grid .yarn-cell');
 const check=async()=>{
  await p.waitForTimeout(230);
  const sizes=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('.workspace-column,.result-panel,#input-panel,#drawing-panel,#yarn-editor,#yarn-scroll,#yarn-scroll-weft')].filter(n=>n.clientHeight).map(n=>[n.id||n.className,n.scrollHeight-n.clientHeight]));
  assert.ok(sizes.every(([,diff])=>diff<=1),JSON.stringify(sizes));
 };
 await check();
 await click('#yarn-toggle');
 for(const [axis,entries]of [['warp',[['N1',10],['W2',2]]],['weft',[['G3',6],['B4',2]]]]){
  await click('[data-yarn-axis='+axis+']');
  for(const [code,count]of entries){
   await click('#yarn-add');
   const field=loc('.yarn-row.active [data-field=yarnCode]').last();
   assert.ok(await field.evaluate(n=>n===document.activeElement));
   await field.fill(code);await key('Tab');
   await loc('.yarn-row.active [data-field=count]').last().fill(String(count));await key('Enter');
  }
  const row=loc('.yarn-row.active .yarn-cell');
  await row.first().click();await row.last().click({modifiers:['Shift']});
  assert.equal(await loc('.yarn-cell.selected').count(),2);
  await click('#yarn-group');
  await click('#yarn-confirm'+(axis==='warp'?'':'-weft'));
 }
 await check();
 const first=cells.first(),code=first.locator('[data-field=yarnCode]'),count=first.locator('[data-field=count]');
 const active=async()=>p.evaluate(()=>[document.activeElement.closest('.yarn-cell')?.dataset.index,document.activeElement.dataset.field]);
 await first.click();assert.deepEqual(await active(),['0',undefined]);
 const snapshot=()=>p.evaluate(()=>['warp','weft'].map(axis=>[Weave.yarnData.getApplied(axis),Weave.yarnData.catalog(axis)]));
 await first.focus();await key('Enter');assert.deepEqual(await active(),['0','yarnCode']);
 await key('Shift+Tab');assert.ok(!await loc('.yarn-cell input:focus').count());
 await cells.last().focus();await key('F2');await key('Tab');await key('Tab');
 assert.ok(!await loc('.yarn-cell input:focus').count());
 await first.focus();await key('Space');
 const box=await first.boundingBox();
 await p.mouse.move(box.x+18,box.y+8);await p.mouse.down();
 await p.mouse.move(box.x+21,box.y+8);
 assert.equal(await loc('.sorting').count(),0);
 await p.mouse.move(box.x+25,box.y+8);
 assert.equal(await loc('.sorting').count(),1);
 await key('Escape');await p.mouse.up();
 assert.equal(await loc('.sorting').count(),0);
 await first.click();await cells.last().click({modifiers:['Shift']});
 assert.equal(await loc('.selected.yarn-cell').count(),2);
 await first.click({modifiers:['Shift']});assert.equal(await loc('.selected.yarn-cell').count(),1);
 await first.focus();await key('Space');
 const before=await snapshot();
 await key('F2');assert.deepEqual(await active(),['0','yarnCode']);
 await key('Tab');assert.deepEqual(await active(),['0','count']);
 await key('Tab');assert.deepEqual(await active(),['1','yarnCode']);
 await key('Shift+Tab');assert.deepEqual(await active(),['0','count']);
 await count.fill('987');await key('Escape');
 assert.equal(await count.inputValue(),'10');assert.ok(await loc('#yarn-delete').isEnabled());
 await first.dblclick({position:{x:24,y:7}});assert.deepEqual(await active(),['0','yarnCode']);
 assert.equal(await code.evaluate(n=>n.selectionEnd-n.selectionStart),2);
 await code.fill('long-code-123456789');await key('Escape');assert.equal(await code.inputValue(),'N1');
 assert.deepEqual(await snapshot(),before);assert.equal(await loc('#yarn-dirty').innerText(),'已套用');
 await first.dblclick({position:{x:25,y:28}});assert.deepEqual(await active(),['0','count']);
 await key('Enter');await key('Space');await check();
 await p.mouse.move(10,10);await shot('main-open-1366x599');
 await click('#yarn-toggle');await check();await shot('main-folded-1366x599');
 await click('#chart-simulation-tab');await check();await shot('simulation-1366x599');
 await click('[data-tab=drawing-panel]');await click('#load-current');await click('#yarn-toggle');await click('#drawing-fit');
 await p.mouse.move(10,10);await check();await shot('drawing-1366x599');
 for(const width of [1366,800]){
  await p.setViewportSize({width,height:640});await p.waitForTimeout(300);
  await shot('drawing-'+width+'x640');
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
