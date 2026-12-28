// Exercise the actual StudentChrome entry and ticker under React with mock RPCs.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client')
const {act,createElement:h}=React
const prefix='.game-activity-test-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(file,replacements={}){
 let source=ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
 source=source.replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'')
 for(const [old,newer] of Object.entries(replacements))source=source.replaceAll("'./"+old+"'","'./"+name(newer)+"'").replaceAll('"./'+old+'"','"./'+name(newer)+'"')
 return source
}
const stub=save(name('stub'),`
export const isNative=false,dispatchMobileBack=()=>true,AccountName=()=>null,useCosmeticNames=()=>({})
export const calls=[];let results=[],shared=false,eligible=true,held=null
export function setWins(v){results=v}
export function holdNext(){held={}}
export function release(v){const h=held;held=null;h?.resolve?.({data:v,error:null})}
export function setEligible(v){eligible=v;shared=false}
export const production={rpc(key,args={}){let signal;const run=()=>{calls.push({key,args,signal});if(key==='student_preview_recent_game_wins_v1'){if(held)return new Promise(resolve=>held.resolve=resolve);return Promise.resolve({data:results,error:null})}if(key==='student_preview_game_set_activity_shared_v1')shared=args.p_shared;return Promise.resolve({data:{eligible,shared},error:null})}
 return {abortSignal(s){signal=s;return run()},then(resolve,reject){return run().then(resolve,reject)}}
}}
`)
const invite=save(name('invite'),"export default ()=>null")
const ticker=save(name('ticker'),compile('HomeNewsTicker.tsx'))
const activity=save(name('activity'),compile('gameActivity.ts',{productionClient:'stub'}))
const chrome=save(name('chrome'),compile('StudentChrome.tsx',{StudentCosmetics:'stub',mobileRuntime:'stub',mobileBack:'stub',HomeNewsTicker:'ticker',InviteNewsTicker:'invite',gameActivity:'activity'}))
const consent=save(name('consent'),compile('GameActivityConsent.tsx',{gameActivity:'activity'}))
let root
try{
 const Chrome=(await import(chrome.href)).default,Consent=(await import(consent.href)).default
 const svc=await import(stub.href),{homeNewsItems}=await import(ticker.href),{gameActivityHeadlines}=await import(activity.href)
 assert.deepEqual(homeNewsItems('A\n B\n\nC',['D','E']),['A','D','B','E','C'])
 assert.deepEqual(gameActivityHeadlines([{winner_name:'Ali',mode:'duel',opponent_kind:'friend'},{winner_name:'Nope',mode:'other',opponent_kind:'friend'},{winner_name:'Bot Game',mode:'listen',opponent_kind:'bot'},{winner_name:'bad',mode:'duel',opponent_kind:'fake'}]),['فاز Ali بجولة المفردات ضد مستخدم','فاز Bot Game بجولة الاستماع والإملاء ضد بوت'])
 root=createRoot(document.getElementById('root'))
 const uid='test-user',props={activityUid:uid,homeGameActivity:true,homeNews:'إعلان الإدارة',route:'home',title:'Student',name:'Tester',go:()=>{},shown:()=>true,displayName:x=>x.title}
 const tickerText=()=>document.querySelector('.home-news-viewport')?.getAttribute('aria-label')??''
 svc.setWins([{winner_name:'علي',mode:'duel',opponent_kind:'friend'}])
 await act(async()=>root.render(h(Chrome,props,'Home')))
 assert.match(tickerText(),/إعلان الإدارة/);assert.match(tickerText(),/فاز علي بجولة المفردات ضد مستخدم/)
 assert.ok(document.querySelector('.nl-app.nl-has-news'))
 // Disabled activity retains admin news; disabled both hides entire ticker.
 await act(async()=>root.render(h(Chrome,{...props,homeGameActivity:false},'Home')))
 assert.equal(tickerText(),'إعلان الإدارة')
 await act(async()=>root.render(h(Chrome,{...props,homeGameActivity:false,homeNews:undefined},'Home')))
 assert.equal(tickerText(),'')
 // No game-news request outside home.
 const before=svc.calls.length
 await act(async()=>root.render(h(Chrome,{...props,route:'messages'},'Chat')))
 assert.equal(svc.calls.length,before)
 assert.equal(tickerText(),'')
 // Activity alone can show ticker, until offline or user changes.
 await act(async()=>root.render(h(Chrome,{...props,homeNews:undefined},'Home')))
 assert.match(tickerText(),/فاز علي/)
 await act(async()=>window.dispatchEvent(new Event('offline')))
 assert.equal(tickerText(),'')
 svc.setWins([{winner_name:'ثاني',mode:'guess',opponent_kind:'friend'}])
 await act(async()=>window.dispatchEvent(new Event('online')))
 assert.match(tickerText(),/فاز ثاني/)
 svc.holdNext()
 await act(async()=>root.render(h(Chrome,{...props,activityUid:'new-user'},'Home')))
 assert.equal(tickerText(),'إعلان الإدارة')
 // Route change aborts a late pending result so it cannot leak old names.
 await act(async()=>root.render(h(Chrome,{...props,route:'store'},'Store')))
 await act(async()=>svc.release([{winner_name:'خصوصي',mode:'duel',opponent_kind:'friend'}]))
 assert.equal(tickerText(),'')
 assert.equal(svc.calls.filter(x=>x.key==='student_preview_recent_game_wins_v1').at(-1).signal.aborted,true)
 // Consent switch is explicit and persistent via the RPC, disabled if not public.
 const notices=[]
 await act(async()=>root.render(h(Consent,{key:uid,uid,notice:v=>notices.push(v)})))
 const consentButton=()=>document.querySelector('.gh-activity-consent button')
 assert.equal(consentButton().getAttribute('aria-pressed'),'false')
 await act(async()=>consentButton().click())
 assert.equal(consentButton().getAttribute('aria-pressed'),'true')
 await act(async()=>consentButton().click())
 assert.equal(consentButton().getAttribute('aria-pressed'),'false')
 svc.setEligible(false)
 await act(async()=>root.render(h(Consent,{key:'private',uid:'private',notice:v=>notices.push(v)})))
 assert.equal(consentButton().disabled,true)
 assert.match(document.querySelector('.gh-activity-consent').textContent,/حسابات العامة فقط/)
 console.log('PASS: actual home ticker, admin news merge, verified friend/bot text, flag-off, navigation, offline clearing, UID isolation, abort and consent UI')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}
