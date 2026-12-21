'use strict';
// Run with Node and Playwright. App usage itself requires neither dependency.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname, '..');
const bundled = path.resolve(path.dirname(process.execPath), '..', 'node_modules');
function dependency(name) {
  try { return require(name); }
  catch (_) { return require(path.join(process.env.WEAVE_TEST_PACKAGES || bundled, name)); }
}
const {chromium} = dependency('playwright');
const JSZip = dependency('jszip');
const report = [];
const expectedActual = [[0,1,0,0],[1,0,1,1],[0,1,0,1],[1,0,1,0]];
const expectedFlip = [[0,1,0,1],[1,0,1,0],[0,1,0,0],[1,0,1,1]];
const source = '1\n2.3\n1.2\n3\n\n共4緯一循環';
const thread = '3.1.3.2';

async function setup() {
  const executablePath = process.env.WEAVE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await chromium.launch({executablePath, headless:true});
  const context = await browser.newContext({viewport:{width:1440,height:1000}, acceptDownloads:true});
  const errors = [];
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  await fs.mkdir(path.join(root,'.verification'), {recursive:true});
  const open = async (directory=root) => {
    const p = await context.newPage();
    p.on('dialog', dialog=>dialog.accept());
    await p.goto(pathToFileURL(path.join(directory,'index.html')).href);
    await p.evaluate(() => {
      const Chart = window.Weave?.charts.MatrixCanvas || MatrixCanvas;
      const original = Chart.prototype.setData;
      Chart.prototype.setData = function(data, options) {
        this.canvas.__weaveTestView = this;
        return original.call(this,data,options);
      };
    });
    return p;
  };
  const snapshot = p => p.evaluate(() => {
    const summary = document.querySelector('#summary');
    const stats = summary.querySelector('.chart-summary-values');
    const legacyTitle = !stats && summary.firstChild?.textContent === '標題：';
    const title = stats ? summary.querySelector('.chart-source-title')?.textContent : legacyTitle ? summary.firstElementChild.textContent : '';
    const metrics = stats?.textContent ?? [...summary.childNodes].slice(legacyTitle ? 3 : 0)
      .map(node => node.nodeName === 'BR' ? ' ' : node.textContent).join('');
    const result = {summary:{title:title || '', metrics:metrics.replace(/\s+/g,' ').trim()},views:{}};
    for (const id of ['chart','shaft-chart','simulation-front','simulation-back']) {
      const canvas = document.getElementById(id), view = canvas.__weaveTestView;
      result.views[id] = {data:view?.data?.map(row=>[...row]),thread:view?.thread||null};
    }
    return result;
  });
  const idle = p => p.waitForFunction(() => !document.querySelector('#draw').disabled && !document.querySelector('#build-progress').classList.contains('show'));
  const generated = p => p.waitForFunction(() => !!document.querySelector('#chart').__weaveTestView?.data);
  // Large fixtures test calculation/cancellation, not bulk keyboard insertion.
  const setSource = async (p,text) => {
    if(text.length<10000)return p.locator('#source').fill(text);
    await p.locator('#source').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},text);
  };
  const generate = async (p, text=source, seq=thread) => {
    await setSource(p,text);
    await p.locator('#threading').fill(seq);
    await p.locator('#draw').click();
    await generated(p);
    await idle(p);
  };
  const exportData = async (p, selector='#xlsx-actual') => {
    const event = p.waitForEvent('download');
    await p.locator(selector).click();
    const download = await event;
    return fs.readFile(await download.path());
  };
  return {browser,context,errors,open,snapshot,idle,generated,setSource,generate,exportData};
}

module.exports={setup,JSZip};

