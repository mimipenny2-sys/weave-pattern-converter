'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright')),JSZip=require(path.join(packages,'jszip'));
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const p=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),passed=[],errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 try{
  await p.goto(pathToFileURL(path.join(root,'index.html')).href);
  await p.evaluate(()=>{const original=Weave.charts.MatrixCanvas.prototype.setData;Weave.charts.MatrixCanvas.prototype.setData=function(...args){this.canvas.testView=this;return original.apply(this,args)}});
  const generate=async(source,thread)=>{
   await p.locator('#source').fill(source);await p.locator('#threading').fill(thread);await p.locator('#draw').click();await p.waitForFunction(()=>!document.querySelector('#draw').disabled);
  };
  const snapshot=()=>p.evaluate(()=>({source:document.querySelector('#source').value,threading:document.querySelector('#threading').value,views:['chart','shaft-chart','simulation-front','simulation-back'].map(id=>{const v=document.getElementById(id).testView;return{data:v.data.map(r=>[...r]),thread:v.thread}})}));
  const inspect=async(button,expected,label)=>{
   const event=p.waitForEvent('download');await p.locator(button).click();const download=await event,bytes=await fs.readFile(await download.path()),zip=await JSZip.loadAsync(bytes);
   await fs.writeFile(path.join(root,'.verification',label+'.xlsx'),bytes);
   const styles=await zip.file('xl/styles.xml').async('text');
   const info=await p.evaluate(xml=>{
    const d=new DOMParser().parseFromString(xml,'application/xml');if(d.querySelector('parsererror'))throw Error('Invalid style XML');
    const attrs=e=>Object.fromEntries([...e.attributes].map(a=>[a.name,a.value]));
    return {fills:[...d.querySelector('fills').children].map(f=>({pattern:f.firstElementChild.getAttribute('patternType'),color:f.querySelector('fgColor')?.getAttribute('rgb')})),
     borders:[...d.querySelector('borders').children].map(b=>[...b.children].map(e=>({side:e.tagName,style:e.getAttribute('style'),color:e.firstElementChild?.getAttribute('rgb')}))),
     xfs:[...d.querySelector('cellXfs').children].map(attrs),base:[...d.querySelector('cellStyleXfs').children].map(attrs),normal:[...d.querySelector('cellStyles').children].map(attrs)};
   },styles);
   assert.deepEqual(info.fills,[{pattern:'none',color:undefined},{pattern:'gray125',color:undefined},{pattern:'solid',color:'FF203764'}]);
   assert.deepEqual(info.borders,[[],['left','right','top','bottom'].map(side=>({side,style:'thin',color:'FF000000'}))]);
   assert.equal(info.xfs.length,3);assert.equal(info.xfs[0].borderId,'0');
   for(const index of [1,2]){assert.equal(info.xfs[index].borderId,'1');assert.equal(info.xfs[index].applyBorder,'1');assert.equal(info.xfs[index].fillId,index===1?'2':'0');assert.equal(info.xfs[index].xfId,'0');assert.equal(info.xfs[index].fontId,'0');assert.equal(info.xfs[index].numFmtId,'0')}
   assert.equal(info.xfs[1].applyFill,'1');assert.equal(info.base.length,1);assert.deepEqual(info.normal,[{name:'Normal',xfId:'0',builtinId:'0'}]);
   const sheets=Object.keys(zip.files).filter(n=>/^xl\/worksheets\/sheet\d+\.xml$/.test(n));
   assert.equal(sheets.length,Math.ceil(expected[0].length/16384));
   for(let i=0;i<sheets.length;i++){
    const xml=await zip.file(sheets[i]).async('text');
    const sheet=await p.evaluate(xml=>{const d=new DOMParser().parseFromString(xml,'application/xml');if(d.querySelector('parsererror'))throw Error('Invalid sheet XML');return{dimension:d.querySelector('dimension').getAttribute('ref'),rows:[...d.querySelectorAll('sheetData > row')].map(row=>({r:+row.getAttribute('r'),cells:[...row.children].map(c=>({ref:c.getAttribute('r'),style:c.getAttribute('s'),value:c.textContent}))}))}},xml);
    const width=Math.min(16384,expected[0].length-i*16384);assert.equal(sheet.rows.length,expected.length);
    const col=n=>{let out='';while(n){n--;out=String.fromCharCode(65+n%26)+out;n=Math.floor(n/26)}return out};
    assert.equal(sheet.dimension,`A1:${col(width)}${expected.length}`);
    sheet.rows.forEach((row,r)=>{assert.equal(row.r,r+1);assert.equal(row.cells.length,width);row.cells.forEach((cell,c)=>{
     assert.equal(cell.ref,`${col(c+1)}${r+1}`);assert.equal(cell.style,expected[expected.length-1-r][i*16384+c]?'1':'2');assert.equal(cell.value,'');
    })});
   }
   await fs.writeFile(path.join(root,'.verification',label+'-styles.xml'),styles);
  };
  await generate('1\n0\n2','2.1.2.1');const before=await snapshot();
  for(const [button,index,label] of [['#xlsx-actual',0,'actual-bordered'],['#xlsx-shaft',1,'shaft-bordered']])await inspect(button,before.views[index].data,label);
  assert.deepEqual(await snapshot(),before);
  passed.push('實際紋版與 Shafts 的 XLSX：深藍填色、黑白格四邊黑色 thin、完整空白緯列及樣式索引正確');
  await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:async items=>{const out={};for(const type of items[0].types)out[type]=await (await items[0].getType(type)).text();window.payload=out}}}));
  for(const [button,index,label] of [['#copy-actual',0,'actual-clipboard'],['#copy-shaft',1,'shaft-clipboard']]){
   await p.evaluate(()=>window.payload=null);await p.locator(button).click();await p.waitForFunction(()=>!!window.payload);const payload=await p.evaluate(()=>window.payload),expected=[...before.views[index].data].reverse();
   assert.equal(payload['text/plain'],expected.map(row=>row.map(v=>v?'■':'').join('\t')).join('\n'));
   const rows=await p.evaluate(()=>[...new DOMParser().parseFromString(payload['text/html'],'text/html').querySelectorAll('tr')].map(row=>[...row.cells].map(c=>({color:c.style.backgroundColor,borders:['Top','Right','Bottom','Left'].map(s=>[c.style['border'+s+'Width'],c.style['border'+s+'Style'],c.style['border'+s+'Color']])}))));
   assert.equal(rows.length,expected.length);rows.forEach((row,r)=>{assert.equal(row.length,expected[r].length);row.forEach((c,i)=>{assert.equal(c.color,expected[r][i]?'rgb(32, 55, 100)':'rgb(255, 255, 255)');assert.deepEqual(c.borders,Array.from({length:4},()=>['1px','solid','rgb(0, 0, 0)']))})});
   await fs.writeFile(path.join(root,'.verification',label+'.html'),payload['text/html']);
  }
  assert.deepEqual(await snapshot(),before);
  passed.push('兩個複製入口的 HTML／純文字含正確深藍、白格與四邊細實線；與 XLSX 黑白分布一致，包含全白列');
  await generate('0\n0','1.1');const white=await snapshot();await inspect('#xlsx-actual',white.views[0].data,'all-white');assert.deepEqual(await snapshot(),white);
  passed.push('全白組織仍輸出每個格子的四邊細框，不混入深藍填色或額外資料');
  await generate('1\n0\n2',Array.from({length:16385},(_,i)=>i%2+1).join('.'));const wide=await snapshot();await inspect('#xlsx-actual',wide.views[0].data,'split-columns');assert.deepEqual(await snapshot(),wide);
  passed.push('超過 16384 欄仍按原方式分工作表，邊界、組織及每格框線正確；來源、軸及穿紗完全不變');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(root,'.verification/excel-report.json'),JSON.stringify({date:new Date().toISOString(),browser:await browser.version(),passed,limitations:'已檢查實際下載 XLSX 與產生的剪貼簿 payload；剪貼簿傳輸使用替身，未驗證桌面 Excel 貼上或顯示結果。'},null,2));console.log(passed.join('\n'));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
