// Real ProfileForm regression: referral is only shown to pending new students.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<div id="root"></div>',{url:'https://localhost',pretendToBeVisual:true})
for(const k of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLFormElement','InputEvent','Event','MouseEvent','FormData','localStorage'])Object.defineProperty(globalThis,k,{value:k==='window'?dom.window:dom.window[k],configurable:true})
globalThis.confirm=()=>true;globalThis.IS_REACT_ACT_ENVIRONMENT=true
dom.window.HTMLElement.prototype.scrollIntoView=function(){}
const {act,createElement:h}=await import('react'),{createRoot}=await import('react-dom/client')
const files=[],name=x=>'.profile-referral-'+process.pid+'-'+x+'.mjs'
function save(n,code){const u=new URL(n,import.meta.url);writeFileSync(u,code);files.push(u);return u}
const compile=code=>ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
const service=save(name('service'),`
 export const calls=[];export function useProfileBackend(){return {productionMode:true,upload:async()=>'',rpc:async(n,p)=>{calls.push([n,p]);return true}}}
 export const useProfileSocial=()=>({}),ProfileStats=()=>null,ProfileEducation=()=>null,ProfileShare=()=>null,ProfilePosts=()=>null,CosmeticName=()=>null,AccountName=()=>null,useCosmeticNames=()=>({}),CosmeticFrame=()=>null,ProfileAccent=()=>null,useVerificationXpProfile=()=>null,VerificationLevel=()=>null,joinedDate=()=>null;
 export const matchesSearch=()=>true,registerMobileBack=()=>()=>{},normalizeReferralCode=s=>s.trim(),validReferralCode=s=>/^[1-9][0-9]*$/.test(s);
`)
save(name('field'),compile(readFileSync(new URL('../src/StableField.tsx',import.meta.url),'utf8')))
let src=compile(readFileSync(new URL('../src/StageProfile.tsx',import.meta.url),'utf8')).replace(/import ['"]\.\/stage-profile\.css['"];?/g,'').replace(/from ['"]\.\/StableField['"]/g,"from './"+name('field')+"'").replace(/from ['"]\.\/(?:ProfileSocial|StudentCosmetics|ProfileBackend|searchText|mobileBack|VerificationXpProfile|studentReferral)['"]/g,"from './"+name('service')+"'")
const invite=save(name('invite'),compile(readFileSync(new URL('../src/studentInvite.ts',import.meta.url),'utf8')).replace(/from ['"]\.\/studentReferral['"]/g,"from './"+name('service')+"'"));src=src.replace(/from ['"]\.\/studentInvite['"]/g,"from './"+name('invite')+"'");
const component=save(name('component'),src)
let root
try{
 const {ProfileForm}=await import(component.href),stub=await import(service.href),inv=await import(invite.href)
 const profile={id:'new',full_name:'طالب جديد',username:'newstudent',governorate:'بغداد',gender:'male',school_name:'school',role:'student',requested_role:'student',avatar_url:'https://example.invalid/avatar.jpg',referral_required:true,requires_setup:true,owner_exempt:false}
 let done=0;const render=async p=>{root=createRoot(document.getElementById('root'));await act(async()=>root.render(h(ProfileForm,{me:p.id,profile:p,onDone(){done++},onLogout(){}})))}
 const find=s=>document.querySelector(s),submit=async()=>await act(async()=>find('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 await render(profile);assert.ok(find('[name=referral]'));await submit();assert.match(document.body.textContent,/أدخل رمز إحالة/);assert.equal(stub.calls.filter(x=>x[0].includes('save_profile')).length,0)
 const field=find('[name=referral]');await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'1');field.dispatchEvent(new InputEvent('input',{bubbles:true,data:'1'}))});await submit();assert.equal(done,1);assert.equal(stub.calls.at(-1)[0],'lab_save_profile_with_referral_v2');assert.equal(stub.calls.at(-1)[1].p_referral,'1')
 await act(async()=>root.unmount());assert.equal(inv.pendingInviteCode(),'');assert.equal(inv.receiveInviteLink('student://reset-password?flow=referral&code=1234567'),true);await render({...profile,id:'invite'});assert.equal(find('[name=referral]').value,'1234567');await submit();assert.equal(stub.calls.at(-1)[1].p_referral,'1234567');assert.equal(inv.pendingInviteCode(),'');await act(async()=>root.unmount());inv.receiveInviteLink('student://reset-password?flow=referral&code=4444');await render({...profile,id:'existing',referral_required:false,requires_setup:false});assert.equal(find('[name=referral]'),null);await submit();assert.equal(stub.calls.at(-1)[0],'lab_save_profile_v2')
 console.log('PASS: pending profile requires referral, valid save uses atomic RPC, existing profile unchanged.')
}finally{if(root)await act(async()=>root.unmount());for(const f of files)unlinkSync(fileURLToPath(f));dom.window.close()}
