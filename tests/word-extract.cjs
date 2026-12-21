'use strict';
require('../js/weave-core.js');
require('../js/weave-word.js');
const extract=(bytes,doc=true)=>Weave.word.extractWord(bytes,{doc,titleOf:s=>s.trim(),dedupe:a=>a});
module.exports=extract;
