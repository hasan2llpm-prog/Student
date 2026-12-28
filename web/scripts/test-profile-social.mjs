// Mount actual public/personal social widgets against a local mocked RPC backend.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost'})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent','KeyboardEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{act,createElement:h}=React,{createRoot}=await import('react-dom/client')
const prefix='.profile-test-'+process.pid+'-',files=[]
function save(name,code){const u=new URL(prefix+name+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const backend=save('api',`
export let visible=true,hidden=false,owner=true;export const calls=[],rpcCalls=[];
export function setVisible(v){visible=v} export function setOwner(v){owner=v}
export const rpc=async(name,args)=>{
 rpcCalls.push({name,args});
 if(name.includes('community_visible'))return visible;
 if(name.includes('community_available'))return true;
 if(name.includes('list_stats'))return {visible:true,followers:7,following:3,hide_followers:hidden,hide_following:false};
 if(name.includes('list_page')){const h=args.p_kind==='followers'&&hidden;return h&&!owner?{visible:false,hidden:true,items:[],next_offset:null}:{visible:true,hidden:h,items:[{id:args.p_offset?'next-2':'member-2',full_name:args.p_offset?'Second':'First',username:'friend'}],next_offset:args.p_offset?null:1}}
 if(name.includes('list_privacy')){hidden=args.p_hidden;return {visible:true,followers:7,following:3,hide_followers:hidden,hide_following:false}}
 throw Error(name);
};
export const imageUrl=s=>s||'';
export const production={from(table){calls.push(table);let head=false;const q={select(_s,o){head=o?.head;return q},eq(){return q},is(){return q},order(){return q},limit(){return q},abortSignal(){return q},maybeSingle(){return Promise.resolve({data:{bio:'Test bio'}})},then(resolve){resolve({count:1,data:head?null:[{id:'post-1',content:'Real example'}]})}};return q}}
`)
const follow=save('follow',`export const followChangeEvent='student:follow-change'`)
save('back',`export let handler;export function registerMobileBack(h){handler=h;return()=>{handler=undefined}}`)
save('badge',`export default ()=>null`)
const source=ts.transpileModule(readFileSync(new URL('../src/ProfileSocial.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/stage-profile\.css['"];?\n/g,'').replace(/from ['"]\.\/productionClient['"]/g,"from './"+prefix+"api.mjs'").replace(/from ['"]\.\/followActions['"]/g,"from './"+prefix+"follow.mjs'").replace(/from ['"]\.\/mobileBack['"]/g,"from './"+prefix+"back.mjs'").replace(/from ['"]\.\/VerifiedBadge['"]/g,"from './"+prefix+"badge.mjs'")
let root
try{
 const {useProfileSocial,ProfileStats,ProfilePosts,ProfileShare}=await import(save('component',source).href),api=await import(backend.href),back=await import(new URL(prefix+'back.mjs',import.meta.url).href)
 const clicks=[],copied=[],opened=[]
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>copied.push(s)}})
 function App({id,owner=true}){const social=useProfileSocial(id);return h(React.Fragment,null,h(ProfileStats,{social,owner,onProfile:x=>opened.push(x)}),h(ProfilePosts,{social,onPost:x=>clicks.push(x)}),h(ProfileShare,{id,notice:()=>{}}))}
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(App,{id:'member'})))
 assert.match(document.body.textContent,/1المنشورات7المتابعون3المتابَعون/)
 assert.equal(api.calls.includes('follows'),false)
 await act(async()=>document.querySelector('[aria-label="فتح المنشور"]').click())
 assert.deepEqual(clicks,['post-1'])
 await act(async()=>document.querySelector('.pf-share').click())
 assert.deepEqual(copied,['https://student-b1v.pages.dev/?profile=member'])
 await act(async()=>document.querySelector('[aria-label="عرض المتابعون"]').click())
 assert.match(document.querySelector('[role=dialog]').textContent,/First/)
 const toggle=document.querySelector('[role=switch]')
 assert.equal(toggle.getAttribute('aria-checked'),'false')
 await act(async()=>toggle.click());assert.equal(toggle.getAttribute('aria-checked'),'true')
 assert.match(document.querySelector('[role=dialog]').textContent,/First/) // owner still sees it
 await act(async()=>document.querySelector('.pf-follow-more').click())
 assert.match(document.querySelector('[role=dialog]').textContent,/First.*Second/s)
 await act(async()=>document.querySelector('.pf-follow-person').click())
 assert.deepEqual(opened,['member-2']);assert.equal(document.querySelector('[role=dialog]'),null)
 api.setOwner(false)
 await act(async()=>root.render(h(App,{id:'other',owner:false})))
 await act(async()=>document.querySelector('[aria-label="عرض المتابعون"]').click())
 assert.match(document.querySelector('[role=dialog]').textContent,/مخفية/)
 assert.equal(document.querySelector('.pf-follow-person'),null)
 assert.equal(document.querySelector('[role=switch]'),null)
 await act(async()=>back.handler());assert.equal(document.querySelector('[role=dialog]'),null)
 await act(async()=>document.querySelector('[aria-label="عرض المتابَعون"]').click())
 assert.match(document.querySelector('[role=dialog]').textContent,/First/)
 await act(async()=>document.querySelector('[aria-label="إغلاق القائمة"]').click())
 api.setVisible(false);api.calls.length=0
 await act(async()=>root.render(h(App,{id:'private'})))
 assert.equal(api.calls.length,0);assert.equal(document.querySelector('.pf-post-grid'),null)
 assert.equal(document.querySelector('.pf-follow-stat'),null)
 console.log('Profile actual stats/grid/share/privacy/list pagination, owner switch, open profile and native back: PASS')
}finally{if(root)await act(async()=>root.unmount());dom.window.close();for(const f of files)unlinkSync(f)}
