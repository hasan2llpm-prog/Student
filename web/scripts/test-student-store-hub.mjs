// Run from web: STUDENT_JSDOM=/absolute/path/to/jsdom/lib/api.js node scripts/test-student-store-hub.mjs
import {cp,writeFile,mkdtemp,symlink,readdir,readFile,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {build} from 'vite'
import react from '@vitejs/plugin-react'
const base=resolve(import.meta.dirname,'..')
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const workspace=await mkdtemp(join(base,'.store-hub-test-'))
try{
 await cp(join(base,'src'),join(workspace,'src'),{recursive:true})
 await symlink(join(base,'node_modules'),join(workspace,'node_modules'),'dir')
 const files={
  "entry.tsx": "import React from 'react'\nimport {createRoot} from 'react-dom/client'\nimport StudentStoreHub from './src/StudentStoreHub'\nimport {dispatchMobileBack} from './src/mobileBack'\nlet fetches:string[][]=[]\nwindow.addEventListener('seller-fetch',e=>fetches.push((e as CustomEvent).detail))\nconst root=createRoot(document.querySelector('#app')!)\nconst wait=()=>new Promise(r=>setTimeout(r,100))\nconst click=(t:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.includes(t))?.click()\nfunction check(ok:any,msg:string){if(!ok)throw Error(msg)}\nconst render=(enabled=true)=>root.render(<StudentStoreHub uid=\"me\" admin={false} notice={()=>{}} onMessage={()=>{}} pointsEnabled={enabled} cosmeticsEnabled={enabled} codesEnabled={enabled}/>)\nasync function test(){render();await wait();check(document.querySelectorAll('.student-store-tile').length===7,'seven categories');check(document.querySelectorAll('.student-store-products .mk-row').length===2,'two products');check(fetches.every(a=>a.length===1&&a[0]==='seller'),'seller fetch bounded');click('المنتجات الرقمية');await wait();check(document.querySelectorAll('.student-store-products .mk-row').length===1,'digital-only product');click('PDF');await wait();check(document.body.textContent?.includes('تفاصيل السلعة'),'details');dispatchMobileBack();await wait();check(!document.body.textContent?.includes('تفاصيل السلعة'),'detail back');dispatchMobileBack();await wait();check(document.querySelectorAll('.student-store-tile').length===7,'hub back');click('خزنة النقاط');await wait();check(document.body.textContent?.includes('آخر العمليات'),'expanded treasury');render(false);await wait();check(document.querySelectorAll('.student-store-tile').length===4,'flags redirect and gate categories');document.body.setAttribute('data-result','PASS')}\ntest().catch(e=>document.body.setAttribute('data-result','FAIL:'+e.message))\n",
  "src/marketBackend.tsx": "const item=(id:string,kind:string,title:string)=>({id,kind,title,description:'Description',seller_id:'seller',price_iqd:1000,status:'active',image_path:id,demo:false})\nconst rows=[item('1','physical','Book'),item('2','digital','PDF')]\nexport function MarketBackendProvider({children}:any){return children}\nexport function useMarketBackend(){return {api,client,prefix:'test_',productionMode:true}}\nconst api={snapshot:async()=>({items:rows,orders:[],verifications:[]}),signed:async()=>'data:image/svg+xml,%3Csvg xmlns=\"http://www.w3.org/2000/svg\"/%3E'}\nconst client={channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:()=>{},from:()=>({select:()=>({in:async(_k:string,ids:string[])=>{window.dispatchEvent(new CustomEvent('seller-fetch',{detail:ids}));return {data:[{id:'seller',full_name:'Ali'}]}}})})}\n",
  "src/StudentCosmetics.tsx": "export function CosmeticsStore(){return <div>real cosmetics view</div>}\nexport function AccountName({name}:any){return <span>{name}</span>}\nexport function useCosmeticNames(){return {}}\n",
  "src/ReferralStore.tsx": "export default function ReferralStore(){return <div>real referral view</div>}\n",
  "src/productionClient.ts": "export async function rpc(){return {enabled:true,balance:12,earned:12,spent:0,received:0,catalog:[],tasks:[],ledger:[]}}\n"
}
 for(const [file,source] of Object.entries(files))await writeFile(join(workspace,file),source)
 await writeFile(join(workspace,'index.html'),'<div id="app"></div><script type="module" src="/entry.tsx"></script>')
 await build({root:workspace,configFile:false,plugins:[react()],logLevel:'error'})
 const js=(await readdir(join(workspace,'dist/assets'))).find(f=>f.endsWith('.js'))
 const dom=new JSDOM('<div id="app"></div>',{url:'https://test.example/',runScripts:'dangerously',pretendToBeVisual:true})
 try{
 dom.window.eval(await readFile(join(workspace,'dist/assets',js),'utf8'))
 for(let i=0;i<100&&!dom.window.document.body.dataset.result;i++)await new Promise(r=>setTimeout(r,50))
 const result=dom.window.document.body.dataset.result
 if(result!=='PASS') throw Error(result||'test timed out')
 console.log('PASS store hub categories, actual products/detail/back, remote flags, bounded seller fetch, expanded treasury')
 }finally{dom.window.close()}
}finally{await rm(workspace,{recursive:true,force:true})}
