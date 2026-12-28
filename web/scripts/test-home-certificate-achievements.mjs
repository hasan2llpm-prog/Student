// Actual production home layout and achievement component; backend transport mocked only.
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
const prefix='.certificate-achievements-test-'+process.pid+'-',name=x=>prefix+x+'.mjs',files=[]
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
function compile(file,replacements={}){
 let source=ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
 source=source.replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'')
 for(const [old,newer] of Object.entries(replacements))source=source.replaceAll("'./"+old+"'","'./"+name(newer)+"'").replaceAll('"./'+old+'"','"./'+name(newer)+'"')
 return source
}
const stub=save(name('stub'),`
export const isNative=false,dispatchMobileBack=()=>true,AccountName=()=>null,useCosmeticNames=()=>({}),useRecentGameWins=()=>[]
export const calls=[],subscriptions=[];let results=[],held=null,error=false,current=null
export function setRows(v){results=v;error=false}
export function fail(){error=true}
export function holdNext(){held={}}
export function release(v){const h=held;held=null;h?.resolve?.({data:v,error:null})}
export function changed(){current?.callback?.()}
export const production={
 rpc(key){let signal;return {abortSignal(s){signal=s;calls.push({key,signal});if(held)return new Promise(resolve=>held.resolve=resolve);return Promise.resolve({data:results,error:error?Error('offline'):null})}}}, 
 channel(id){const c={id,on(kind,filter,callback){this.kind=kind;this.filter=filter;this.callback=callback;return this},subscribe(){subscriptions.push(this);current=this;return this}};return c}, 
 async removeChannel(c){c.closed=true;if(current===c)current=null}
}
`)
const noop=save(name('noop'),"export default ()=>null;export const homeNewsItems=()=>[]")
const api=save(name('api'),compile('certificateAchievements.ts',{productionClient:'stub'}))
const ticker=save(name('ticker'),compile('HomeCertificateAchievements.tsx',{certificateAchievements:'api'}))
const chrome=save(name('chrome'),compile('StudentChrome.tsx',{StudentCosmetics:'stub',mobileRuntime:'stub',mobileBack:'stub',HomeNewsTicker:'noop',InviteNewsTicker:'noop',gameActivity:'stub'}))
const productionHome=readFileSync(new URL('../src/OriginalAccountPreview.tsx',import.meta.url),'utf8')
assert.match(productionHome,/achievements=\{networkOnline&&!!flag\('placement_certificate_achievements'\)&&actualState\(flag\('placement_certificate_achievements'\),now\)==='active'\?<HomeCertificateAchievements key=\{uid\} uid=\{uid\}\/>:null\}/)
let root
try{
 const {StudentHome}=await import(chrome.href),Ticker=(await import(ticker.href)).default
 const svc=await import(stub.href),{certificateAchievementRows}=await import(api.href)
 const row=(certificate_id,full_name,rating='امتياز',published_at='2026-12-28T23:00:00Z')=>({certificate_id,user_id:'learner-id',full_name,level:'B2',score:90,rating,published_at})
 assert.deepEqual(certificateAchievementRows([row('old','قديم','جيد','2026-12-01T10:00:00Z'),row('new','علي\u202e\nحسن','جيد جداً'),row('new','كرر'),row('bad','مجهول','fake'),{...row('bad2','مجهول'),score:101}]),[{certificateId:'new',name:'علي حسن',rating:'جيد جداً'},{certificateId:'old',name:'قديم',rating:'جيد'}])
 root=createRoot(document.getElementById('root'))
 const render=(uid='viewer',enabled=true,home=true)=>h(home?StudentHome:'div',home?{go:()=>{},shown:()=>false,displayName:x=>x.title,suggestions:h('section',{className:'home-suggestions'},'اقتراحات'),achievements:enabled?h(Ticker,{key:uid,uid}):null}:null)
 const node=()=>document.querySelector('.home-certificate-achievements')
 const headlines=()=>node()?.querySelector('.home-certificate-window')?.getAttribute('aria-label')??''
 svc.setRows([])
 await act(async()=>root.render(render()))
 assert.equal(node(),null)
 assert.equal(svc.calls[0].key,'student_certificate_recent_v1')
 assert.equal(svc.subscriptions[0].filter.table,'student_certificate_activity_signal_v1')
 // Singleton revision refresh: genuine new rows render below home suggestions, not fixed news.
 svc.setRows([row('new','علي حسن','جيد جداً')])
 await act(async()=>svc.changed())
 assert.match(headlines(),/حصل علي حسن على شهادة Student بتقدير جيد جداً/)
 assert.equal(document.querySelector('.home-suggestions').nextElementSibling,node())
 assert.equal(node().closest('.nl-bottom'),null)
 assert.equal(node().textContent.includes('90'),false)
 await act(async()=>node().querySelector('button').click())
 assert.equal(node().querySelector('button').getAttribute('aria-pressed'),'true')
 // Revocation while the page stays open clears the old name immediately.
 svc.holdNext();await act(async()=>svc.changed());assert.equal(node(),null)
 await act(async()=>svc.release([]));assert.equal(node(),null)
 // No stale names survive an RPC failure, offline state, account switch or nav away.
 svc.setRows([row('other','طالب آخر')]);await act(async()=>window.dispatchEvent(new Event('focus')));assert.match(headlines(),/طالب آخر/)
 svc.fail();await act(async()=>window.dispatchEvent(new Event('focus')));assert.equal(node(),null)
 svc.setRows([row('third','طالب جديد')]);await act(async()=>window.dispatchEvent(new Event('online')));assert.match(headlines(),/طالب جديد/)
 await act(async()=>window.dispatchEvent(new Event('offline')));assert.equal(node(),null)
 svc.setRows([row('prev','طالب سابق')]);await act(async()=>window.dispatchEvent(new Event('online')));assert.match(headlines(),/طالب سابق/)
 svc.holdNext();await act(async()=>root.render(render('viewer2')));assert.equal(node(),null)
 const pending=svc.calls.at(-1).signal
 await act(async()=>root.render(render('viewer2',true,false)))
 assert.equal(pending.aborted,true)
 await act(async()=>svc.release([row('late','خاص')]))
 assert.equal(node(),null)
 const before=svc.calls.length
 await act(async()=>root.render(render('viewer2',false)));assert.equal(svc.calls.length,before);assert.equal(node(),null)
 assert.ok(svc.subscriptions.every(x=>x.closed))
 console.log('PASS: real StudentHome placement below suggestions, validated server rows only, realtime singleton refresh, consent revocation, empty/error/offline visibility, uid isolation, navigation abort and admin flag')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(f);dom.window.close()}
