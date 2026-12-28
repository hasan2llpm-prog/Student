// Exercises actual production sendMessage and attachmentUrl with a mock client.
// No storage upload or live account used.
import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const temp=[]
const suffix=String(process.pid)
function save(name,code){const path=new URL('.chat-transport-'+suffix+'-'+name+'.mjs',import.meta.url);writeFileSync(path,code);temp.push(path);return path}
function compile(file,name,patch=s=>s){return save(name,patch(ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText))}
const media=compile('chatMedia.ts','media')
const stub=save('stub',`
 export const calls=[];export let ready=false,blocked=false,fail=false;
 export const setReady=v=>ready=v,setBlocked=v=>blocked=v,setFail=v=>fail=v;
 export const PROD_URL='https://example.test'
 export const PAGE=20,sortMessages=x=>x,messagePreview=x=>x.body
 export const imageUrl=()=>null
 export const production={storage:{from(bucket){calls.push(['bucket',bucket]);return {async upload(path,file,o){calls.push(['upload',path,file.size,o.contentType]);return {error:null}},async remove(paths){calls.push(['remove',paths]);return {error:null}},async createSignedUrl(path,expiry){calls.push(['sign',path,expiry]);return{data:{signedUrl:'https://example.test/signed'}}}}}}}
 export async function rpc(name,args){calls.push(['rpc',name,args]);if(name.includes('ready'))return !blocked&&ready;if(name.includes('register')){ready=true;return null}if(name.includes('send_private')){if(fail)throw Error('send denied');return 'message-id'}return null}
`)
const relative=p=>'./'+fileURLToPath(p).split('/').at(-1)
const apiPath=compile('productionChatApi.ts','api',s=>s.replace(/from ['"]\.\/chatMedia['"]/g,`from '${relative(media)}'`).replace(/from ['"]\.\/(productionClient|stageChatApi)['"]/g,`from '${relative(stub)}'`))
try{
 const api=await import(apiPath.href),client=await import(stub.href),phases=[]
 const me='00000000-0000-0000-0000-000000000001',thread='00000000-0000-0000-0000-000000000002'
 await api.sendMessage(me,thread,'',new File(['a'],'photo.jpg'),null,p=>phases.push(p))
 assert.equal(client.calls[0][1],'student_private_chat_media_ready_beta_v1');assert.equal(client.calls[1][1],'student_register_private_chat_media_beta_v1')
 const upload=client.calls.find(c=>c[0]==='upload');assert.equal(upload[3],'image/jpeg');assert.match(upload[1],new RegExp('^direct/'+thread+'/'+me+'/[a-f0-9-]+\\.jpg$'))
 const request=client.calls.find(c=>c[1]==='student_send_private_chat_media_beta_v1')[2];assert.equal(request.p_object,upload[1]);assert.equal(request.p_type,'image')
 assert.equal(await api.attachmentUrl('beta-chat-private://'+upload[1]),'https://example.test/signed')
 assert.ok(client.calls.filter(c=>c[0]==='bucket').every(c=>c[1]==='student-beta-chat-private-v1'))
 for(const [name,type,kind] of [['clip.mp4','video/mp4','video'],['voice.m4a','audio/mp4','audio'],['lecture.pdf','application/pdf','file']]){await api.sendMessage(me,thread,'',new File(['data'],name,{type}),null,()=>{});assert.equal(client.calls.at(-1)[2].p_type,kind)}
 client.setBlocked(true);const count=client.calls.filter(c=>c[0]==='upload').length;await assert.rejects(api.sendMessage(me,thread,'',new File(['a'],'test.pdf'),null,()=>{}));assert.equal(client.calls.filter(c=>c[0]==='upload').length,count)
 client.setBlocked(false);client.setFail(true);await assert.rejects(api.sendMessage(me,thread,'',new File(['a'],'test.pdf'),null,()=>{}));assert.equal(client.calls.at(-1)[0],'remove')
 console.log('PASS: real production API sends all attachment kinds through private storage, registration retry, signed viewing, permission rejection before upload, failed-send cleanup')
}finally{for(const path of temp)unlinkSync(fileURLToPath(path))}
