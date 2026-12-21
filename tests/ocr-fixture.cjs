'use strict';
const word=(text,x,y,w=80)=>({text,confidence:95,bbox:{x0:x,y0:y,x1:x+w,y1:y+14}});
function page(i){
 const words=[word('AB902',35,15),word(i+'/2',900,20,40),word('5/21',900,950),word('Sign 87',100,970)];
 if(i===1)words.push(word('8.6.3.7.9.4.5.6.8.2',40,70,850),word('I__ ×2 __I',60,100,200),word('I__ ×2 __I',340,100,200));
 for(let col=0;col<2;col++){
  const count=i===1?14:24,x=50+500*col;
  for(let j=0;j<count;j++){
   const y=170+j*27;
   words.push(word([i+3,col+6,j%9+1].join('.'),x,y,140));
   if(j===0||j===4&&!(i===2&&col))words.push(word('—',x+180,y,100),word('×'+(i===1&&col&&j===4?3:2),x+340,y,45));
  }
  words.push(word(col?'|':'1',x+60,170+count*27,10));
 }
 const block=words=>({paragraphs:[{lines:[{words}]}]});
 return {width:1000,height:1000,blocks:[block(words.reverse()),block([word('※',90,855),word('1.2',100,880)])]};
}

// Synthetic rows only. No image, product identifier or real threading sequence.
const threadLines=[20,20,21].map((n,i)=>Array.from({length:n},(_,j)=>(i+j)%9+1).join('.'));
function reviewPage(i){
 const data=page(i),list=data.blocks[0].paragraphs[0].lines[0].words;
 // Substitute the four reported row forms while keeping the same column totals.
 const cases=i===1?[[0,0,'2.3.7x2'],[1,0,'5.6 m x2'],[1,4,'2.3.7x3']]:
  [[0,0,'5.6 m x3'],[0,4,null]];
 for(const [col,row,text] of cases){
  const x=50+col*500,y=170+27*row;
  for(let j=list.length-1;j>=0;j--){
   const w=list[j];
   if(w.bbox.y0!==y)continue;
   if([x+180,x+340].includes(w.bbox.x0))list.splice(j,1);
   else if(text&&w.bbox.x0===x){w.text=text;w.confidence=15}
  }
 }
 if(i===1){
  list.splice(list.findIndex(w=>w.bbox.y0===70),1);
  threadLines.forEach((s,k)=>list.push({...word(s,40,37+k*20,870),confidence:12}));
  list.push(word('5.6➔共76條',40,124,160));
 }else{
  list.push(word('4 51',70,850),word('2',600,850));
 }
 return data;
}
module.exports={page,word,reviewPage,threadLines};
