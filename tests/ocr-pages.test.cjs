'use strict';
const {reviewPage:page,threadLines}=require('./ocr-fixture.cjs'),assert=require('node:assert/strict'),path=require('path'),{pathToFileURL}=require('url');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const upload=n=>({name:n+'.png',mimeType:'image/png',buffer:Buffer.from('synthetic')});
async function exercise(p){
 const loc=s=>p.locator(s),order=loc('.ocr-order'),start=()=>order.getByText('開始辨識').click();
 const select=()=>loc('#media-file').setInputFiles([upload(10),upload(2)]);
 const done=()=>p.waitForFunction(()=>document.querySelector('#import-actions').hidden);
 const value=()=>loc('#source').inputValue();
 await p.click('[data-import-source=media-source]');
 await select();await order.waitFor();
 assert.equal(await loc('#media-file').evaluate(el=>el.previousElementSibling.textContent),'2 張圖片');
 assert.match(await order.locator('span').first().innerText(),/2\.png/);
 await order.getByText('下移').first().click();
 assert.match(await order.locator('span').first().innerText(),/10\.png/);
 await order.getByText('上移').last().click();
 await order.getByText('移除').last().click();assert.equal(await order.locator('span').count(),1);
 await p.keyboard.press('Escape');await done();
 await select();await order.waitFor();await p.mouse.click(2,2);await done();
 assert.equal(await p.evaluate(()=>calls),0);
 await p.evaluate(()=>{
  const dataTransfer=new DataTransfer();
  for(const name of ['10.png','2.png'])dataTransfer.items.add(new File(['a'],name,{type:'image/png'}));
  document.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
 });
 await order.waitFor();
 const shot=async name=>{
  if(process.env.OCR_SHOTS)await p.screenshot({path:path.join(process.env.OCR_SHOTS,p.viewportSize().width+'x'+p.viewportSize().height+'-'+name+'.png'),animations:'disabled'});
 };
 await p.waitForFunction(()=>document.querySelector('.ocr-order').style.left);
 const rect=await order.boundingBox();assert.ok(rect.x>=0&&rect.x+rect.width<=p.viewportSize().width&&rect.y+rect.height<=p.viewportSize().height);
 await shot('order');await start();await done();
 assert.equal((await value()).split('\n').length,84);
 assert.equal(await loc('#threading').inputValue(),threadLines.join('.'));
 const status=loc('#import-status'),button=status.getByRole('button');
 const message=await status.innerText();
 assert.match(message,/已辨識 84 緯（展開前 76 緯）/);assert.match(message,/穿紗 61 條已填入/);
 assert.match(message,/第 1 頁 16＋17、第 2 頁 26＋25/);
 assert.equal((await loc('#threading').inputValue()).split('.').length,61);
 assert.doesNotMatch(message,/信心|兩次辨識|第一次|穿紗原文/);
 assert.match(message,/需要確認 6 項/);
 assert.doesNotMatch(message,/未收入|括線倍數不會自動展開/);
 assert.equal(await button.getAttribute('aria-expanded'),'false');
 assert.ok(await status.evaluate(el=>el.scrollHeight===el.clientHeight&&el.firstChild.getBoundingClientRect().height<=5*18+6));
 assert.deepEqual(await p.evaluate(()=>alphabets),[false,true,false,true]);
 assert.deepEqual(await p.evaluate(()=>names),['2.png','2.png','10.png','10.png']);
 await shot('result');
 await button.click();
 const expanded=await status.innerText();
 assert.match(expanded,/×2 ×2 的括線範圍/);
 assert.equal(expanded.split('• 穿紗').length-1,2);
 assert.equal(expanded.split('未收入').length-1,4);
 assert.match(expanded,/右欄第 26 行『2』未收入/);
 assert.match(expanded,/5\.6➔共76條/);
 assert.equal(await button.getAttribute('aria-expanded'),'true');
 if(process.env.OCR_SHOTS)require('fs').writeFileSync(path.join(process.env.OCR_SHOTS,p.viewportSize().width+'x'+p.viewportSize().height+'.json'),JSON.stringify({message,expanded},null,2));
 await shot('details');await button.click();
 assert.equal(await status.innerText(),message);
 await loc('[aria-describedby="import-status"]').click();
 assert.ok(await status.isHidden());
 await p.evaluate(()=>mode='fail');await select();await start();await done();
 assert.match(await loc('#import-status').innerText(),/第 2 頁.*失敗/);
 assert.equal((await value()).split('\n').length,84);
 for(const action of ['cancel','input','replace']){
  await p.evaluate(()=>{mode='hold';window.resume=null});await select();await start();await p.waitForFunction(()=>!!window.resume);
  if(action==='cancel')await p.click('#cancel-import');
  if(action==='input')await loc('#source').fill('6.7');
  if(action==='replace'){await p.evaluate(()=>mode='single');await loc('#media-file').setInputFiles(upload(9));await done()}
  await p.evaluate(()=>resume());await done();await p.waitForTimeout(40);
  assert.equal(await value(),action==='cancel'?await p.evaluate(()=>original):action==='input'?'6.7':'3\n4');
 }
 await p.evaluate(()=>mode='plain');
 await loc('#media-file').setInputFiles(upload(11));await done();
 const reminder=await status.innerText();
 assert.equal(await loc('#threading').inputValue(),'1.2.3.4.5.6');
 assert.equal(reminder,'已辨識 4 緯，第 1 頁 2＋2\n穿紗 6 條已填入，括線倍數不會自動展開，請對照原圖');
 assert.equal(await button.count(),0);
 assert.ok(await status.evaluate(el=>el.scrollWidth===el.clientWidth&&el.scrollHeight===el.clientHeight));
 await shot('reminder');
 if(process.env.OCR_SHOTS)require('fs').writeFileSync(path.join(process.env.OCR_SHOTS,p.viewportSize().width+'x'+p.viewportSize().height+'-reminder.json'),JSON.stringify({reminder}));
}
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  for(const [width,height] of [[1366,599],[1366,640],[800,640]]){
   const p=await browser.newPage({viewport:{width,height}});p.setDefaultTimeout(5000);
   const errors=[];p.on('pageerror',e=>errors.push(e.message));
   await p.route(/^https?:/,r=>r.abort());
   await p.addInitScript(data=>{
    Object.assign(window,{calls:0,names:[],alphabets:[],mode:'normal'});
    window.Tesseract={createWorker:async()=>({
     async setParameters(params){alphabets.push(params.tessedit_char_whitelist.includes('×()'))},async terminate(){},
     async recognize(file,options,output){
      if(!output.blocks)throw Error('missing blocks');
      calls++;names.push(file.name);
      if(mode==='plain'){
       const word=(text,x,y,w=80)=>({text,bbox:{x0:x,y0:y,x1:x+w,y1:y+14}});
       return {data:{width:800,height:600,words:[
        word('1.2.3.4.5.6',10,30,760),word('1.3',20,100),word('2.4',440,100),
        word('2.5',20,130),word('4.6',440,130)
       ]}};
      }
      if(mode==='single')return {data:{text:'3\n4'}};
      if(mode==='fail'&&file.name==='10.png')throw Error('合成失敗');
      if(mode==='hold'&&file.name==='10.png'){
       window.original=document.querySelector('#source').value;
       await new Promise(resolve=>window.resume=resolve);
      }
      const pass=structuredClone(data[file.name==='2.png'?0:1]);
      if(!alphabets.at(-1)){
       for(const block of pass.blocks)for(const w of block.paragraphs[0].lines[0].words){
        w.text=w.text.replace(/[×※_—]/g,'');
       }
      }
      return {data:pass};
     }
    })};
   },[page(1),page(2)]);
   await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
   await exercise(p);assert.deepEqual(errors,[]);await p.close();
  }
  console.log('Edge OCR ordering, cancellation, snapshots and atomicity OK',browser.version());
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