async function main() {
  const {browser,context,errors,open,snapshot,idle,generated,setSource,generate,exportData}=await setup();
  try {
    const p=await open();
    await generate(p);
    const original = await snapshot(p);
    assert.deepEqual(original.views.chart.data, expectedActual);
    const popupEvent=p.waitForEvent('popup');
    await p.locator('[data-detail="actual"]').click();
    const popup=await popupEvent;
    const oldPopup=await popup.locator('canvas').evaluate(c=>c.toDataURL());
    await p.locator('#flip').click(); await idle(p);
    const flipped=await snapshot(p);
    assert.deepEqual(flipped.views.chart.data,expectedFlip);
    assert.equal(await p.locator('#threading').inputValue(),thread);
    assert.equal(await p.locator('#source').inputValue(),'1.2\n3\n1\n2.3\n\n共4緯一循環');
    assert.equal(await popup.locator('canvas').evaluate(c=>c.toDataURL()),oldPopup);
    await popup.getByRole('button',{name:'＋',exact:true}).click();
    await popup.getByRole('button',{name:'適合畫面',exact:true}).click();
    assert.equal(await popup.locator('canvas').evaluate(c=>c.toDataURL()),oldPopup,'舊視窗重新繪製仍顯示原資料');
    const newPopupEvent=p.waitForEvent('popup');
    await p.locator('[data-detail="actual"]').click();
    const newPopup=await newPopupEvent;
    assert.notEqual(await newPopup.locator('canvas').evaluate(c=>c.toDataURL()),oldPopup);
    await newPopup.close(); await popup.close();

    // Inspect the renderer's weft/warp draw order without sampling rasterized pixels.
    await p.locator('#chart-simulation-tab').click();
    await p.waitForFunction(() => {
      const canvas = document.querySelector('#simulation-front'), rect = canvas.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 &&
        canvas.width === Math.round(rect.width * devicePixelRatio) &&
        canvas.height === Math.round(rect.height * devicePixelRatio);
    });
    const layers = await p.locator('#simulation-front').evaluate(canvas => {
      const view = canvas.__weaveTestView, ctx = canvas.getContext('2d'), fillRect = ctx.fillRect;
      const directions = [], {cell} = view;
      ctx.fillRect = function(x, y, width, height) {
        const {fillStyle} = this;
        if ((fillStyle === '#ffffff' || fillStyle === '#1f2b3b') &&
            Math.min(width, height) > cell * 0.8 && Math.max(width, height) < cell * 1.1) {
          directions.push(width > height ? 'weft' : 'warp');
        }
        return fillRect.call(this, x, y, width, height);
      };
      try { view.draw(); } finally { ctx.fillRect = fillRect; }
      return directions;
    });
    const expectedLayers = [...expectedFlip].reverse().flatMap(row =>
      row.flatMap(warpOnTop => warpOnTop ? ['weft', 'warp'] : ['warp', 'weft']));
    assert.deepEqual(layers, expectedLayers, '翻面後正面模擬由上至下逐格使用正確的經緯繪製順序');
    await p.screenshot({path:path.join(root,'.verification/main-flipped.png'),fullPage:true});
    await p.locator('#chart-pair-tab').click();
    await p.locator('#draw').click(); await idle(p);
    assert.deepEqual(await snapshot(p),flipped,'文字重新產生結果一致');
    await p.locator('#flip').click(); await idle(p);
    assert.deepEqual(await snapshot(p),original);
    report.push('不對稱組織逐格翻面、正面畫布逐格繪製順序、文字再產生、兩次還原及新舊放大視窗通過');

    // Explicit confirmation: no, close button, Escape, yes, invalid yes.
    await p.locator('#source').fill('1.2\n3\n2\n1\n共4緯一循環');
    const changedText=await p.locator('#source').inputValue();
    for(const close of ['否','關閉確認視窗','Escape']) {
      await p.locator('#flip').click();
      await p.locator('#operation-confirm[open]').waitFor();
      assert.equal(await p.locator('#draw').isDisabled(),true);
      if(close==='Escape')await p.keyboard.press('Escape');
      else await p.locator('#operation-confirm').getByRole('button',{name:close,exact:true}).click();
      await idle(p);
      assert.deepEqual(await snapshot(p),original);
      assert.equal(await p.locator('#source').inputValue(),changedText);
    }
    await p.locator('#flip').click();
    await p.screenshot({path:path.join(root,'.verification/confirmation.png')});
    await p.locator('#operation-confirm').getByRole('button',{name:'是',exact:true}).click(); await idle(p);
    assert.deepEqual((await snapshot(p)).views.chart.data,[[1,0,1,1],[1,1,1,0],[0,1,0,1],[1,0,1,0]]);
    const lastGood=await snapshot(p);
    await p.locator('#source').fill('0.1');
    await p.locator('#flip').click();
    await p.locator('#operation-confirm').getByRole('button',{name:'是',exact:true}).click(); await idle(p);
    assert.deepEqual(await snapshot(p),lastGood);
    assert.equal(await p.locator('#source').inputValue(),'0.1');
    assert.match(await p.locator('#error').innerText(),/格號/);
    report.push('是／否／關閉／Esc 與驗證失敗：主頁及輸入保留／提交行為通過');

    // Format changes including repeated separators do not show confirmation.
    await generate(p);
    await p.locator('#source').fill('.１.\n３..２，\n２；１\n３.\n共４緯一循環');
    await p.locator('#threading').fill('３..１，３；２.');
    await p.locator('#flip').click(); await idle(p);
    assert.equal(await p.locator('#operation-confirm').getAttribute('open'),null);
    assert.deepEqual((await snapshot(p)).views.chart.data,expectedFlip);

    const empty=await open();
    await empty.locator('#source').fill(source);
    await empty.locator('#flip').click(); await generated(empty); await idle(empty);
    assert.equal(await empty.locator('#threading').inputValue(),'1.2.3');
    assert.match(await empty.locator('#summary').innerText(),/3 經 × 4 緯/);
    await empty.close();
    await generate(p,'1.2.3\n1.2.3','1.2');
    await p.locator('#flip').click(); await idle(p);
    assert.equal(await p.locator('#source').inputValue(),'0\n0');
    assert.match(await p.locator('#summary').innerText(),/3 軸/);
    await p.locator('#draw').click(); await idle(p);
    assert.equal((await snapshot(p)).views['shaft-chart'].data[0].length,3);
    await p.locator('#flip').click(); await idle(p);
    assert.equal(await p.locator('#source').inputValue(),'1.2.3\n1.2.3');
    report.push('等效格式免提示、尚無圖直接翻面、空白順穿、全白及未穿最高軸保留通過');

    // Large operations allow cancellation and ignore repeated submissions.
    await generate(p);
    await setSource(p,Array.from({length:6000},()=> '1.2').join('\n'));
    await p.locator('#draw').click();
    await p.locator('#build-progress.show').waitFor();
    await p.locator('#cancel-build').click(); await idle(p);
    assert.deepEqual(await snapshot(p),original);
    await generate(p,Array.from({length:4000},(_,i)=>i%2?'2':'1.3').join('\n'),thread);
    const largeBefore=(await snapshot(p)).views.chart.data;
    await p.evaluate(()=>{const b=document.querySelector('#flip');b.click();b.click();b.click()});
    await idle(p);
    assert.deepEqual((await snapshot(p)).views.chart.data,[...largeBefore].reverse().map(row=>row.map(v=>1-v)));
    const largeGood=await snapshot(p),largeText=await p.locator('#source').inputValue();
    await p.locator('#flip').click(); await p.locator('#build-progress.show').waitFor();
    await p.locator('#cancel-build').click(); await idle(p);
    assert.deepEqual(await snapshot(p),largeGood);
    assert.equal(await p.locator('#source').inputValue(),largeText);
    report.push('大型建立／翻面取消與連續點擊防重複提交通過');

    // Clipboard payload uses a deterministic transport double; XLSX is downloaded.
    await generate(p); await p.locator('#flip').click(); await idle(p);
    await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{write:async items=>{
      const out={};for(const type of items[0].types)out[type]=await (await items[0].getType(type)).text();
      window.__clipboardPayload=out;
    }}}));
    const beforeCopy=await snapshot(p);
    for(const [button,view] of [['#copy-actual','chart'],['#copy-shaft','shaft-chart']]) {
      const expected=[...beforeCopy.views[view].data].reverse();
      await p.evaluate(()=>window.__clipboardPayload=null);await p.locator(button).click();
      await p.waitForFunction(()=>!!window.__clipboardPayload);
      const payload=await p.evaluate(()=>window.__clipboardPayload);
      assert.deepEqual(Object.keys(payload).sort(),['text/html','text/plain']);
      assert.equal(payload['text/plain'],expected.map(row=>row.map(v=>v?'■':'').join('\t')).join('\n'));
      const html=await p.evaluate(()=>{
        const doc=new DOMParser().parseFromString(__clipboardPayload['text/html'],'text/html');
        return {collapse:doc.querySelector('table').style.borderCollapse,rows:[...doc.querySelectorAll('tr')].map(tr=>[...tr.cells].map(td=>({
          text:td.textContent,background:td.style.backgroundColor,width:td.style.width,height:td.style.height,
          borders:['Top','Bottom','Left','Right'].map(side=>[td.style['border'+side+'Width'],td.style['border'+side+'Style'],td.style['border'+side+'Color']])
        })))};
      });
      assert.equal(html.collapse,'collapse');assert.equal(html.rows.length,expected.length);
      html.rows.forEach((row,r)=>{assert.equal(row.length,expected[r].length);row.forEach((cell,c)=>{
        assert.equal(cell.background,expected[r][c]?'rgb(32, 55, 100)':'rgb(255, 255, 255)');
        assert.equal(cell.text,'\u00a0');assert.equal(cell.width,'18px');assert.equal(cell.height,'18px');
        assert.deepEqual(cell.borders,Array.from({length:4},()=>['1px','solid','rgb(0, 0, 0)']));
      })});
      await fs.writeFile(path.join(root,'.verification',button.slice(1)+'.html'),payload['text/html']);
      await fs.writeFile(path.join(root,'.verification',button.slice(1)+'.txt'),payload['text/plain']);
    }
    assert.deepEqual(await snapshot(p),beforeCopy,'copy leaves organization, shaft indices and threading unchanged');
    const zip=await JSZip.loadAsync(await exportData(p));
    const xml=await zip.file('xl/worksheets/sheet1.xml').async('text');
    assert.match(xml,/<dimension ref="A1:D4"/);
    const cells=[...xml.matchAll(/<c r="([A-Z]+\d+)" s="1"\/>/g)].map(m=>m[1]);
    assert.deepEqual(cells,['A1','C1','D1','B2','A3','C3','B4','D4']);
    report.push('實際紋版／Shafts 複製的 HTML 與純文字分布、#203764／白格及四邊 1px 黑色細實線正確；XLSX 下載資料一致。剪貼簿傳輸為替身，未驗證桌面 Excel 貼上');

    // Fit/zoom/pan and the exact label anchors remain attached to the grid.
    await p.locator('[data-controls="actual"] [data-z="in"]').click();
    const box=await p.locator('#chart').boundingBox();
    await p.mouse.move(box.x+box.width/2,box.y+box.height/2); await p.mouse.down();
    await p.mouse.move(box.x+box.width/2+50,box.y+box.height/2-40,{steps:4}); await p.mouse.up();
    const labels=await p.evaluate(()=>{
      const v=document.querySelector('#chart').__weaveTestView,ctx=v.canvas.getContext('2d'),calls=[],original=ctx.fillText;
      ctx.fillText=function(text,x,y){calls.push({text:String(text),x,y});return original.call(this,text,x,y)};
      v.draw();ctx.fillText=original;
      return {calls,bodyTop:v.bodyTop,x:v.x,y:v.y,cell:v.cell,rows:v.rows,H:v.canvas.height/(devicePixelRatio||1),bottom:v.bottom,shaftLabelOffset:v.shaftLabelOffset,warpLabelOffset:v.warpLabelOffset};
    });
    const left=Math.max(46,labels.x),bottom=Math.min(labels.H-labels.bottom,labels.y+labels.rows*labels.cell);
    assert.ok(labels.calls.some(c=>c.text==='經號'&&c.x===left-5&&c.y===bottom+labels.warpLabelOffset));
    assert.ok(labels.calls.some(c=>c.text==='穿紗'&&c.y<labels.bodyTop));
    assert.ok(!labels.calls.some(c=>c.text==='Shaft'&&c.x===left-5&&c.y===bottom+labels.shaftLabelOffset));
    await p.screenshot({path:path.join(root,'.verification/zoom-pan.png'),fullPage:true});
    await p.locator('[data-controls="actual"] [data-z="fit"]').click();
    report.push('實際縮放及拖曳後，上方穿紗與下方經號位置通過');

    // Drawing and actual local file inputs remain connected after isolation.
    await p.locator('[data-tab="drawing-panel"]').click();
    await p.locator('#load-current').click();
    const drawingPixels=await p.locator('#drawing-grid').evaluate(c=>c.toDataURL());
    await p.locator('#clear-all').click();
    await p.locator('#undo').click();
    assert.equal(await p.locator('#drawing-grid').evaluate(c=>c.toDataURL()),drawingPixels);
    await p.locator('#redo').click(); await p.locator('#undo').click();
    await p.locator('#generate-text').click(); await idle(p);
    assert.deepEqual((await snapshot(p)).views.chart.data,expectedFlip);
    await p.locator('[data-tab="drawing-panel"]').click(); await p.locator('#load-current').click();
    await p.locator('[name="thread-mode"][value="pattern"]').check();
    await p.locator('#generate-text').click(); await idle(p);
    assert.deepEqual((await snapshot(p)).views.chart.data,expectedFlip);

    const slide = new JSZip();
    slide.file('ppt/slides/slide1.xml','<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>紋版：</a:t></a:r></a:p><a:p><a:r><a:t>1.3</a:t></a:r></a:p><a:p><a:r><a:t>2</a:t></a:r></a:p><a:p><a:r><a:t>共2緯一循環</a:t></a:r></a:p></p:sld>');
    const zipPath=require.resolve(path.join(process.env.WEAVE_TEST_PACKAGES||bundled,'jszip/dist/jszip.min.js'));
    await context.route('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',route=>route.fulfill({path:zipPath,contentType:'application/javascript'}));
    await p.locator('#media-file').setInputFiles({name:'測試.pptx',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',buffer:await slide.generateAsync({type:'nodebuffer'})});
    await p.waitForFunction(()=>document.querySelector('#import-status').textContent.includes('已辨識'));
    assert.match(await p.locator('#source').inputValue(),/1.3\n2/);
    await p.locator('#draw').click(); await idle(p);
    assert.match(await p.locator('#summary').innerText(),/3 經 × 2 緯/);
    await p.locator('#file').setInputFiles({name:'備援循環.doc',mimeType:'application/msword',buffer:Buffer.from('1.3\n2\n共2緯一循環')});
    await p.waitForFunction(()=>document.querySelector('#source').value==='1.3\n2\n\n共2緯一循環');
    await idle(p);
    assert.match(await p.locator('#summary').innerText(),/標示循環：2 緯/);
    report.push('繪製載入、復原／重做、順穿／花穿與 PPTX 文字匯入通過');

    const portable=path.join(root,'.verification/portable');
    await fs.mkdir(path.join(portable,'js'),{recursive:true});
    for(const file of ['index.html','app.js','js/weave-core.js','js/weave-word.js','js/weave-word-notice.js','js/weave-charts.js','js/weave-excel.js','js/weave-notices.js','js/weave-drawing.js','js/weave-yarn.js','js/weave-project.js','js/weave-project-file.js','js/weave-demo.js','js/weave-import.js','js/weave-help.js'])await fs.copyFile(path.join(root,file),path.join(portable,file));
    const moved=await open(portable); await generate(moved);
    assert.deepEqual((await snapshot(moved)).views.chart.data,expectedActual);
    await moved.locator('#flip').click(); await idle(moved);
    assert.deepEqual((await snapshot(moved)).views.chart.data,expectedFlip);
    await moved.locator('[data-tab="drawing-panel"]').click();
    await moved.locator('#load-current').click();
    await moved.locator('#clear-all').click();await moved.locator('#undo').click();
    await moved.locator('#generate-text').click();await idle(moved);
    assert.deepEqual((await snapshot(moved)).views.chart.data,expectedFlip);
    await moved.close();
    report.push('複製含繪製模組的完整程式後，以 file:// 開啟、翻面、繪製載入／復原及生成通過');
    assert.deepEqual(errors,[],'所有頁面與放大視窗均無 JavaScript 執行錯誤');
    report.push('瀏覽器未回報 JavaScript 執行錯誤');
    await fs.writeFile(path.join(root,'.verification/browser-report.json'),JSON.stringify({browser:await browser.version(),passed:report},null,2));
    console.log(report.join('\n'));
  } finally { await browser.close(); }
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1});
