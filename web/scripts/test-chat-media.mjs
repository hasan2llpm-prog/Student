// Tests real media renderer and browser capture logic with controlled DOM/microphone.
import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost'})
for(const key of ['window','document','navigator','HTMLElement','Event','MouseEvent']) Object.defineProperty(globalThis,key,{value:key==='window'?dom.window:dom.window[key],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const temp=[]
function compile(file,name,patch=s=>s){const path=new URL('.chat-media-test-'+process.pid+'-'+name+'.mjs',import.meta.url);writeFileSync(path,patch(ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText));temp.push(path);return path}
const media=await import(compile('chatMedia.ts','media').href)
assert.equal(media.normalizeChatMedia(new File(['test'],'photo.jpg')).mime,'image/jpeg')
assert.equal(media.normalizeChatMedia(new File(['test'],'voice.m4a',{type:'audio/x-m4a'})).kind,'audio')
assert.equal(media.normalizeChatMedia(new File(['test'],'clip.webm',{type:'audio/webm;codecs=opus'})).mime,'audio/webm')
assert.equal(media.normalizeChatMedia(new File(['test'],'lecture.pdf',{type:'application/octet-stream'})).kind,'file')
assert.throws(()=>media.normalizeChatMedia(new File(['test'],'payload.exe',{type:'application/octet-stream'})))
assert.throws(()=>media.normalizeChatMedia(new File([],'empty.jpg')))
let stopped=0,denied=false,tracks
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{if(denied)throw Error('permission denied');tracks=[{stop(){stopped++}}];return{getTracks:()=>tracks}}}})
class Recorder {static isTypeSupported(s){return s==='audio/webm;codecs=opus'};state='inactive';mimeType='audio/webm;codecs=opus';start(){this.state='recording'};stop(){this.state='inactive';this.ondataavailable({data:new Blob(['sound'],{type:'audio/webm'})});this.onstop()}}
globalThis.MediaRecorder=Recorder;window.MediaRecorder=Recorder
const voice=await import(compile('chatVoice.ts','voice',s=>s.replace("import { Capacitor, registerPlugin } from '@capacitor/core';","const Capacitor={isNativePlatform:()=>false};const registerPlugin=()=>({});")).href)
const recording=await voice.startVoiceCapture(),file=await recording.finish();assert.equal(file.type,'audio/webm');assert.equal(file.size,5);assert.equal(stopped,1)
const discarded=await voice.startVoiceCapture();discarded.cancel();assert.ok(stopped>=2)
denied=true;await assert.rejects(voice.startVoiceCapture(),/permission denied/)
const {ChatMediaPreview,LocalMediaPreview}=await import(compile('ChatMediaPreview.tsx','renderer').href)
const root=createRoot(document.getElementById('root'));let opened=0
const resolve=async()=> 'https://files.example/signed'
try{
 await act(async()=>root.render(h(ChatMediaPreview,{kind:'image',reference:'private://a',name:'image',resolve,onOpen:()=>opened++})))
 assert.equal(document.querySelector('img').getAttribute('src'),'https://files.example/signed');await act(async()=>document.querySelector('.dm-photo-button').click());assert.equal(opened,1)
 await act(async()=>root.render(h(ChatMediaPreview,{kind:'video',reference:'private://b',name:'video',resolve,onOpen:()=>opened++})));assert.ok(document.querySelector('video[controls]'))
 await act(async()=>root.render(h(ChatMediaPreview,{kind:'audio',reference:'private://c',name:'voice',resolve,onOpen:()=>opened++})));assert.ok(document.querySelector('audio[controls]'))
 await act(async()=>root.render(h(LocalMediaPreview,{file})));assert.ok(document.querySelector('audio[controls][aria-label="استمع للتسجيل قبل الإرسال"]'))
 await act(async()=>root.render(h(ChatMediaPreview,{kind:'image',reference:'private://error',name:'bad',resolve:async()=>{throw Error('expired')},onOpen:()=>{}})));assert.match(document.body.textContent,/تعذر تحميل المرفق/)
 console.log('PASS: image/video/audio/file MIME, unsupported/empty file, recording preview/permission/cancel, inline image/video/audio and error retry')
}finally{await act(async()=>root.unmount());for(const file of temp)unlinkSync(fileURLToPath(file));dom.window.close()}
