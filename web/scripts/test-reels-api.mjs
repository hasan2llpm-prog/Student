import assert from 'node:assert/strict'
import{readFileSync,writeFileSync,unlinkSync}from'node:fs'
import ts from'typescript'
const prefix='.reels-api-test-'+process.pid,stub=new URL(prefix+'-stub.mjs',import.meta.url),module=new URL(prefix+'.mjs',import.meta.url)
writeFileSync(stub,`export const calls=[];export const production={functions:{invoke:async(name,{body,signal})=>{calls.push(body);if(signal.aborted)throw Error('abort');return {data:body.action==='prepare'?{id:'r',video_upload_url:'https://example.com/v',thumbnail_upload_url:'https://example.com/t'}:{id:'r',state:'ready'}}}}}`)
const js=ts.transpileModule(readFileSync(new URL('../src/reelsApi.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace("'./productionClient'",JSON.stringify('./'+prefix+'-stub.mjs'))
writeFileSync(module,js)
const puts=[]
globalThis.XMLHttpRequest=class{constructor(){this.upload={}}open(method,url){this.url=url;assert.equal(method,'PUT')}setRequestHeader(k,v){assert.equal(k,'Content-Type');this.mime=v}send(b){puts.push([this.url,this.mime,b.size]);this.upload.onprogress({loaded:b.size});this.status=200;queueMicrotask(()=>this.onload())}abort(){this.onabort()}}
try{const {uploadReel,inspectVideo}=await import(module.href),{calls}=await import(stub.href),progress=[]
const v=new Blob(['mp4']),t=new Blob(['jpg'])
const result=await uploadReel(v,t,'A','B','uuid',new AbortController().signal,n=>progress.push(n))
assert.deepEqual(puts,[['https://example.com/v','video/mp4',3],['https://example.com/t','image/jpeg',3]])
assert.deepEqual(calls.map(x=>x.action),['prepare','finish']);assert.equal(calls[0].video_bytes,3);assert.equal(calls[0].thumbnail_bytes,3);assert.equal(progress.at(-1),100);assert.equal(result.state,'ready')
await assert.rejects(inspectVideo({name:'bad.exe',size:5},new AbortController().signal),/invalid/)
console.log('PASS: exact-size direct upload MIME, monotonic progress, server finalize, rejection of invalid format')
}finally{unlinkSync(stub);unlinkSync(module)}
