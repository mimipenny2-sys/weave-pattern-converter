'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
const root=path.resolve(__dirname,'..'),out=process.env.R3_OUTPUT;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
 const p=await browser.newPage({offline:true,viewport:{width:1366,height:599}});
 p.setDefaultTimeout(5000);
 const errors=[],loc=s=>p.locator(s),click=s=>loc(s).click();
 p.on('pageerror',e=>errors.push(e.message));
 const legacy=(process.env.R3_BEFORE==='1'?'':'#save-project, #save-project-as, #load-demo, .demo-link, ')+'#text-panel input, #text-panel textarea, #text-panel select, #text-panel button, #yarn-editor input, #yarn-editor button, .tabs button, #drawing-panel button, #drawing-panel input, #drawing-input-panel button, #drawing-input-panel input, #copy-actual, #copy-shaft, #xlsx-actual, #xlsx-shaft, #copy-front, #copy-back, #xlsx-front, #xlsx-back, #reorder-shafts';
 const baseline=process.env.R3_BEFORE==='1';
 await p.addInitScript(()=>{
  localStorage.setItem('weave.markColorHistory.v1','["#123456","#654321"]');
  const freeze=Object.freeze;
  Object.freeze=function(api){
   if(!api?.buildModel||!api.flipModel)return freeze(api);
   return freeze({...api,async buildModel(...args){
    await new Promise(resolve=>window.releaseBuild=resolve);
    if(window.failBuild)throw Error('R3 failure');
    return api.buildModel(...args);
   }});
  };
 });
 await p.goto(pathToFileURL(path.join(root,'index.html')).href);
 async function shots(name){
  if(!process.env.R3_SHOTS)return;
  for(const [width,height] of [[1366,599],[1366,640],[800,640]]){
   await p.setViewportSize({width,height});await p.mouse.move(0,0);
   await p.waitForTimeout(500);
   await p.screenshot({path:path.join(process.env.R3_SHOTS,width+'x'+height+'-'+name+'.png'),animations:'disabled',caret:'hide'});
  }
  await p.setViewportSize({width:1366,height:599});await p.waitForTimeout(220);
 }
 const results={};
 const snapshot=()=>p.evaluate(({legacy,baseline})=>{
  const controls=[...document.querySelectorAll('input,textarea,select,button')];
  const targets=[...document.querySelectorAll(legacy)].filter(e=>!e.hasAttribute('data-unlocked'));
  const marked=[...document.querySelectorAll('[data-lock-during-busy]:not([data-unlocked])')];
  if(!baseline&&(targets.length!==marked.length||targets.some((e,i)=>e!==marked[i])))throw Error('lock target mismatch '+targets.filter(e=>!marked.includes(e)).map(e=>e.outerHTML));
  return controls.map((e,i)=>[e.id||(e.matches('.demo-link')?'demo-link':'')||[[...(e.closest('[id]')||document).querySelectorAll('input,textarea,select,button')].indexOf(e),e.closest('[id]')?.id,e.tagName,e.name,e.className,e.getAttribute('aria-label'),e.dataset.side,e.dataset.color,e.dataset.yarnColor,e.dataset.field,e.textContent.trim()].join('|'),e.disabled,targets.includes(e)]);
 },{legacy,baseline});
 async function check(name,outcome){
  const before=await snapshot();
  await p.evaluate(outcome=>{
   window.failBuild=outcome==='failure';
   window.done=document.querySelector('#draw').onclick();
  },outcome);
  await p.waitForFunction(()=>typeof window.releaseBuild==='function');
  const busy=await snapshot();
  if(name==='populated'){
   await p.evaluate(()=>document.querySelector('#custom-mark-color').onclick());
   results.rebuilt=await snapshot();
   await p.keyboard.press('Escape');
  }
  assert.deepEqual(busy,before.map(([key,disabled,target])=>[key,disabled||target,target]));
  if(outcome==='cancel')await p.evaluate(()=>document.querySelector('#cancel-build').click());
  const ok=await p.evaluate(()=>{releaseBuild();delete window.releaseBuild;return window.done});
  assert.equal(Boolean(ok),outcome==='success');
  const after=await snapshot();
  if(outcome!=='success')assert.deepEqual(after,before);
  for(const [key,disabled,target] of before)if(target&&key!=='reorder-shafts')assert.equal(after.find(row=>row[0]===key)?.[1],disabled,key);
  results[name]={before,busy,after};
 }
 await loc('#source').fill('1\n2');
 await check('empty','success');await shots('text');
 await click('#yarn-toggle');
 for(const axis of ['warp','weft']){
  await click('[data-yarn-axis='+axis+']');
  for(const code of axis==='warp'?['N1','W2']:['G3','B4']){
   await click('#yarn-add');
   await loc('.yarn-row.active [data-field=yarnCode]').last().fill(code);
   await p.keyboard.press('Tab');
   await loc('.yarn-row.active [data-field=count]').last().fill('2');
   await p.keyboard.press('Enter');
  }
  const cells=loc('.yarn-row.active .yarn-cell');
  await cells.first().click();await cells.last().click({modifiers:['Shift']});
  await click('#yarn-group');
  await click(axis==='warp'?'#yarn-confirm':'#yarn-confirm-weft');
 }
 await click('[data-tab=drawing-panel]');
 await click('#custom-mark-color');await p.keyboard.press('Escape');
 await click('[data-tab=text-panel]');
 await p.evaluate(()=>document.querySelector('#pattern-select').replaceChildren(new Option('A'),new Option('B')));
 for(const [selector,n] of Object.entries({'[data-field=yarnCode]':4,'[data-field=count]':4,'[data-repeat]':2,'[data-boundary].left':2,'[data-boundary].right':2,'[data-yarn-color]':4,'#mark-color-history button':2,'#pattern-select option':2}))assert.equal(await loc(selector).count(),n,selector);
 await shots('yarn');
 await check('populated','cancel');
 await check('retry','success');
 await click('[data-tab=drawing-panel]');
 await shots('drawing');
 await check('drawing','failure');
 if(out)fs.writeFileSync(path.join(out,'lock.json'),JSON.stringify(results));
 console.log('lock snapshots passed',Object.keys(results));
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
