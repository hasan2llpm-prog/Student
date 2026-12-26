// Run with jsdom installed as a temporary test-only dependency:
// STUDENT_JSDOM=/path/to/jsdom/lib/api.js node scripts/test-stable-fields.mjs
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {pathToFileURL,fileURLToPath} from 'node:url';
import ts from 'typescript';
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true});
for(const k of ['window','document','HTMLElement','HTMLInputElement','HTMLTextAreaElement','InputEvent','CompositionEvent','Event','FormData'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const React=await import('react'),{createRoot}=await import('react-dom/client');
const {act,useState,createElement:h}=React;
const source=new URL('../src/StableField.tsx',import.meta.url);
const compiled=new URL('./.stable-field-test-'+process.pid+'.mjs',import.meta.url);
writeFileSync(compiled,ts.transpileModule(readFileSync(source,'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText);
let root;
try{
 const {StableInput,StableTextarea}=await import(compiled.href);
 let setTick,clear,model={a:'',b:''},calls=0;
 function Demo(){
  const [a,setA]=useState(''),[b,setB]=useState(''),[tick,sTick]=useState(0);
  setTick=sTick;clear=()=>{setA('');setB('')};model={a,b};
  return h('form',null,h(StableInput,{name:'search',value:a,onChange:e=>{calls++;setA(e.target.value)}}),h(StableTextarea,{name:'message',value:b,onInput:e=>setB(e.currentTarget.value)}),h('input',{type:'password',name:'password',defaultValue:''}),h('output',null,tick));
 }
 root=createRoot(document.getElementById('root'));
 await act(async()=>root.render(h(Demo)));
 const a=document.querySelector('[name=search]'),b=document.querySelector('[name=message]'),pw=document.querySelector('[name=password]');
 function input(el,value,{composing=false,type='insertText'}={}){
  const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
  el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:type,isComposing:composing,data:value.slice(-1)}));
 }
 await act(async()=>a.focus());
 let text='';
 for(const ch of 'مرحبا بالعراق Student'){
   text+=ch;await act(async()=>{input(a,text);setTick(n=>n+1)});
   assert.equal(a.value,text);assert.equal(model.a,text);assert.equal(document.activeElement,a);assert.equal(a.selectionStart,text.length);
 }
 assert.equal(calls,[...'مرحبا بالعراق Student'].length,'one update per input');
 await act(async()=>{a.setSelectionRange(3,3);setTick(n=>n+1)});assert.equal(a.selectionStart,3);assert.equal(a.value,text);
 await act(async()=>{a.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));input(a,'اختب',{composing:true});setTick(n=>n+1)});assert.equal(a.value,'اختب');
 await act(async()=>{input(a,'اختبار',{composing:true});setTick(n=>n+1)});assert.equal(a.value,'اختبار');
 await act(async()=>{a.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'اختبار'}));input(a,'اختبار')});assert.equal(model.a,'اختبار');
 await act(async()=>{input(a,'اختبا',{type:'deleteContentBackward'});setTick(n=>n+1)});assert.equal(model.a,'اختبا');assert.equal(a.value,'اختبا');
 await act(async()=>{b.focus();input(b,'رسالة عربية\nHello',{type:'insertFromPaste'});setTick(n=>n+1)});assert.equal(b.value,'رسالة عربية\nHello');assert.equal(model.b,b.value);
 await act(async()=>{input(pw,'secret-example');setTick(n=>n+1)});assert.equal(new FormData(a.form).get('password'),'secret-example');
 assert.equal(new FormData(a.form).get('search'),'اختبا');
 await act(async()=>clear());assert.equal(a.value,'');assert.equal(b.value,'');assert.equal(pw.value,'secret-example');
 console.log('PASS: Arabic and English typing; one update per keystroke; timer rerenders; focus/caret; composition; delete; paste; form data; deliberate reset.');
}finally{if(root)await act(async()=>root.unmount());unlinkSync(fileURLToPath(compiled));dom.window.close()}
