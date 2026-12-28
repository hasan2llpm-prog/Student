import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require=createRequire(process.env.STUDENT_TS_REQUIRE||new URL('../package.json',import.meta.url))
const ts=require('typescript'),React=require('react')
const {JSDOM}=process.env.STUDENT_JSDOM?createRequire(process.env.STUDENT_JSDOM)('jsdom'):require('jsdom')
const dom=new JSDOM('<main id="root"></main>',{url:'https://student.test/'})
for(const k of ['window','document','HTMLElement','Event','MouseEvent','InputEvent','FormData','CustomEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const {createRoot}=require('react-dom/client')
const root=createRoot(document.getElementById('root')),act=React.act
let calls=[]
const catalog=[{id:'heart',title:'قلب متحرك',icon:'heart',color:'#ff3333',price:10,active:true}]
const data={enabled:true,balance:5000029,earned:35,spent:6,received:2,free_amount:5000000,free_enabled:true,free_eligible:true,free_balance:5000000,earned_balance:29,gift_spendable:10000029,catalog,tasks:[],ledger:[]}
const rpc=async(name,args)=>{calls.push({name,args});switch(name){case 'student_room_gift_treasury_v1':return data;case 'student_room_gift_events_v1':return [];case 'student_room_gift_send_v1':return {id:'test',balance:5000019};case 'student_room_gift_admin_v1':return {settings:{daily_points:10,weekly_points:25,free_allowance_enabled:true,free_allowance_amount:5000000},tasks:[],catalog};case 'student_room_gift_admin_save_v1':return {ok:true};default:throw Error(name)}}
const compile=(source,custom=require)=>{const m={exports:{}};const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','module','exports',code)(custom,m,m.exports);return m.exports}
const stable=compile(process.env.STUDENT_STABLE_SOURCE||readFileSync(new URL('../src/StableField.tsx',import.meta.url),'utf8'))
const {GiftTreasury,RoomGifts,RoomGiftAdmin}=compile(process.env.STUDENT_GIFTS_SOURCE||readFileSync(new URL('../src/RoomGifts.tsx',import.meta.url),'utf8'),p=>p==='./productionClient'?{rpc}:p==='./StableField'?stable:p==='./mobileBack'?{registerMobileBack:()=>()=>{}}:p.endsWith('.css')?{}:require(p))
const notice=()=>{},render=async(component)=>act(async()=>{root.render(component);await new Promise(r=>setTimeout(r,0))})
const click=async(el)=>act(async()=>{el.click();await new Promise(r=>setTimeout(r,0))})
const button=(s)=>[...document.querySelectorAll('button')].find(e=>e.textContent.includes(s))
const text=()=>document.body.textContent
try{
 await render(React.createElement(GiftTreasury,{notice,expanded:true}))
 assert.match(text(),/رصيد الهدايا المجاني/);assert.match(text(),/رصيد المهام المكتسب/);assert.ok(text().includes((5000000).toLocaleString('ar-IQ')));assert.match(text(),/يتجدد تلقائياً/)
 await render(React.createElement(RoomGifts,{roomId:'room',me:'sender',members:[{id:'sender',name:'أنا'},{id:'recipient',name:'عضو'}],notice}))
 await click(document.querySelector('button[aria-label="إهداء أعضاء الغرفة"]'))
 const select=document.querySelector('select');await act(async()=>{select.value='recipient';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,0))})
 await click(button('قلب متحرك'));assert.match(text(),/يُستخدم الرصيد المجاني أولاً/)
 assert.equal(button('إرسال الهدية').disabled,false);await click(button('إرسال الهدية'))
 assert.equal(calls.filter(x=>x.name==='student_room_gift_send_v1').length,1)
 await render(React.createElement(RoomGiftAdmin,{notice}));await click(button('إعدادات خزنة النقاط والهدايا'))
 const input=document.querySelector('input[name="free_amount"]'),toggle=document.querySelector('input[name="free_active"]')
 assert.equal(input.value,'5000000');assert.equal(toggle.checked,true)
 input.value='2500000';toggle.checked=false
 await act(async()=>{input.form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,0))})
 const save=calls.find(x=>x.name==='student_room_gift_admin_save_v1'&&x.args.p_kind==='free_allowance')
 assert.equal(save.args.p_points,2500000);assert.equal(save.args.p_active,false)
 console.log('PASS: actual React gift vault balances, recipient gift send, admin change amount and disable')
}finally{await act(async()=>root.unmount());dom.window.close()}
