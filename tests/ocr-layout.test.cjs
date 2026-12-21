'use strict';
const assert=require('node:assert/strict'),{page,word}=require('./ocr-fixture.cjs');
require('../js/weave-core.js');require('../js/weave-ocr-layout.js');
const {choose,merge,MAX_ROWS}=Weave.ocrLayout;
const read=d=>choose(d,d),both=[1,2].map(i=>read(page(i)));
const result=merge(both,'test','圖片'),notes=result.warnings.join('\n');
assert.deepEqual(both.map(p=>[0,1].map(col=>p.records.filter(r=>r.col===col).reduce((n,r)=>n+r.n,0))),[[16,17],[26,25]]);
assert.equal(result.rows.length,84);
assert.deepEqual([0,16,33,59].map(i=>result.rows[i]),[[4,6,1],[4,7,1],[5,6,1],[5,7,1]]);
assert.ok(result.rows.every(r=>r.length===3&&[4,5].includes(r[0])));
assert.equal(result.threading,'8.6.3.7.9.4.5.6.8.2');
assert.match(notes,/穿紗 10 條已填入/);assert.match(notes,/×2 ×2/);assert.match(notes,/已辨識 84 緯（展開前 76 緯）/);
assert.doesNotMatch(notes,/頁序|兩次辨識/);
assert.match(merge([both[1]]).warnings.join(''),/頁序/);
const single={width:600,height:800,words:[word('3',5,20),word('4',5,60)]};
assert.equal(merge([read(single)]).weave,'3\n4');
const alt={...single,words:[word('912.323',20,1),...single.words]};
assert.doesNotMatch(choose(single,alt).warnings.join(''),/兩次辨識/);
assert.doesNotMatch(choose(single,{text:'3\n5'}).warnings.join(''),/兩次辨識/);
assert.doesNotMatch(choose(single,{text:'3'}).warnings.join(''),/兩次辨識/);
for(const [s,n] of [['×2',2],['x 3',3],['×?',1],['×0',1],['×1001',1],['×1000',1000],['— 9',1]]){
 const v=merge([read({text:'4.7 '+s})]);assert.equal(v.rows.length,n);assert.ok(v.rows.every(r=>r.join('.')==='4.7'));
}
assert.equal(choose({text:'2.4 x2'},{text:'2.4 ×3'}).records[0].n,3);
const plain=page(1);plain.blocks[0].paragraphs[0].lines[0].words=plain.blocks[0].paragraphs[0].lines[0].words.filter(w=>!w.text.includes('_'));
assert.equal(read(plain).threading,'8.6.3.7.9.4.5.6.8.2');
const repeat=read({text:'4.7 ×1000'});
repeat.records=Array(101).fill(repeat.records[0]);
const limited=merge([repeat]);assert.ok(limited.rows.length<=MAX_ROWS);assert.match(limited.warnings.join(''),/超過 100000/);
assert.throws(()=>merge([{records:Array(MAX_ROWS+1)}]),/原始緯數/);
const conflict=choose({text:'7.8.3'},{text:'7.8 ×3'});
assert.equal(merge([conflict]).weave,'7.8\n7.8\n7.8');
const weak=read({words:[word('7.8',10,100),{...word('×6',200,100),confidence:40}]});
assert.equal(merge([weak]).weave,Array(6).fill('7.8').join('\n'));
assert.doesNotMatch(weak.warnings.join(''),/信心/);
const corner=page(2);
corner.blocks[0].paragraphs[0].lines[0].words.push(word('3/8',850,940),word('830.940',140,60));
const noJunk=read(corner);
assert.equal(noJunk.records.length,48);
assert.doesNotMatch(noJunk.warnings.join(''),/830.940/);
assert.ok(noJunk.skipped>both[1].skipped);
for(const [text,n,base] of [['2.3.7x2',2,'2.3.7'],['2.3.7x3',3,'2.3.7'],['5.6 m x2',2,'5.6'],['5.6 m x3',3,'5.6'],['5.6 ~= X 3',3,'5.6'],['5.6 __ ×2',2,'5.6']]){
 const d={words:[{...word(text,10,100),confidence:1}]};
 const sample=merge([choose({text:'5.6.2'},d)]);
 assert.equal(sample.weave,Array(n).fill(base).join('\n'));
 assert.doesNotMatch(sample.warnings.join(''),/信心|兩次辨識/);
}
const {reviewPage,threadLines}=require('./ocr-fixture.cjs');
const review=merge([read(reviewPage(1)),read(reviewPage(2))]);
assert.equal(review.threading,threadLines.join('.'));
assert.equal(review.threading.split('.').length,61);
const expected=result.rows.slice();
expected.splice(0,2,[2,3,7],[2,3,7]);
expected.splice(16,2,[5,6],[5,6]);
expected.splice(21,3,[2,3,7],[2,3,7],[2,3,7]);
expected.splice(38,1);
expected.splice(33,2,[5,6],[5,6],[5,6]);
assert.deepEqual(review.rows,expected);
assert.match(review.notice.info[0],/16＋17、第 2 頁 26＋25/);
assert.match(review.notice.info[1],/×2 ×2.*最後一行/);
assert.equal(review.notice.details.filter(s=>s.startsWith('穿紗')).length,2);
assert.equal(review.notice.details.length,6);
assert.match(review.notice.info[2],/^已略過 \d+ 行非紋版內容$/);
assert.doesNotMatch(review.notice.info.join(''),/4 51/);
assert.doesNotMatch(review.warnings.join(''),/箭頭|簽核|標題|信心|兩次辨識/);
assert.deepEqual(review.notice.details.slice(0,4),[
 '第 1 頁左欄第 15 行『1』未收入','第 2 頁左欄第 25 行『1』未收入',
 '第 2 頁左欄第 26 行『4 51』未收入','第 2 頁右欄第 26 行『2』未收入'
]);
const separated=reviewPage(1),words=separated.blocks[0].paragraphs[0].lines[0].words;
words.find(w=>w.text.includes('➔')).text='5.6';
words.push(word('➔共76條',250,124,140));
assert.equal(read(separated).threading,threadLines.join('.')+'.5.6');
assert.equal(merge([read({text:'1\n2\n3'})]).weave,'1\n2\n3');
assert.equal(merge([read({text:'7.8\nabc\n5 中文\n5.6 abc x2'})]).weave,'7.8');
assert.equal(merge([read({text:'7.8\n5.6 x?'})]).notice.details.filter(s=>s.includes('倍數')).length,1);
const lostArrow=reviewPage(1);
lostArrow.blocks[0].paragraphs[0].lines[0].words.find(w=>w.text.includes('➔')).text='5.6 76';
assert.equal(read(lostArrow).threading,threadLines.join('.'));
const aligned=read({width:800,height:640,words:[word('1.3',20,40),word('5.6 m x2',440,40),word('2',20,70),word('3.4',440,70),word('2.5',20,100),word('3.6',440,100)]});
assert.equal(merge([aligned]).weave,'1.3\n2\n2.5\n5.6\n5.6\n3.4\n3.6');
const reminder='括線倍數不會自動展開，請對照原圖';
assert.equal(merge([read(plain)]).notice.info[1],'穿紗 10 條已填入，'+reminder);
assert.ok(!review.notice.info.join('').includes(reminder));
assert.ok(!merge([aligned]).notice.info.join('').includes(reminder));
const tail=read({width:800,height:700,words:[
 word('1.2.3.4.5.6',20,35,700),
 word('1.2',20,120),word('2.3',440,120),
 word('4 51',20,150),word('2',530,150),
 word('3.4',20,180),word('4.5',440,180),
 word('3',20,210),word('↓',440,210),
 word('簽核',20,630),word('2.5',440,630),
 word('3.6',440,660)
]});
const checked=merge([tail]);
assert.equal(checked.weave,'1.2\n3.4\n2.3\n4.5');
assert.deepEqual(checked.notice.details,[
 '第 1 頁左欄第 2 行『4 51』未收入','第 1 頁左欄第 4 行『3』未收入',
 '第 1 頁右欄第 2 行『2』未收入','第 1 頁右欄第 5 行『2.5』未收入','第 1 頁右欄第 6 行『3.6』未收入'
]);
assert.deepEqual(merge([tail]),checked);
console.log('OCR layout OK');
