'use strict';
// Capture mock API writes through Playwright's download stream for existing byte assertions.
module.exports=async function install(page){
 await page.addInitScript(()=>{
  window.showSaveFilePicker=async({suggestedName:name})=>{
   let content=new Uint8Array();
   return {
    name,isSameEntry:async()=>false,
    getFile:async()=>new File([content],name),
    createWritable:async()=>({
     async write(bytes){content=bytes;},
     async close(){
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([content]));
      link.download=name;
      try{link.click();}finally{setTimeout(()=>URL.revokeObjectURL(link.href),5000);}
     }
    })
   };
  };
 });
};
