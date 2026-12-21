'use strict';
// Observe rendered cells and committed chart output; never expose private draft state.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const bundled = path.resolve(path.dirname(process.execPath), '..', 'node_modules');
const {chromium} = require(path.join(process.env.WEAVE_TEST_PACKAGES || bundled, 'playwright'));

async function exercise(browser, directory, legacyFailurePage=false) {
 const page = await browser.newPage({viewport:{width:1440,height:1000}});
 const errors = [], observations = [];
 page.on('pageerror', e => errors.push(e.message));
 try {
  await page.addInitScript(() => {
   // Wrap the public calculation boundary before the application captures it.
   // The core API stays frozen; failure/cancellation doubles do not access drafts.
   const freeze=Object.freeze;
   Object.freeze=function(value) {
    if(value?.buildModel && value?.flipModel) {
     const build=value.buildModel;
     return freeze({...value,buildModel:(...args)=>(window.__testBuild||build)(...args)});
    }
    return freeze(value);
   };
   const original = HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext = function(...args) {
    const ctx = original.apply(this,args);
    if(this.id === 'drawing-grid' && ctx && !ctx.__observed) {
     ctx.__observed = true;
     const canvas = this, clear = ctx.clearRect, fill = ctx.fillRect;
     ctx.clearRect = function(...a) {canvas.__fills=[];return clear.apply(this,a)};
     ctx.fillRect = function(...a) {canvas.__fills.push({color:this.fillStyle,rect:a});return fill.apply(this,a)};
    }
    return ctx;
   };
  });
  await page.goto(pathToFileURL(path.join(directory,'index.html')).href);
  await page.evaluate(() => {
   const proto = Weave.charts.MatrixCanvas.prototype, original = proto.setData;
   proto.setData = function(data,options) {this.canvas.__view=this;return original.call(this,data,options)};
  });
  const click = selector => page.locator(selector).click();
  const idle = () => page.waitForFunction(() => !document.querySelector('#draw').disabled);
  const formal = () => page.locator('#chart').evaluate(c => c.__view.data.map(row=>[...row]));
  const cells = () => page.locator('#drawing-grid').evaluate(c => c.__fills.filter(f=>f.color==='#ffffff'||f.color==='#1f2b3b'));
  const values = async () => (await cells()).map(f=>f.color==='#1f2b3b'?1:0);
  const point = async (r,c,width=8) => {
   await page.locator('#drawing-grid').scrollIntoViewIfNeeded();
   return page.locator('#drawing-grid').evaluate((canvas,{r,c,width}) => {
    const cell=canvas.__fills.filter(f=>f.color==='#ffffff'||f.color==='#1f2b3b')[r*width+c];
    const box=canvas.getBoundingClientRect();
    return {x:box.x+cell.rect[0]+cell.rect[2]/2,y:box.y+cell.rect[1]+cell.rect[3]/2};
   },{r,c,width});
  };
  const paint = async (r,c,options) => {const p=await point(r,c);await page.mouse.click(p.x,p.y,options)};
  const fresh = async () => {
   await page.locator('#warp-count').fill('8');await page.locator('#weft-count').fill('8');
   await page.locator('#excel-paste').evaluate(el=>{const data=new DataTransfer();data.setData('text/html','<table>'+Array.from({length:8},()=>'<tr>'+Array(8).fill('<td bgcolor="white"></td>').join('')+'</tr>').join('')+'</table>');el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));});
  };
  const note = async name => observations.push({name,cells:await values()});
  await page.locator('#source').fill('1\n2\n1.2');
  await click('#draw');await idle();
  const initialFormal=await formal();
  await click('[data-tab="drawing-panel"]');await fresh();
  await click('#generate-text');
  assert.match(await page.locator('#drawing-error').innerText(),/沒有填色格/);
  assert.deepEqual(await formal(),initialFormal);
  await paint(1,1);await paint(1,1);
  assert.equal((await values()).reduce((a,b)=>a+b,0),0,'toggle twice');
  await click('[data-mode="paint"]');await paint(1,1);await paint(1,1);
  assert.equal((await values()).reduce((a,b)=>a+b,0),1,'paint is idempotent');
  await click('[data-mode="erase"]');await paint(1,1);
  assert.equal((await values()).reduce((a,b)=>a+b,0),0);
  await click('#fill-all');
  assert.ok((await values()).every(Boolean));
  let start=await point(1,1),end=await point(1,4);
  await click('[data-mode="erase"]');
  await page.mouse.move(start.x,start.y);await page.mouse.down();
  await page.mouse.move(end.x,end.y,{steps:12});await page.mouse.up();
  assert.equal((await values()).filter(v=>!v).length,4);
  await note('清除工具整段清除');await click('#undo');
  assert.ok((await values()).every(Boolean),'one undo restores a whole stroke');
  await click('#redo');assert.equal((await values()).filter(v=>!v).length,4);
  await click('#clear-all');await click('#undo');await note('清除全部可復原');

  for(const [name,last] of [['水平',[1,4]],['垂直',[4,1]],['斜線',[4,4]]]) {
   await fresh();await click('[data-mode="paint"]');await paint(1,1);
   end=await point(...last);await page.keyboard.down('Shift');await page.mouse.move(end.x,end.y);
   await page.mouse.click(end.x,end.y);await page.keyboard.up('Shift');
   assert.equal((await values()).filter(Boolean).length,4,name);
   await note(name);await click('#undo');
   assert.equal((await values()).filter(Boolean).length,1);
   await click('#redo');assert.equal((await values()).filter(Boolean).length,4);
  }
  await fresh();await paint(1,1);end=await point(4,4);
  await page.keyboard.down('Shift');await page.mouse.move(end.x,end.y);await page.keyboard.press('Escape');
  await page.mouse.click(end.x,end.y);await page.keyboard.up('Shift');
  assert.equal((await values()).filter(Boolean).length,2,'Escape clears line anchor');
  await paint(7,7);await click('#drawing-fit');
  assert.equal((await cells()).length,24*24);
  await click('#undo');await click('#drawing-fit');assert.equal((await cells()).length,64);
  await click('#redo');await click('#drawing-fit');assert.equal((await cells()).length,24*24);
  await note('增格與復原重做');

  await fresh();await paint(1,2);await paint(3,4);await paint(1,5);
  const draft=await values();
  await page.locator('#warp-count').fill('0');
  await page.locator('#create-drawing').evaluate(b=>b.onclick());
  assert.match(await page.locator('#drawing-error').innerText(),/正整數/);
  assert.deepEqual(await values(),draft);
  await page.locator('#warp-count').fill('8');
  await click('[data-tab="text-panel"]');assert.deepEqual(await formal(),initialFormal);
  assert.equal(await page.locator('#source').inputValue(),'1\n2\n1.2');
  await click('[data-tab="drawing-panel"]');assert.deepEqual(await values(),draft);
  const expected=[[1,0,0,1],[0,0,0,0],[0,0,1,0]];
  for(const mode of ['straight','pattern']) {
   await page.locator(`[name="thread-mode"][value="${mode}"]`).check();
   await click('#generate-text');await idle();assert.deepEqual(await formal(),expected);
   observations.push({name:mode,source:await page.locator('#source').inputValue(),threading:await page.locator('#threading').inputValue()});
   await click('[data-tab="drawing-panel"]');assert.deepEqual(await values(),draft,'generation keeps uncropped draft');
  }
  await click('#load-current');
  assert.equal(await page.locator('#undo').isDisabled(),true);
  assert.equal(await page.locator('#redo').isDisabled(),true);
  await click('#clear-all');
  assert.deepEqual(await formal(),expected,'editing a loaded copy does not mutate committed model');
  await click('#undo');
  await fresh();await paint(2,2);
  await page.evaluate(() => {
   window.__testBuild=async()=>{throw new Error('測試生成失敗')};
  });
  await click('#generate-text');await idle();assert.deepEqual(await formal(),expected);
  assert.match(await page.locator(legacyFailurePage?'#error':'#drawing-error').innerText(),/測試生成失敗/);
  assert.equal(await page.locator('#drawing-panel').isVisible(),!legacyFailurePage);
  await click('[data-tab="drawing-panel"]');
  assert.equal((await values()).filter(Boolean).length,1);
  await page.evaluate(() => {
   window.__testBuild=(_input,{signal,onProgress})=>new Promise((resolve,reject)=>{
    onProgress(0);
    signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true});
   });
  });
  await click('#generate-text');await click('#cancel-build');await idle();
  assert.deepEqual(await formal(),expected);
  await page.evaluate(()=>{delete window.__testBuild});
  await click('[data-tab="drawing-panel"]');await click('#generate-text');await idle();
  assert.deepEqual(await formal(),[[1]],'retry succeeds after failure/cancellation');
  assert.deepEqual(errors,[]);
  return observations;
 } finally {await page.close()}
}

async function main() {
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try {
  const actual=await exercise(browser,root);
  const baseline=process.env.WEAVE_TEST_BASELINE;
  if(baseline)assert.deepEqual(actual,await exercise(browser,path.resolve(baseline),true),'drawing matches pre-refactor behavior');
  const report={date:new Date().toISOString(),browser:await browser.version(),baseline:baseline||null,passed:['建立／錯誤尺寸／全白生成','切換／填黑／清除與清除工具整段復原','水平／垂直／斜線與 Esc','自動增格與復原重做','裁切／順穿／花穿與原草稿保留','載入複本隔離與歷史重設','生成失敗／取消保留正式結果及重試'],observations:actual};
  await fs.mkdir(path.join(root,'.verification'),{recursive:true});
  await fs.writeFile(path.join(root,'.verification/drawing-report.json'),JSON.stringify(report,null,2));
  console.log(report.passed.join('\n'));if(baseline)console.log('修改前後繪製操作及文字輸出一致');
 } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
