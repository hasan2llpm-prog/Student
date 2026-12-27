// Mount actual public/personal social widgets with a mocked local backend.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost'})
for(const k of ['window','document','navigator','HTMLElement','Event','MouseEvent'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{act,createElement:h}=React,{createRoot}=await import('react-dom/client')
const prefix='.profile-test-'+process.pid+'-',files=[]
function save(name,code){const u=new URL(prefix+name+'.mjs',import.meta.url);writeFileSync(u,code);files.push(u);return u}
const backend=save('api',`export let visible=true;export const calls=[];export function setVisible(value){visible=value};export const rpc=async name=>name.includes('visible')?visible:true;export const imageUrl=s=>s||'';export const production={from(table){calls.push(table);let head=false,key='';const q={select(_s,o){head=o?.head;return q},eq(k){if(k==='following_id'||k==='follower_id')key=k;return q},is(){return q},order(){return q},limit(){return q},abortSignal(){return q},maybeSingle(){return Promise.resolve({data:{bio:'Test bio'}})},then(resolve){resolve({count:table==='posts'?1:key==='following_id'?7:3,data:head?null:[{id:'post-1',content:'Real example'}]})}};return q}}`)
const follow=save('follow',`export const followChangeEvent='student:follow-change'`)
const source=ts.transpileModule(readFileSync(new URL('../src/ProfileSocial.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText.replace(/import ['"]\.\/stage-profile\.css['"];?\n/g,'').replace(/from ['"]\.\/productionClient['"]/g,"from './"+prefix+"api.mjs'").replace(/from ['"]\.\/followActions['"]/g,"from './"+prefix+"follow.mjs'")
let root
try{
 const {useProfileSocial,ProfileStats,ProfilePosts,ProfileShare}=await import(save('component',source).href),api=await import(backend.href)
 const clicks=[],copied=[]
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>copied.push(s)}})
 function App({id}){const social=useProfileSocial(id);return h(React.Fragment,null,h(ProfileStats,{social}),h(ProfilePosts,{social,onPost:x=>clicks.push(x)}),h(ProfileShare,{id,notice:()=>{}}))}
 root=createRoot(document.getElementById('root'))
 await act(async()=>root.render(h(App,{id:'member'})))
 assert.match(document.body.textContent,/1المنشورات7المتابعون3المتابَعون/)
 await act(async()=>document.querySelector('[aria-label="فتح المنشور"]').click())
 assert.deepEqual(clicks,['post-1'])
 await act(async()=>document.querySelector('.pf-share').click())
 assert.deepEqual(copied,['https://student-b1v.pages.dev/?profile=member'])
 api.setVisible(false);api.calls.length=0
 await act(async()=>root.render(h(App,{id:'private'})))
 assert.equal(api.calls.length,0);assert.equal(document.querySelector('.pf-post-grid'),null)
 console.log('Profile actual stats/grid/share/privacy: PASS')
}finally{if(root)await act(async()=>root.unmount());dom.window.close();for(const f of files)unlinkSync(f)}
