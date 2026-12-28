import assert from 'node:assert/strict'
import{readFileSync,writeFileSync,unlinkSync}from'node:fs'
import ts from'typescript'
const prefix='.imagekit-reels-test-'+process.pid,stub=new URL(prefix+'-stub.mjs',import.meta.url),module=new URL(prefix+'.mjs',import.meta.url)
writeFileSync(stub,`export const calls=[];const spec=(name)=>({url:'https://upload.imagekit.io/api/v2/files/upload',token:'test-signature',fields:{fileName:name,folder:'/demo',isPrivateFile:'true',overwriteFile:'false',useUniqueFileName:'false',checks:'file.size'}});export const production={functions:{invoke:async(name,{body,signal})=>{calls.push(body);if(signal.aborted)throw Error('abort');return {data:body.action==='prepare'?{id:'r',video_upload:spec('video.mp4'),thumbnail_upload:spec('thumb.jpg')}:{id:'r',state:'ready'}}}}}`)
const js=ts.transpileModule(readFileSync(new URL('../src/reelsApi.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace("'./productionClient'",JSON.stringify('./'+prefix+'-stub.mjs'))
writeFileSync(module,js)
const posts=[]
globalThis.XMLHttpRequest=class{constructor(){this.upload={}}open(method,url){assert.equal(method,'POST');assert.equal(url,'https://upload.imagekit.io/api/v2/files/upload')}send(f){const file=f.get('file');posts.push({name:f.get('fileName'),size:file.size,isPrivate:f.get('isPrivateFile'),token:f.get('token')});this.upload.onprogress({loaded:file.size});this.status=200;this.responseText=JSON.stringify({fileId:posts.length===1?'123456789012345678901234':'223456789012345678901234'});queueMicrotask(()=>this.onload())}abort(){this.onabort()}}
try{const {uploadReel,inspectVideo,directUpload,MAX_VIDEO_BYTES}=await import(module.href),{calls}=await import(stub.href),progress=[]
assert.equal(MAX_VIDEO_BYTES,3*1024*1024)
const v=new Blob(['mp4'],{type:'video/mp4'}),t=new Blob(['jpg'],{type:'image/jpeg'})
const result=await uploadReel(v,t,'A','B','uuid',new AbortController().signal,n=>progress.push(n))
assert.deepEqual(posts.map(x=>x.name),['video.mp4','thumb.jpg']);assert(posts.every(x=>x.isPrivate==='true'&&x.token==='test-signature'))
assert.deepEqual(calls.map(x=>x.action),['prepare','finish']);assert.equal(calls[0].video_bytes,3);assert.equal(calls[1].video_file_id,'123456789012345678901234');assert.equal(calls[1].thumbnail_file_id,'223456789012345678901234');assert.equal(progress.at(-1),100);assert(progress.every((v,i)=>i===0||v>=progress[i-1]));assert.equal(result.state,'ready')
await assert.rejects(inspectVideo({name:'bad.exe',size:5},new AbortController().signal),/invalid/)
await assert.rejects(directUpload({url:'https://evil.example',token:'x',fields:{}},v,new AbortController().signal,()=>{}),/invalid/)
console.log('PASS ImageKit direct multipart upload, exact IDs, progress, blocked untrusted upload URL')
}finally{unlinkSync(stub);unlinkSync(module)}
