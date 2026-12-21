'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const packages=process.env.WEAVE_TEST_PACKAGES||path.resolve(path.dirname(process.execPath),'../node_modules');
const {chromium}=require(path.join(packages,'playwright'));
const output=process.env.WEAVE_F1_OUTPUT;
async function main(){
 const browser=await chromium.launch({executablePath:process.env.WEAVE_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const results=[],errors=[];
 if(output)fs.mkdirSync(output,{recursive:true});
 try{
  for(const width of [1366,800]){
   const p=await browser.newPage({viewport:{width,height:640},offline:true});
   p.on('pageerror',e=>errors.push(e.message));
   await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
   await p.evaluate(()=>{
    const proto=Weave.charts.MatrixCanvas.prototype,set=proto.setData;
    proto.setData=function(...args){this.canvas.f1=this;return set.apply(this,args)};
   });
   const toggle=p.locator('#toggle-thread');
   for(const n of [8,16,24,32]){
    const thread=Array.from({length:n},(_,i)=>i===n-2?1:i+1);
    await p.fill('#threading',thread.join('.'));
    await p.fill('#source',Array.from({length:20},(_,i)=>thread.map((_,c)=>c+1).filter(c=>(c+i)%3===0).join('.')).join('\n'));
    await p.click('#draw');
    await p.waitForFunction(n=>document.querySelector('#chart').f1?.usage?.n===n,n);
    const check=async(stage,{rotated=false,selected=0,collapsed=false,color=false,shot=false}={})=>{
     const m=await p.evaluate(({n,thread})=>{
      const a=document.querySelector('#chart').f1,b=document.querySelector('#shaft-chart').f1;
      const rect=v=>v.canvas.getBoundingClientRect();
      function trace(v){
       const ctx=v.canvas.getContext('2d'),points=[],labels=[],rows=[],cols=[],saved={};
       for(const method of ['fillRect','strokeRect','fillText']){
        saved[method]=ctx[method];
        ctx[method]=function(...args){
         const [x,y,w,h]=args,t=this.getTransform(),ink=this.fillStyle;
         if(method==='strokeRect'&&w===v.pitch&&h===v.cell){
          const row=Math.round((y-v.y)/v.cell),col=Math.round((x-v.x)/v.pitch);
          cols[col]=(x+w/2)*t.a+t.e;
          rows[v.dataRow(row)]=rect(v).top+(y+h/2)*t.d+t.f;
         }
         if(method==='fillRect'&&['#47596e','#2457d6'].includes(ink)&&w===v.pitch&&h===v.threadHeight/n)
          points.push({x:(x+w/2)*t.a+t.e,y:y+h/2,ink,h});
         if(method==='fillText'&&/^\d+$/.test(x)&&w<=v.headerBottom&&this.textAlign==='center'&&this.textBaseline==='middle')
          labels.push([Number(x),ink]);
         return saved[method].apply(this,args);
        };
       }
       try{v.draw()}finally{Object.assign(ctx,saved)}
       return {points,labels,rows,cols};
      }
      const l=trace(a),r=trace(b),table=document.querySelector('#shaft-counts table');
      const errors=l.points.map(pt=>{
       const c=l.cols.findIndex(x=>Math.abs(pt.x-x)<=1);
       if(c<0)throw Error('missing warp center');
       return {x:Math.abs(pt.x-l.cols[c]),bottom:Math.abs(rect(a).top+pt.y+(thread[c]-.5)*pt.h-table.getBoundingClientRect().bottom),
        blue:(thread[c]===a.selectedShaft)===(pt.ink==='#2457d6')};
      });
      // Clipped rows still have a projected center. Check the actual paint for every visible row.
      const rows=Array.from({length:a.rows},(_,i)=>{
       const projected=v=>rect(v).top+v.y+((a.rotated?i:v.rows-1-i)+.5)*v.cell;
       if((l.rows[i]==null)!==(r.rows[i]==null))throw Error('different visible rows');
       if(l.rows[i]==null&&projected(a)>rect(a).top+a.bodyTop&&projected(a)<rect(a).bottom-a.bottom)throw Error('missing visible row');
       return Math.abs((l.rows[i]??projected(a))-(r.rows[i]??projected(b)));
      });
      return {x:Math.max(0,...errors.map(e=>e.x)),bottom:Math.max(0,...errors.map(e=>e.bottom)),y:Math.max(...rows),
       columns:l.points.length,rows:rows.length,blue:errors.every(e=>e.blue),labels:l.labels,
       selected:a.selectedShaft,rotated:a.rotated,reverse:b.dataRow(0)===0,cell:a.cell,
       hidden:!table.offsetHeight,height:a.threadHeight,limit:a.canvas.clientHeight*.35,
       top:a.headerBottom,origin:[a.x,a.y],color:!!a.yarnColors,band:a.yarnHints.grid?.top-8};
     },{n,thread});
     const info=JSON.stringify({width,n,stage,m});
     assert.ok(m.x<=1&&m.bottom<=1&&m.y<=1&&m.rows===20,info);
     assert.ok(m.rotated===rotated&&m.reverse===rotated&&m.hidden===collapsed&&m.color===color,info);
     assert.ok(m.selected===selected&&m.height<=m.limit&&m.blue,info);
     if(color)assert.ok(m.band>=m.top,info);
     if(collapsed)assert.ok(!m.columns&&!m.labels.length&&!m.height,info);
     else{
      const labels=new Map(m.labels);
      assert.ok(m.columns>0&&labels.has(1)&&labels.has(n),info);
      if(stage==='fit'||stage==='rotate')assert.equal(m.columns,n,info);
      if(n<=16||m.height/n>=9)assert.equal(labels.size,n,info);
      if(selected)assert.equal(labels.get(selected),'#ffffff',info);
     }
     results.push({width,n,stage,x:m.x,y:m.y,bottom:m.bottom,rows:m.rows,columns:m.columns,labels:m.labels.length});
     if(output&&shot)await p.screenshot({path:path.join(output,width+'x640-'+n+'-'+stage+'.png')});
     return m;
    };
    const fit=await check('fit',{shot:true});
    await p.click('#shaft-counts [data-usage-shaft="2"]');
    await check('selected',{selected:2});
    await toggle.click();
    const folded=await check('folded',{selected:2,collapsed:true,shot:n===16});
    assert.ok(folded.cell>=fit.cell);
    await toggle.click();
    await check('restored',{selected:2});
    await p.click('[data-rotate=actual]');
    await check('rotate',{selected:2,rotated:true});
    await p.click('[data-simulation=actual][data-simulation-mode=color]');
    const opts={selected:2,rotated:true,color:true};
    const before=await check('color',{...opts,shot:n===24});
    const box=await p.locator('#chart').boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height*.6;
    await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+12,y+11,{steps:4});await p.mouse.up();
    const pan=await check('pan',opts);
    assert.ok(Math.abs(pan.origin[0]-before.origin[0]+12)<1&&Math.abs(pan.origin[1]-before.origin[1]-11)<1&&pan.top===before.top);
    await p.click('[data-controls=actual] [data-z=in]');
    assert.ok((await check('zoom',opts)).cell>pan.cell);
    await p.click('[data-controls=shaft] [data-z=out]');
    await check('out',opts);
   }
   // More chart height and manual zoom restore all 32 labels. The unused shaft is selectable.
   await p.locator('#chart-height-handle').focus();
   // Allow at least 9 px per shaft under the 35% cap, including a short docked viewport.
   const steps=await p.locator('#chart').evaluate(c=>Math.max(30,Math.ceil((32*9/.35-c.clientHeight)/20)));
   for(let k=0;k<steps;k++)await p.keyboard.press('ArrowDown');
   for(let k=0;k<3;k++)await p.click('[data-controls=actual] [data-z=in]');
   await p.click('#shaft-counts [data-usage-shaft="31"]');
   const enlarged=await p.locator('#chart').evaluate(c=>{
    const v=c.f1,ctx=c.getContext('2d'),fill=ctx.fillText,seen=new Map();
    ctx.fillText=function(s,x,y,...args){
     if(y<=v.headerBottom&&this.textAlign==='center'&&this.textBaseline==='middle')seen.set(+s,this.fillStyle);
     return fill.call(this,s,x,y,...args);
    };
    try{v.draw()}finally{ctx.fillText=fill}
    return [seen.size,seen.get(31),v.thread.includes(31)];
   });
   assert.deepEqual(enlarged,[32,'#ffffff',false]);
   await toggle.click();
   for(const action of ['detail','expand']){
    const [win]=await Promise.all([p.waitForEvent('popup'),p.click('[data-'+action+'=actual]')]);
    const button=win.locator('[data-a=thread]');
    assert.equal(await button.getAttribute('aria-expanded'),'false');
    await button.click();
    assert.equal(await button.getAttribute('aria-expanded'),'true');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await win.close();
   }
   await p.reload();assert.equal(await toggle.getAttribute('aria-expanded'),'true');
   await p.close();
  }
  assert.deepEqual(errors,[]);
  if(output)fs.writeFileSync(path.join(output,'measurements.json'),JSON.stringify(results,null,2));
  console.log(results.length+' F-1 geometry checks passed');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
