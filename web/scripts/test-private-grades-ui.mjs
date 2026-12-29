import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {JSDOM} from 'jsdom'
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','Event','MouseEvent','InputEvent','FormData','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.requestAnimationFrame=dom.window.requestAnimationFrame.bind(dom.window);globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const prefix='.grades-ui-'+process.pid+'-',files=[]
function save(n,code){const u=new URL(prefix+n+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(n){return ts.transpileModule(readFileSync(new URL('../src/'+n,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
const mock=save('api',`
export const calls=[];let locked=false;let pin=false;let rows={student:[],teacher:[]};let maxima={student:{exam1:50,exam2:100,exam3:100,daily:20,final:100},teacher:{first1:80,first1_daily:20}}
export function gradeError(e){return String(e?.message||e)}
export async function gradeAction(a,p={}){calls.push([a,p]);if(a==='status')return {modes:['student','teacher'],pin_enabled:pin};if(a==='set_pin'){pin=true;locked=false;return {ok:true,pin_enabled:true,token:'secret'}}if(a==='lock'){locked=true;return {ok:true}}if(a==='unlock'){if(p.p_pin!=='123456')return {error:'wrong_pin'};locked=false;return {ok:true,pin_enabled:true,token:'secret'}}if(a==='remove_pin'){pin=false;return {ok:true,pin_enabled:false}}if(pin&&(locked||p.p_token!=='secret'))return {error:'locked'};if(a==='list')return {rows:rows[p.p_mode],maxima:maxima[p.p_mode]};if(a==='save'){const r={...p.p_row,version:p.p_row.version+1};rows[p.p_mode]=[...rows[p.p_mode].filter(x=>x.id!==r.id),r];return {ok:true,row:r}}if(a==='delete'){rows[p.p_mode]=rows[p.p_mode].filter(x=>x.id!==p.p_row.id);return {ok:true}}if(a==='set_maxima'){maxima[p.p_mode]=p.p_row;return {ok:true,maxima:p.p_row}}throw Error(a)}
`)
save('stable',compile('StableField.tsx'))
save('search',compile('searchText.ts'))
save('back','export const registerMobileBack=()=>()=>{}')
const screen=save('screen',compile('PrivateGradesScreen.tsx').replace(/import ['"][^'"]+\.css['"];?/g,'').replace(/from ['"]\.\/StableField['"]/g,'from "./'+prefix+'stable.mjs"').replace(/from ['"]\.\/searchText['"]/g,'from "./'+prefix+'search.mjs"').replace(/from ['"]\.\/mobileBack['"]/g,'from "./'+prefix+'back.mjs"').replace(/from ['"]\.\/privateGradesApi['"]/g,'from "./'+prefix+'api.mjs"'))
const root=createRoot(document.getElementById('root'))
try{const {default:Screen,gradeTotals}=await import(screen.href),{calls}=await import(mock.href)
 assert.deepEqual(gradeTotals({first1:70,first1_daily:18,absences:5},{first1:80,first1_daily:20},['first1','first1_daily','absences']),{sum:88,max:100,filled:2,total:2})
 assert.deepEqual(gradeTotals({exam1:0},{exam1:50},['exam1','exam2']),{sum:0,max:50,filled:1,total:2})
 await act(async()=>root.render(h(Screen,{notice:()=>{}})))
 const btn=(s)=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(s))
 const click=async el=>{assert(el);await act(async()=>el.click())}
 const input=(name,value)=>{const el=document.querySelector('[name="'+name+'"]');assert(el,name);el.value=value;el.dispatchEvent(new InputEvent('input',{bubbles:true,data:value}))}
 const submit=async selector=>await act(async()=>document.querySelector(selector).dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 await click(document.querySelector('[aria-label="إضافة مادة"]'));await act(async()=>{input('label','English');input('exam1','٠');input('daily','١٨')});await submit('.pg-editor')
 assert(document.querySelector('.pg-table tbody tr').textContent.includes('English'));assert.equal(document.querySelectorAll('.pg-table tbody .pg-row-name').length,1);assert.equal(document.querySelectorAll('.pg-table thead th').length,7);assert(document.querySelector('.pg-overall').textContent.includes('18/ 70'))
 await click(btn('الأستاذ'));await click(document.querySelector('[aria-label="إضافة طالب"]'));await act(async()=>{input('label','Student name');input('section','A');input('first1','70');input('first1_daily','18');input('absences','3')});await submit('.pg-editor')
 assert(document.querySelector('.pg-table tbody tr').textContent.includes('Student name'));assert.equal(document.querySelectorAll('.pg-table thead tr').length,2);assert.equal(document.querySelectorAll('.pg-table thead [scope=colgroup]').length,4);assert([...document.querySelectorAll('.pg-table .pg-cell.pg-sum')].some(x=>x.textContent.includes('88/ 100')));assert(calls.some(([a,p])=>a==='save'&&p.p_row.grades.absences===3))
 await click([...document.querySelectorAll('.pg-sheet-tabs button')].find(b=>b.textContent==='الفصل الأول'));assert.equal(document.querySelectorAll('.pg-table thead [scope=colgroup]').length,1);await click([...document.querySelectorAll('.pg-sheet-tabs button')].find(b=>b.textContent==='الكل'));await click(document.querySelector('[aria-label="إعدادات السجل"]'));await click(btn('تحديد الدرجات الكاملة'));await act(async()=>input('first1','90'));await submit('.pg-editor');assert([...document.querySelectorAll('.pg-table .pg-cell.pg-sum')].some(x=>x.textContent.includes('88/ 110')))
 await click(document.querySelector('[aria-label="إعدادات السجل"]'));await click(btn('رمز أمان'));await act(async()=>{input('new','123456');input('confirm','123456')});await submit('.pg-dialog');assert(!document.querySelector('.pg-hero'));assert(!document.querySelector('.pg-search'));await click(document.querySelector('[aria-label="إعدادات السجل"]'));assert(btn('تغيير الرمز'))
 await click(btn('قفل'));assert(!document.querySelector('.pg-table tbody tr'));assert(!document.body.textContent.includes('Student name'))
 await act(async()=>input('pin','123456'));await submit('.pg-lock');assert(document.querySelector('.pg-table tbody tr').textContent.includes('Student name'))
 // Deleting requires the confirmation button.
 await click(document.querySelector('[aria-label="تعديل Student name"]'));await click(document.querySelector('[aria-label="حذف Student name"]'));assert(document.querySelector('.pg-table tbody tr'));await click(document.querySelector('.pg-danger'));assert(!document.querySelector('.pg-table tbody .pg-row-name'))
 console.log('PASS: student and teacher forms, Arabic digits, configurable maxima, auto totals excluding absences, PIN lock hides records, unlock, confirmed deletion')
}finally{await act(async()=>root.unmount());files.forEach(f=>unlinkSync(f));dom.window.close()}
