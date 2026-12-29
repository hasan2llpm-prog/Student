import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
import {mentionAt,replaceMention,commentParts} from '../src/commentMentions.ts'
assert.equal(mentionAt('x@example',9),null)
assert.deepEqual(mentionAt('مرحبا @ج',8),{start:6,end:8,query:'ج'})
assert.equal(mentionAt('hi @',4).query,'')
assert.equal(replaceMention('مرحبا @jo نهاية',mentionAt('مرحبا @jo نهاية',9),'jreo').value,'مرحبا @jreo نهاية')
assert.equal(commentParts('hi @jreo @bob. user@mail.com').filter(p=>p.mention).length,2)
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','InputEvent','CompositionEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client');const {act,createElement:h,StrictMode,useState}=React
const prefix='.mention-test-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(filename){return ts.transpileModule(readFileSync(new URL('../src/'+filename,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const stub=save(name('stub'),`
import React from 'react';
export const AccountName=p=>React.createElement('span',null,p.name),useCosmeticNames=()=>({}),ChromeAvatar=()=>null,imageUrl=()=>null;
export const calls=[];export const searchPeople=async(q,signal)=>{calls.push(q);return q==='ج'||q==='j'?[{id:'target',full_name:'جواد',username:'jreo',avatar_url:null},{id:'self',username:'self'}]:[]}
`)
const stable=save(name('stable'),compile('StableField.tsx'))
const component=save(name('component'),compile('CommentMentionBox.tsx').replace(/from ['"]\.\/StableField['"]/g,"from './"+name('stable')+"'").replace(/from ['"]\.\/commentMentions['"]/g,"from '../src/commentMentions.ts'").replace(/from ['"]\.\/(?!\.mention-test-)[^'"]+['"]/g,"from './"+name('stub')+"'"))
let root
try{
 const Box=(await import(component.href)).default,svc=await import(stub.href)
 const Screen=({enabled=true})=>{const [text,setText]=useState('');return h(Box,{uid:'self',value:text,onChange:setText,enabled,busy:false})}
 root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(StrictMode,null,h(Screen))))
 const input=()=>document.querySelector('textarea')
 async function type(value,caret=value.length){await act(async()=>{input().value=value;input().setSelectionRange(caret,caret);input().dispatchEvent(new InputEvent('input',{bubbles:true,data:value}))});await act(async()=>new Promise(r=>setTimeout(r,180)))}
 await act(async()=>{input().focus();input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));input().dispatchEvent(new CompositionEvent('compositionupdate',{bubbles:true,data:'ج'}));input().value='مرحبا @ج';input().setSelectionRange(8,8);await new Promise(r=>setTimeout(r,80))});await act(async()=>new Promise(r=>setTimeout(r,180)));assert.deepEqual(svc.calls,['ج']);assert.match(document.body.textContent,/جواد/);assert(!document.body.textContent.includes('@self'))
 await act(async()=>{input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'ج'}));document.querySelector('[role=option]').click()});assert.equal(input().value,'مرحبا @jreo ');assert.equal(input().selectionStart,input().value.length);assert(!document.querySelector('[role=listbox]'))
 await type('hi @j next',5);assert.equal(svc.calls.at(-1),'j');await act(async()=>document.querySelector('[role=option]').click());assert.equal(input().value,'hi @jreo next')
 await type('test@example');assert(!document.querySelector('[role=listbox]'))
 await act(async()=>root.render(h(Screen,{enabled:false})));await type('@ج');assert(!document.querySelector('[role=listbox]'))
 console.log('PASS: real StableTextarea, Arabic/English first character, no self, caret insertion/preserved suffix, no email trigger, admin flag.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}
