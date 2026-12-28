// Unit test the actual auth component's event handlers without any live Auth request.
// React hooks and JSX are represented by a small test harness; Android UI testing remains separate.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import path from 'node:path'
import ts from 'typescript'
const tmp=mkdtempSync(fileURLToPath(new URL('./.auth-flow-test-',import.meta.url)))
const write=(name,content)=>writeFileSync(path.join(tmp,name),content)
const js=(name)=>pathToFileURL(path.join(tmp,name)).href
try{
 write('hooks.mjs', `let slots=[],cursor=0;export function reset(){slots=[];cursor=0}export function begin(){cursor=0}export function useState(init){const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]}export function useRef(init){const i=cursor++;if(!(i in slots))slots[i]={current:init};return slots[i]}export function useEffect(){}`)
 write('jsx.mjs',`export const Fragment=Symbol();export function jsx(type,props){return {type,props:props??{}}}export const jsxs=jsx`)
 write('api.mjs',`export const calls=[];export const RECOVERY_REDIRECT='student://reset-password';export const cleanEmail=s=>s.trim();export const validEmail=s=>/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(s);export const authMessage=e=>String(e?.message||'error');export const production={auth:{signInWithPassword:async p=>{calls.push(['login-email',p]);return {error:null}},signUp:async p=>{calls.push(['signup',p]);return {error:null,data:{session:null}}},resend:async p=>{calls.push(['resend',p]);return {error:null}}}};export const recovery={auth:{resetPasswordForEmail:async(...a)=>{calls.push(['reset-email',...a]);return {error:null}}}};export const signInWithUsername=async(...a)=>{calls.push(['login-username',...a]);return {error:null}};export const recoverWithAdminCode=async(...a)=>{calls.push(['reset-code',...a])}`)
 write('referral.mjs',`export const normalizeReferralCode=s=>s.trim();export const validReferralCode=s=>/^\\d{7,}$/.test(s);export const referralSignupEnabled=async()=>true;export const validateReferralCode=async s=>s==='1234567'`)
 write('stub.mjs',`export const StableInput='input';export const isStudentRelease=true;export const beginGoogle=async()=>{},googleAuthMessage=e=>String(e),shouldOpenGoogleSignup=()=>false,clearGoogleSignupRoute=()=>{};export function registerMobileBack(){return()=>{}}`)
 const input=readFileSync(new URL('../src/OriginalAuthScreen.tsx',import.meta.url),'utf8')
 let code=ts.transpileModule(input,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
 code=code.replaceAll('react/jsx-runtime', './jsx.mjs').replace(/from ["']react["']/g,'from "./hooks.mjs"').replaceAll('./productionClient','./api.mjs').replaceAll('./studentReferral','./referral.mjs').replaceAll('./StableField','./stub.mjs').replaceAll('./mobileRuntime','./stub.mjs').replaceAll('./mobileBack','./stub.mjs').replaceAll('./studentGoogleAuth','./stub.mjs').replace(/import ["']\.\/student-auth-flow\.css["'];?/g,'')
 write('screen.mjs',code)
 const {default:Screen}=await import(js('screen.mjs')),hooks=await import(js('hooks.mjs')),{calls}=await import(js('api.mjs'))
 globalThis.FormData=class{constructor(data){this.data=data}get(k){return this.data[k]??null}}
 function render(){hooks.begin();return Screen({onBack(){}})}
 function all(node,fn,out=[]){if(!node)return out;if(Array.isArray(node)){node.forEach(x=>all(x,fn,out));return out}if(typeof node==='object'&&node.props){if(fn(node))out.push(node);all(node.props.children,fn,out)}return out}
 function str(node){if(node==null||typeof node==='boolean')return '';if(Array.isArray(node))return node.map(str).join('');if(typeof node==='object')return str(node.props?.children)+(typeof node.props?.message==='string'?node.props.message:'');return String(node)}
 function click(label){const n=all(render(),n=>n.type==='button'&&str(n).includes(label))[0];assert.ok(n,'button '+label);n.props.onClick()}
 async function submit(values){const form=all(render(),n=>n.type==='form')[0];assert.ok(form);await form.props.onSubmit({preventDefault(){},currentTarget:values})}
 hooks.reset()
 assert.ok(str(render()).includes('حساب Student الأصلي'))
 assert.equal(all(render(),n=>n.props.role==='tab').length,2)
 await submit({login:'@olduser',password:'secret-old'})
 assert.deepEqual(calls.pop(),['login-username','olduser','secret-old'])
 await submit({login:'old@example.invalid',password:'secret-old'})
 assert.equal(calls.pop()[0],'login-email')
 click('رمز استعادة من الإدارة')
 await submit({username:'olduser',code:'0123456789abcdef0123456789abcdef',password:'newSecret',confirm:'newSecret'})
 assert.equal(calls.pop()[0],'reset-code')
 assert.ok(str(render()).includes('تم تغيير كلمة المرور'));click('تسجيل الدخول');click('رمز استعادة من الإدارة');await submit({username:'incomplete@example.invalid',code:'0123456789abcdef0123456789abcdef',password:'newSecret',confirm:'newSecret'});assert.deepEqual(calls.pop(),['reset-code','incomplete@example.invalid','0123456789abcdef0123456789abcdef','newSecret'])
 assert.ok(str(render()).includes('تم تغيير كلمة المرور'))
 click('تسجيل الدخول')
 click('رابط استعادة بالبريد')
 await submit({email:'old@example.invalid'})
 assert.deepEqual(calls.pop(),['reset-email','old@example.invalid',{redirectTo:'student://reset-password'}])
 click('تسجيل الدخول')
 click('إنشاء حساب')
 await submit({email:'new@example.invalid',password:'newSecret',confirm:'different',referral_code:'1234567',understood:'on'})
 assert.equal(calls.length,0);assert.ok(str(render()).includes('تتطابق'))
 await submit({email:'new@example.invalid',password:'newSecret',confirm:'newSecret',understood:'on'})
 assert.equal(calls.length,0);assert.ok(str(render()).includes('رمز الإحالة إلزامي'))
 await submit({email:'new@example.invalid',password:'newSecret',confirm:'newSecret',referral_code:'1234567',understood:'on'})
 const signup=calls.pop();assert.equal(signup[0],'signup');assert.deepEqual(signup[1].options.data,{student_referral_policy:'v1',student_referral_code:'1234567'})
 assert.ok(str(render()).includes('الخطوة التالية: تأكيد بريدك'))
 assert.ok(all(render(),n=>n.type==='button'&&str(n).includes('إعادة إرسال الرابط بعد'))[0].props.disabled)
 click('العودة إلى تسجيل الدخول')
 const form=all(render(),n=>n.type==='form')[0];assert.equal(all(form,n=>n.props.name==='login')[0].props.value,'new@example.invalid')
 console.log('PASS: two panels, old username/email, both recovery methods, referral and password checks, confirmation screen, cooldown and return to login.')
}finally{rmSync(tmp,{recursive:true,force:true})}
