// Test the actual signed-release shell and menu in a DOM, stubbing network boundaries only.
// STUDENT_JSDOM=/path/to/jsdom/lib/api.js node scripts/test-route-history.mjs
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','location','history','HTMLElement','Event','MouseEvent','URL','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react'),{createRoot}=await import('react-dom/client'),{act,createElement:h}=React
const prefix='.route-test-'+process.pid+'-',files=[]
const filename=x=>prefix+x+'.mjs'
function save(name,source){const u=new URL(filename(name),import.meta.url);writeFileSync(u,source);files.push(u);return u}
function compile(source){return ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText}
function actual(name){
 let source=compile(readFileSync(new URL('../src/'+name+(['mobileBack','searchText'].includes(name)?'.ts':'.tsx'),import.meta.url),'utf8')).replace(/import ['"]\.\/[^'"]+\.css['"];?\n/g,'').replace(/(from |import\()(['"])\.\/([\w-]+)\2/g,(_,start,q,id)=>start+q+'./'+filename(id)+q)
 return save(name,source)
}
const simple=(name,text=name)=>save(name,`import {createElement as h} from 'react';export default ()=>h('div',null,${JSON.stringify(text)})`)
const imports=['StudentStartup','OriginalAuthScreen','OfflineStudyScreen','ReferralStore','ApkUpdatePanel','OtaUpdatePanel','OriginalTranslationScreen','StageMarket','StageGameHubs','ReaderLauncher','ProductionAdmin']
for(const name of imports)simple(name)
save('stableRefresh',`export const useStableOnline=()=>true,unchanged=(a,b)=>b`)
save('StudentCosmetics',`import {createElement as h} from 'react';export const useCosmeticNames=()=>({}),useCosmeticReceipt=()=>{},AccountName=({name})=>h('span',null,name),CosmeticName=({name})=>h('span',null,name),CosmeticFrame=({children})=>children,ProfileAccent=({children})=>children,CosmeticsMarket=({children})=>children,NameFontPicker=()=>h('button',null,'الخطوط'),ProfileDecorations=()=>h('button',null,'الزينة')`)
save('StableField',`import {createElement as h} from 'react';export const StableTextarea=p=>h('textarea',p),StableInput=p=>h('input',p)`)
save('offlineLearningQueue',`export const flushOfflineWords=async()=>0`)
simple('InviteNewsTicker');save('studentInvite',"export const pendingInviteCode=()=>'',clearPendingInvite=()=>{},INVITE_EVENT='student-invite-code'");
save('studentReferral',`export const getReferralSummary=async()=>({enabled:true,code:'1234567890123456789',standard_code:'1234567890123456789',registered:3,completed:2,xp:42}),referralSignupEnabled=async()=>true,normalizeReferralCode=x=>x,validReferralCode=()=>true`)
save('productionClient',`const chain=()=>({select:()=>chain(),order:()=>chain(),limit:async()=>({data:[]}),in:async()=>({data:[]}),on(){return this},subscribe(){return this}});export const production={auth:{getSession:async()=>({data:{session:{user:{id:'me'}}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>{}},from:chain,channel:chain,removeChannel:async()=>{}};export const imageUrl=x=>x||'',originalAdmin=async()=>false,rpc=async(name,args)=>name==='student_preview_chat_start_direct_v1'?'thread-'+args.p_other_user:0`)
save('OriginalLearningScreen',`export default ()=>null;export const OriginalVerbs=()=>null`)
save('PlacementScreen',`export default ()=>null`)
save('placementApi',`export const usePlacement=()=>({level:'B1'})`)
save('originalSettingsApi',`export const getStoredTheme=()=> 'light',setStoredTheme=()=>{},readAccountPreferences=async()=>({email:'sample@example.test',privacy:'public',dailyReminder:true,roomInvites:true,privateMessagePreviews:true}),readPhonePush=async()=>false,changePrivacy=async(uid,v)=>v,changeDailyReminder=async(uid,v)=>v,changeRoomInvites=async(uid,v)=>v,changePrivateMessagePreviews=async(uid,v)=>v,changePhonePush=async(uid,v)=>v,sendOwnPasswordReset=async()=>{},readBlockedAccounts=async()=>[],removeOwnBlocks=async()=>{}`)
save('StudentSupport',`import {createElement as h} from 'react';export default ()=>h('p',null,'خيارات الدعم')`)
save('StageNotifications',`import {createElement as h} from 'react';export default({onNavigate})=>h('section',null,h('button',{onClick:()=>onNavigate({kind:'message',reference_type:'chat',reference_id:'notice-thread',actors:[]})},'فتح إشعار رسالة'),h('button',{onClick:()=>onNavigate({kind:'follow',reference_type:'profile',reference_id:'peer-a',key:'n1',actors:[]})},'فتح إشعار حساب'))`)
save('OriginalNoticeTarget',`import {createElement as h,useEffect} from 'react';import {registerMobileBack} from './${filename('mobileBack')}';export default({event,close,message})=>{useEffect(()=>registerMobileBack(()=>{close();return true},40),[close]);return h('section',null,h('p',null,'Notice target '+event.reference_id),h('button',{onClick:()=>message(event.reference_id)},'مراسلة صاحب الإشعار'))}`)
save('OriginalSearch',`import {createElement as h,useEffect,useState} from 'react';export default({resume,onResumeChange,onMessage})=>{const [state,setState]=useState(resume||{mode:'people',query:'',selected:null});useEffect(()=>{onResumeChange(state)},[state]);return h('section',null,h('p',null,state.query+' '+(state.selected?.id||'')),h('button',{onClick:()=>setState({mode:'people',query:'محم',selected:{id:'search-peer'}})},'بحث عن الحساب'),h('button',{onClick:()=>onMessage(state.selected?.id||'search-peer')},'مراسلة من البحث'))}`)
save('OriginalCommunity',`import {createElement as h} from 'react';export default()=>h('p',null,'منشور المجتمع')`)
save('communityApi',`export const isUuid=x=>typeof x==='string'&&x.startsWith('uuid-')`)
save('stageNotices',`export const clearNotices=()=>{}`)
save('originalNativePush',`export const startOriginalPush=async()=>{},stopOriginalPush=async()=>{},disableOriginalPush=async()=>{}`)
save('StageMessages',`import {createElement as h,useEffect,useState} from 'react';import {registerMobileBack} from './${filename('mobileBack')}';export default({startThread,onStartConsumed,onThreadBack,onThreadChange,onOpenPost})=>{const [thread,setThread]=useState(null);useEffect(()=>{if(startThread){setThread(startThread);onStartConsumed()}},[startThread]);useEffect(()=>{onThreadChange(thread)},[thread]);useEffect(()=>registerMobileBack(()=>thread?(onThreadBack(thread)|| (setThread(null),true)):false,100),[thread,onThreadBack]);return thread?h('section',null,h('p',null,thread),h('button',{onClick:()=>onOpenPost('uuid-post',thread)},'فتح المنشور المشترك')):h('p',null,'قائمة المراسلات')}`)
save('ChatBackend',`export const ChatBackendProvider=({children})=>children`)
save('productionChatApi',`export const clearChatCache=()=>{}`)
save('gamePresence',`export const useGamePresence=()=>{},useAcceptedGame=()=>{},setGamePresence=async()=>{}`)
save('previewGamesApi',`export const getMatch=async()=>null,respondMatch=async()=>null,gameError=()=>''`)
save('HomeAds',`export const HomeAds=()=>null`)
save('HomeSuggestions',`import {createElement as h} from 'react';export default({onProfile})=>h('button',{onClick:()=>onProfile('peer-a')},'فتح حساب مقترح')`)
save('OriginalPublicProfile',`import {createElement as h} from 'react';export default ({id,onMessage})=>h('section',null,h('p',null,'Profile '+id),h('button',{onClick:()=>onMessage(id)},'مراسلة الحساب'))`)
save('VerificationCenter',`import {createElement as h} from 'react';export default()=>h('p',null,'مركز التوثيق');export const VerificationProfileLink=({onOpen})=>h('button',{onClick:onOpen},'التوثيق')`)
save('VerifiedBadge',`export default ()=>null;export const VerificationBadgeProvider=({children})=>children`)
save('mobileRuntime',`export const isNative=false,isStudentRelease=false,mobileVersion=async()=>51`)
save('vocabularyCache',`export const baselineVocabulary=async()=>[],getStored=async()=>null,putStored=async()=>{}`)
save('VerificationXpProfile',`import {createElement as h} from 'react';export const useVerificationXpProfile=()=>null,VerificationLevel=()=>null,joinedDate=()=> '1 يناير 2025'`)
save('ProfileBackend',`const rows=()=>({select:rows,order:rows,limit:rows,eq:async()=>({data:[]})});const client={from:rows,channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>{}};export const ProfileBackendProvider=({children})=>children,getPreviewProfile=async()=>({id:'me',full_name:'Admin',username:'admin',requires_setup:false,role:'student',governorate:'بغداد',school_name:'المدرسة',gender:'male',lab_details_completed_at:'2026-01-01T00:00:00Z',lab_profile_edit_at:null}),useProfileBackend=()=>({client,requests:'requests',productionMode:true,rpc:async()=>true,upload:async()=>''})`)
save('previewAdminApi',`export const usePreviewAccess=()=>({role:null,permissions:[]}),usePreviewFlags=()=>({flags:[],now:Date.now(),ready:true}),actualState=()=> 'active',countdown=()=>'',getSettings=async()=>({terms:'Terms',rules:'Rules'}),subscribeAdmin=()=>()=>{}`)
save('HomeNewsTicker',`export default()=>null;export const homeNewsItems=()=>[]`)
save('gameActivity',`export const useRecentGameWins=()=>[]`)
actual('mobileBack');actual('searchText');actual('StudentChrome');actual('OriginalSettings');actual('StageProfile');actual('StudentReferralCard')
const component=actual('OriginalAccountPreview')
let root
try{
 const Preview=(await import(component.href)).default
 const back=await import(new URL(filename('mobileBack'),import.meta.url))
 root=createRoot(document.getElementById('root'))
 const render=async()=>act(async()=>root.render(h(Preview,{onBack(){}})))
 const byText=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===t)
 const byLabel=t=>document.querySelector('button[aria-label="'+t+'"]')
 const click=async b=>{assert.ok(b);await act(async()=>b.click())}
 const pressBack=async()=>{let result;await act(async()=>{result=back.dispatchMobileBack()});assert.equal(result,true)}
 const title=()=>document.querySelector('.nl-top strong')?.textContent
 await render()
 // Home menu, then settings and its previous page, both hardware and header arrows.
 assert.equal(title(),'Student');await click(byLabel('القائمة'))
 assert.equal(document.querySelectorAll('.nl-profile-link').length,1)
 assert.equal(document.querySelector('.nl-rows').textContent.includes('الملف الشخصي'),false)
 assert.equal(document.querySelector('.nl-rows').textContent.includes('الإشعارات'),false)
 assert.ok(byText('الدعم والتواصل'));assert.ok(byText('معلومات التطبيق'))
 await click(byText('الإعدادات'));assert.equal(title(),'الإعدادات')
 assert.equal(document.querySelector('.os-page').textContent.includes('الدعم والتواصل'),false);assert.equal(document.querySelector('.os-page').textContent.includes('معلومات التطبيق'),false)
 await pressBack();assert.equal(title(),'القائمة')
 await click(byText('الدعم والتواصل'));assert.equal(title(),'الدعم والتواصل')
 await click(byLabel('رجوع'));assert.equal(title(),'القائمة')
 await click(byLabel('الملف الشخصي'));assert.equal(title(),'الملف الشخصي')
 await click(byText('التوثيق'));assert.equal(title(),'مركز التوثيق')
 await pressBack();assert.match(document.querySelector('.pf-identity').textContent,/@admin/);assert.match(document.querySelector('.pf-info-list').textContent,/بغداد/);assert.equal(document.querySelector('.student-referral-code input').value,'1234567890123456789');assert.equal(document.querySelectorAll('.student-referral-stats>div').length,3)
 await pressBack();assert.equal(title(),'القائمة');await pressBack();assert.equal(title(),'Student')
 // Open a notification, launch its chat and return directly (not to home/list).
 await click(byLabel('الإشعارات'));await click(byText('فتح إشعار رسالة'))
 assert.match(document.body.textContent,/notice-thread/)
 await click(byText('فتح المنشور المشترك'));assert.equal(title(),'المجتمع')
 await pressBack();assert.match(document.body.textContent,/notice-thread/)
 await pressBack();assert.equal(title(),'الإشعارات')
 // Nested notification target and its chat preserve the original target.
 await click(byText('فتح إشعار حساب'));assert.match(document.body.textContent,/Notice target peer-a/)
 await click(byText('مراسلة صاحب الإشعار'));assert.match(document.body.textContent,/thread-peer-a/)
 await pressBack();assert.match(document.body.textContent,/Notice target peer-a/)
 await pressBack();assert.ok(byText('فتح إشعار حساب'))
 await pressBack();assert.equal(title(),'Student')
 // Direct messaging from public profile returns to exactly that profile.
 await click(byText('فتح حساب مقترح'));assert.match(document.body.textContent,/Profile peer-a/)
 await click(byText('مراسلة الحساب'));assert.match(document.body.textContent,/thread-peer-a/)
 await pressBack();assert.match(document.body.textContent,/Profile peer-a/)
 await pressBack();assert.equal(title(),'Student')
 // Search profile and typed query also survive the direct-chat trip.
 await click(byText('البحث'));await click(byText('بحث عن الحساب'));await click(byText('مراسلة من البحث'));assert.match(document.body.textContent,/thread-search-peer/);await pressBack();assert.match(document.body.textContent,/محم search-peer/);await pressBack();assert.equal(title(),'Student')
 // The same route can retain two distinct targets, with no stale duplicate.
 const stack=back.createRouteHistory();stack.push({route:'profile',peer:'a'},'profile',true);stack.push({route:'profile',peer:'b'},'profile',false);assert.equal(stack.pop().peer,'a');assert.equal(stack.pop(),undefined)
 let handled=[];const stopRoot=back.registerMobileBack(()=>{handled.push('route');return true},10);const stopModal=back.registerMobileBack(()=>{handled.push('modal');return true},200);back.dispatchMobileBack();assert.deepEqual(handled,['modal']);stopModal();stopRoot()
 // Simulate Capacitor's native keyboard and hardware button events without a device.
 const nativeStub=save('native-plugin-fixture',`export const events={};export const actions={hidden:0,minimized:0};export const Capacitor={isNativePlatform:()=>true,isPluginAvailable:()=>false},registerPlugin=()=>({}),App={addListener:async(n,f)=>{events[n]=f},minimizeApp:async()=>{actions.minimized++}},Keyboard={addListener:async(n,f)=>{events[n]=f},hide:async()=>{actions.hidden++}},PushNotifications={}`)
 const nativeSource=compile(readFileSync(new URL('../src/mobileRuntime.ts',import.meta.url),'utf8')).replace(/from ['"]@capacitor\/[\w-]+['"]/g,"from './"+filename('native-plugin-fixture')+"'").replace(/from ['"]\.\/mobileBack['"]/g,"from './"+filename('mobileBack')+"'")
 const simulated=await import(save('mobile-runtime-native',nativeSource).href),fixture=await import(nativeStub.href)
 globalThis.requestAnimationFrame=dom.window.requestAnimationFrame.bind(dom.window)
 await simulated.initializeMobile()
 await click(byLabel('القائمة'));await click(byText('الإعدادات'))
 await act(async()=>{fixture.events.keyboardDidShow({keyboardHeight:240});fixture.events.backButton();await Promise.resolve()})
 assert.equal(title(),'الإعدادات');assert.equal(fixture.actions.hidden,1);assert.equal(fixture.actions.minimized,0)
 await act(async()=>fixture.events.backButton());assert.equal(title(),'القائمة')
 console.log('PASS: actual release shell menu, target history, notification and profile chat return, shared-post return, search location, settings/profile/referral components, and native keyboard/overlay precedence')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}
