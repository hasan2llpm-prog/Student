/* The optional core bytes are SHA-256 verified by the signed app before
   they reach this dedicated worker. No image or user text is transmitted. */
self.onmessage=event=>{
 const data=event.data
 if(data?.type!=='student-ocr-bootstrap'||!(data.core instanceof ArrayBuffer))return
 self.onmessage=null
 let url
 try{
  url=URL.createObjectURL(new Blob([data.core],{type:'application/javascript'}))
  importScripts(url)
  if(typeof self.TesseractCore==='undefined'&&typeof self.TesseractCoreWASM!=='undefined')self.TesseractCore=self.TesseractCoreWASM
  if(typeof self.TesseractCore==='undefined')throw Error('core missing')
  importScripts(new URL('worker.min.js',self.location.href).href)
  postMessage({type:'student-ocr-bootstrap',ok:true})
 }catch{postMessage({type:'student-ocr-bootstrap',ok:false})}
 finally{if(url)URL.revokeObjectURL(url)}
}
