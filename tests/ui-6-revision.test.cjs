'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
 const p=await browser.newPage({offline:true,viewport:{width:1366,height:599}});
 p.setDefaultTimeout(12000);
 const errors=[],loc=s=>p.locator(s),click=s=>loc(s).click();
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
 const shot=async name=>{if(process.env.UI6_SHOTS){fs.mkdirSync(process.env.UI6_SHOTS,{recursive:true});await p.screenshot({path:path.join(process.env.UI6_SHOTS,name+'.png')})}};
 await loc('#threading').fill('1.2.3.4.5.6.7.8.7.6.5.4.3.2.1.2.3.4.5.6.7.8.7.6');
 await loc('#source').fill(Array.from({length:16},(_,i)=>[1,4,6].map(j=>1+(j+i)%8).sort().join('.')).join('\n'));
 await click('#draw');await loc('#summary').getByText(/24 經/).first().waitFor();await p.waitForTimeout(200);
 await click('#yarn-toggle');
 const grid=loc('#yarn-grid'),cells=grid.locator('.yarn-cell'),group=grid.locator('.yarn-group');
 for(const name of ['A','B','C','D']){
  await click('#yarn-add');await cells.last().locator('[data-field=yarnCode]').fill(name);await p.keyboard.press('Enter');
 }
 await cells.nth(1).click();await cells.nth(3).click({modifiers:['Shift']});await click('#yarn-group');
 await group.locator('[data-repeat]').click();
 await group.locator('[data-repeat]').fill('3');await p.keyboard.press('Tab');
 assert.equal(await loc('#yarn-total').innerText(),'10 根');
 const layout=await group.evaluate(g=>{
  const box=s=>g.querySelector(s).getBoundingClientRect();
  const dock=document.querySelector('#yarn-editor');
  return [box('.yarn-group-heading').bottom<=box('.yarn-cell').top,
   box('[data-repeat]').bottom<=box('[data-field=yarnCode]').top,
   g.previousElementSibling.offsetWidth>=10,g.nextElementSibling.offsetWidth>=10,
   dock.offsetHeight+document.querySelector('#yarn-height-handle').offsetHeight===165,
   dock.scrollHeight===dock.clientHeight,document.querySelector('#yarn-scroll').scrollHeight===document.querySelector('#yarn-scroll').clientHeight,
   [...g.querySelectorAll('.yarn-boundary')].every(b=>b.querySelector('svg').getBoundingClientRect().width<=b.clientWidth)];
 });
 assert.ok(layout.every(Boolean),JSON.stringify(layout));
 await shot('cycle-label-1366x599');
 async function drag(index,side,expected,inside){
  const box=await cells.nth(index).boundingBox(),b=await group.boundingBox(),row=await loc('#yarn-scroll').boundingBox();
  const x={left:b.x-5,right:b.x+b.width+5,edge:b.x+4,rightEdge:b.x+b.width-4,tail:row.x+row.width-48}[side],y=box.y+box.height/2;
  await p.mouse.move(box.x+25,y);await p.mouse.down();await p.mouse.move(x,y,{steps:12});
  assert.equal(await grid.locator('.drop-target').count(),1,side);
  assert.ok(await group.locator('.yarn-boundary').evaluateAll(bs=>bs.every(b=>getComputedStyle(b).pointerEvents==='none')));
  await shot('drop-'+side+'-1366x599');await p.mouse.up();
  const names=el=>el.locator('[data-field=yarnCode]').evaluateAll(a=>a.map(n=>n.value).join(''));
  assert.equal(await names(grid),expected,side);assert.equal(await names(group),inside,side);
 }
 await drag(2,'left','ACBD','BD');
 await drag(0,'right','CBDA','BD');
 await drag(3,'edge','CABD','BD');
 await drag(1,'rightEdge','CBDA','BD');
 await drag(1,'tail','CDAB','D');
 await cells.first().dblclick({position:{x:20,y:27}});await cells.first().locator('[data-field=count]').fill('0');
 await p.keyboard.press('Enter');
 assert.ok(await loc('#yarn-message').isVisible());
 assert.ok(await loc('#yarn-message').evaluate(m=>{
  const r=m.getBoundingClientRect();
  return r.bottom<=innerHeight&&getComputedStyle(m).backgroundColor==='rgb(240, 220, 220)'&&[...document.querySelectorAll('button')].every(n=>{
   const b=n.getBoundingClientRect();return !b.width||b.right<=r.left||b.left>=r.right||b.top>=r.bottom||b.bottom<=r.top;
  });
 }));
 await shot('yarn-error-1366x599');
 for(const id of ['collapse-input','toggle-thread','yarn-toggle']){
  const control=loc('#'+id);
  for(const state of ['true','false']){
   assert.equal(await control.getAttribute('aria-expanded'),state);
   assert.ok(await control.getAttribute('title')&&await control.getAttribute('aria-label'));
   assert.equal(await control.locator('svg').count(),1);
   const icon=await control.locator('svg').boundingBox();
   assert.ok(icon.width>=12&&icon.height>=12,id+' '+state);
   await control.click();await p.waitForTimeout(250);
  }
 }
 await click('#yarn-toggle');await click('#collapse-input');await click('#toggle-thread');await p.waitForTimeout(280);
 await shot('collapse-icons-1366x599');
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
