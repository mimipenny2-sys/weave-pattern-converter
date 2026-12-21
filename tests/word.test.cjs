'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..');
const extract=require('./word-extract.cjs');
const fallback='無法解析 Word 結構，已用舊方式讀取，請逐項核對';

// A minimal CFB with a fragmented main story and an unrelated trailing story.
function fixture(text){
 const b=Buffer.alloc(19*512),end=0xfffffffe;
 Buffer.from('d0cf11e0a1b11ae1','hex').copy(b);
 b.writeUInt16LE(3,26);b.writeUInt16LE(65534,28);b.writeUInt16LE(9,30);b.writeUInt16LE(6,32);
 b.writeUInt32LE(1,44);b.writeUInt32LE(1,48);b.writeUInt32LE(4096,56);
 b.writeUInt32LE(end,60);b.writeUInt32LE(end,68);b.fill(255,80,1024);
 for(let i=0;i<18;i++)b.writeUInt32LE(i===0?0xfffffffd:[1,9,17].includes(i)?end:i+1,512+4*i);
 ['Root Entry','WordDocument','1Table'].forEach((s,i)=>{
  const p=1024+128*i;b.write(s,p,'utf16le');b.writeUInt16LE((s.length+1)*2,p+64);
  b[p+66]=i?2:5;b.writeUInt32LE([end,2,10][i],p+116);b.writeUInt32LE(i?4096:0,p+120);
 });
 const w=b.subarray(1536),t=b.subarray(5632);
 w.writeUInt16LE(0xa5ec);w.writeUInt16LE(0xc1,2);w.writeUInt16LE(512,10);
 w.writeUInt16LE(14,32);w.writeUInt16LE(22,62);w.writeUInt32LE(text.length,76);
 w.writeUInt16LE(93,152);w.writeUInt32LE(33,422);
 const split=text.lastIndexOf('循環')+1||Math.floor(text.length/2);
 w.write(text.slice(0,split),2048,'utf16le');w.write(text.slice(split)+'\r99\r',1024,'utf16le');
 t[0]=2;t.writeUInt32LE(28,1);t.writeUInt32LE(split,9);t.writeUInt32LE(text.length+4,13);
 t.writeUInt32LE(2048,19);t.writeUInt32LE(1024,27);
 return b;
}
const first='甲\r穿紗：\r※加1、2片\r1.3.2 (共3根一循環\r×9\r紋版：\r1.2\r6 ➔雙緯入\r接右列\r5 (雙緯入\r3 未知\r共4緯一循環\r';
const second='乙\r穿紗：左右布邊：\r1.5\r共2條一循環\r穿紗：1～4順穿\r共5條一循環\r紋版：\r1\r接下頁\r乙 2/2\r2\r共2緯一循環\r';
const multi=fixture(first+second);
const both=fixture(first.replace('共3根','共8根')+second);
assert.deepEqual(extract(both).patterns[0].differences,['紋版（緯）：標示 4、讀到 3','穿紗（經）：標示 8、讀到 3']);
const noCycle='丙\r穿紗：2.1\r紋版：\r6 ➔雙緯入\r3 未知處理\r1.2 (雙緯入\r';
const bare='6 ➔雙緯入\r3 未知處理\r1.2 (雙緯入\r';
for(const item of [fixture(noCycle),fixture(bare),Buffer.from(noCycle),Buffer.from(bare)]){
 const [pattern]=extract(item).patterns;
 assert.deepEqual(pattern.rows,[[6],[1,2]]);
 assert.equal(pattern.cycle,0);
 assert.equal(pattern.weave,'6\n1.2');
 assert.ok(pattern.warnings.includes('未辨識紋版行：3 未知處理'));
 assert.ok(!pattern.warnings.some(w=>w.startsWith('紋版（緯）')));
}
const mixed=fixture(noCycle+'\f'+second+noCycle);
const parts=extract(mixed).patterns;
assert.deepEqual(parts.map(p=>p.cycle),[0,2,0]);
assert.deepEqual(parts.map(p=>p.threading),['2.1','1.2.3.4','2.1']);
assert.deepEqual(parts.map(p=>p.weave),['6\n1.2','1\n2\n\n共2緯一循環','6\n1.2']);
assert.deepEqual(parts.map(p=>p.title),['丙','乙','丙']);
assert.deepEqual(parts[0].warnings,['未辨識紋版行：3 未知處理']);
const middle=extract(fixture(first+noCycle+'\f'+second)).patterns;
assert.deepEqual(middle.map(p=>p.cycle),[4,0,2]);
assert.deepEqual(middle[1].rows,[[6],[1,2]]);
assert.deepEqual(middle[1].warnings,['未辨識紋版行：3 未知處理']);
const consecutive=extract(fixture('紋版：\r1\r紋版：\r2\r紋版：\r3\r共1緯一循環')).patterns;
assert.deepEqual(consecutive.map(p=>p.rows),[[[1]],[[2]],[[3]]]);
const [a,b]=extract(multi).patterns;
assert.equal(a.threading,'1.3.2');assert.deepEqual(a.rows,[[1,2],[6],[5]]);
assert.deepEqual(a.warnings,['未辨識紋版行：3 未知','紋版（緯）：標示 4、讀到 3']);
assert.equal(b.threading,'1.2.3.4');assert.deepEqual(b.rows,[[1],[2]]);
assert.deepEqual(b.warnings,['文件另有布邊穿紗','穿紗（經）：標示 5、讀到 4']);
const bad=raw=>fixture('丙\r穿紗：\r'+raw+'\r紋版：\r2\r共1緯一循環\r'+second);
for(const raw of ['(1.2.3.4)x6','1.2\r尚有3條待確認','未知穿法']){
 const result=extract(bad(raw)).patterns[0];
 assert.ok(result.invalidThread);
 assert.equal(result.threading,raw.replace(/\r/g,'\n'));
 assert.ok(result.warnings[0].includes(result.threading));
}
const corrupt=Buffer.from(multi);corrupt.writeUInt32LE(2,520);
assert.equal(extract(corrupt).warning,fallback);
const plain=Buffer.from('穿紗：1.2\n紋版：\n1\n2\n共2緯一循環');
assert.equal(extract(plain).warning,fallback);
const recovered=extract(Buffer.from('穿紗：(1.2)x6\n紋版：\n1\n共1緯一循環')).patterns[0];
assert.ok(recovered.invalidThread&&recovered.warnings.includes(fallback));
assert.equal(extract(plain,false).patterns[0].warnings,undefined);
async function browserTest(){
 const {chromium}=require(path.join(process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules'),'playwright'));
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1366,height:599}});
  p.setDefaultTimeout(5000);
  await p.addInitScript(()=>{
   const freeze=Object.freeze;
   Object.freeze=v=>v?.buildModel&&v?.flipModel?freeze({...v,async buildModel(...args){
    return window.testModel=await v.buildModel(...args);
   }}):freeze(v);
  });
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  const upload=buffer=>p.setInputFiles('#file',{name:'sample.doc',mimeType:'application/msword',buffer});
  const idle=()=>p.waitForFunction(()=>!document.querySelector('#draw').disabled&&document.querySelector('#import-actions').hidden);
  const status=()=>p.textContent('#import-status');
  await upload(plain);await idle();assert.ok((await status()).includes(fallback));
  const pixels=()=>p.locator('#chart').evaluate(c=>c.toDataURL());
  const remember=()=>p.evaluate(()=>{window.beforeWord=window.testModel});
  const unchanged=async()=>assert.ok(await p.evaluate(()=>!!window.testModel&&window.testModel===window.beforeWord));
  const notice=p.locator('#word-count-dialog');
  const dismiss=async(lines,close='confirm',selection=false,screenshot='')=>{
   await notice.waitFor({state:'visible'});
   assert.deepEqual(await notice.locator('.confirm-actions button').allTextContents(),['確認']);
   assert.equal(await notice.locator('#word-count-message').innerText(),lines.join('\n'));
   assert.equal(await notice.locator('#word-count-note').innerText(),selection?'切換紋版只更新文字，不會自動產圖。圖依讀到的內容產生，請手動確認':'圖依讀到的內容產生，請手動確認');
   assert.equal(await p.isVisible('#operation-confirm'),false);
   if(screenshot&&process.env.FIX1_OUTPUT){
    await p.screenshot({path:path.join(process.env.FIX1_OUTPUT,screenshot+'.png')});
    if(!selection){
     for(const width of [1366,800]){
      await p.setViewportSize({width,height:640});
      const box=await notice.boundingBox();
      assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=640);
      await p.screenshot({path:path.join(process.env.FIX1_OUTPUT,'word-counts-'+width+'x640.png')});
     }
     await p.setViewportSize({width:1366,height:599});
    }
   }
   if(close==='Escape')await p.keyboard.press('Escape');
   else await notice.locator(close==='confirm'?'.confirm-actions button':'.confirm-heading button').click();
   await notice.waitFor({state:'hidden'});
  };
  const weft='紋版（緯）：標示 4、讀到 3',warp='穿紗（經）：標示 5、讀到 4';
  for(const [buffer,lines,close,expected] of [
   [multi,[weft],'Escape',a],
   [fixture(second),[warp],'button',b],
   [both,[weft,'穿紗（經）：標示 8、讀到 3'],'confirm',a]
  ]){
   await remember();
   await p.fill('#threading','9');await p.fill('#source','9');
   const original=await pixels();
   await upload(buffer);await notice.waitFor({state:'visible'});
   await unchanged();assert.equal(await pixels(),original);
   assert.equal(await p.inputValue('#source'),'9');
   await dismiss(lines,close,false,buffer===both?'word-counts-1366x599':'');
   await idle();
   assert.ok(await p.evaluate(()=>window.testModel!==window.beforeWord));
   assert.deepEqual(await p.evaluate(()=>window.testModel.rows),expected.rows);
   assert.deepEqual(await p.evaluate(()=>window.testModel.thread),expected.threading.split('.').map(Number));
   assert.equal(await p.inputValue('#threading'),expected.threading);
   assert.equal(await p.inputValue('#source'),expected.weave);
   for(const line of lines)assert.ok((await status()).includes(line));
  }
  await remember();
  const chart=await pixels();
  assert.equal(await p.locator('#pattern-select option').count(),2);
  await p.selectOption('#pattern-select','1');
  await dismiss([warp],'button',true,'word-selection-1366x599');
  assert.equal(await p.inputValue('#threading'),b.threading);
  assert.ok((await status()).includes(b.warnings[0]));
  assert.ok((await status()).includes(warp));
  await unchanged();assert.equal(await pixels(),chart);
  await p.selectOption('#pattern-select','0');
  await dismiss([weft,'穿紗（經）：標示 8、讀到 3'],'Escape',true);
  await unchanged();assert.equal(await pixels(),chart);
  // Explicit generation remains a yes/no choice after selection and editing.
  await p.fill('#source','1\n2\n共4緯一循環');
  await p.click('#draw');
  await p.waitForSelector('#operation-confirm[open]');
  assert.deepEqual(await p.locator('#operation-confirm .confirm-actions button').allTextContents(),['否','是']);
  await p.click('#operation-confirm [value=no]');await idle();await unchanged();
  await p.click('#draw');await p.click('#operation-confirm [value=yes]');await idle();
  assert.deepEqual(await p.evaluate(()=>window.testModel.rows),[[1],[2]]);
  await remember();
  await upload(multi);await notice.waitFor({state:'visible'});
  await p.evaluate(()=>document.querySelector('#cancel-import').click());
  await notice.waitFor({state:'hidden'});await idle();await unchanged();
  assert.equal(await p.inputValue('#source'),'1\n2\n共4緯一循環');
  await upload(Buffer.from('1\n2\n共4緯一循環'));
  await dismiss(['紋版（緯）：標示 4、讀到 2']);await idle();
  assert.ok((await status()).includes(fallback));
  await remember();
  const edgeOnly=fixture(second.replace('共5條','共4條'));
  await upload(edgeOnly);await idle();
  assert.equal(await notice.isVisible(),false);
  assert.ok((await status()).includes('文件另有布邊穿紗'));
  await remember();
  await upload(bad('(1.2.3.4)x6'));await idle();await unchanged();
  assert.equal(await p.inputValue('#threading'),'(1.2.3.4)x6');
  assert.ok((await status()).includes('(1.2.3.4)x6'));
  if(process.env.FIX1_OUTPUT)await p.screenshot({path:path.join(process.env.FIX1_OUTPUT,'word-threading-1366x599.png')});
  assert.equal(await p.locator('#pattern-select option').count(),2);
  for(const button of ['#draw','#flip']){
   await p.click(button);await idle();await unchanged();assert.match(await p.textContent('#error'),/穿紗無法完整辨識/);
  }
  await p.fill('#threading','1.2.3.4');await p.click('#draw');await idle();
  assert.deepEqual(await p.evaluate(()=>window.testModel.thread),[1,2,3,4]);
  await upload(bad('1.2 還有未知穿法'));await idle();
  await p.fill('#source','1.3\n2');
  await p.fill('#threading','  \n');
  await p.click('#draw');
  assert.equal(await p.innerText('#confirm-message'),'穿紗空白代表順穿，是否以順穿產生？');
  if(process.env.FIX1_OUTPUT)await p.screenshot({path:path.join(process.env.FIX1_OUTPUT,'word-straight-1366x599.png')});
  await p.click('#operation-confirm .confirm-actions [value=no]');await idle();
  assert.deepEqual(await p.evaluate(()=>window.testModel.thread),[1,2,3,4]);
  await p.fill('#threading','');
  await p.click('#draw');await p.click('#operation-confirm [value=yes]');await idle();
  assert.deepEqual(await p.evaluate(()=>window.testModel.thread),[1,2,3]);
  assert.match(await p.innerText('#formal-sync'),/已同步/);
  await upload(mixed);await idle();
  assert.equal(await p.locator('#pattern-select option').count(),3);
  for(const i of [0,1,2]){
   await p.selectOption('#pattern-select',String(i));
   if(i===1)await dismiss([warp],'confirm',true);
   else assert.equal(await notice.isVisible(),false);
   assert.equal(await p.inputValue('#source'),parts[i].weave);
   assert.equal(await p.inputValue('#threading'),parts[i].threading);
   assert.ok((await status()).includes(parts[i].warnings[0]));
  }
  if(process.env.FIX1_OUTPUT)await p.screenshot({path:path.join(process.env.FIX1_OUTPUT,'word-no-cycle-1366x599.png')});
  console.log('Word import, counts, selection, manual confirmation and cancellation passed');
 }finally{await browser.close()}
}
browserTest().catch(e=>{console.error(e);process.exitCode=1});
