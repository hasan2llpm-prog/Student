// Regression for the production OAuth callback failures: no live account or secrets.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
import path from 'node:path'
import ts from 'typescript'
const dir=mkdtempSync(fileURLToPath(new URL('./.google-callback-',import.meta.url)))
const save=(name,value)=>writeFileSync(path.join(dir,name),value)
const href=name=>pathToFileURL(path.join(dir,name)).href
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
globalThis.localStorage=storage();globalThis.sessionStorage=storage()
try{
 save('stub.mjs',`export const calls=[];let pending=false;export const setPending=v=>pending=v;export const isStudentRelease=true,googleSignupAvailable=async()=>true,GOOGLE_REDIRECT='student://reset-password?flow=google',PROD_URL='https://student.invalid';export const normalizeReferralCode=s=>s,validReferralCode=s=>/^\\d+$/.test(s);export const rpc=async()=>true;export const forgetGoogleSession=()=>calls.push('forget');export const production={auth:{getSession:async()=>({data:{session:null}}),setSession:async()=>{calls.push('transfer');return {data:{session:{}}}}}};export const getGoogleOAuth=()=>({auth:{exchangeCodeForSession:async()=>{calls.push('exchange');return {data:{session:{access_token:'stub',refresh_token:'stub'},user:{email:'test@example.invalid'}}}},signOut:async()=>{}},rpc:async()=>({data:pending})})`)
 const src=ts.transpileModule(readFileSync(new URL('../src/studentGoogleAuth.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace(/from ['"]\.\/(?:productionClient|studentReferral|mobileRuntime)['"]/g,'from "./stub.mjs"')
 save('auth.mjs',src)
 const auth=await import(href('auth.mjs')),stub=await import(href('stub.mjs'))
 const intent=(code='')=>localStorage.setItem('student-google-registration-intent-v1',JSON.stringify({at:Date.now(),email:'',code}))
 const base='student://reset-password?flow=google'
 const desc=encodeURIComponent('Database error saving new user')
 intent();await assert.rejects(auth.finishGoogle(base+'&error=server_error&error_description='+desc),e=>auth.googleAuthOffersSignup(e)&&/رمز الإحالة/.test(auth.googleAuthMessage(e)))
 assert.equal(localStorage.getItem('student-google-registration-intent-v1'),null)
 assert.equal(stub.calls.includes('exchange'),false)
 intent('1234567');await assert.rejects(auth.finishGoogle(base+'#error=server_error&error_description='+desc),e=>auth.googleAuthOffersSignup(e)&&/بريد Google نفسه/.test(auth.googleAuthMessage(e)))
 intent();await assert.rejects(auth.finishGoogle(base+'&error=access_denied'),e=>!auth.googleAuthOffersSignup(e)&&/إلغاء/.test(auth.googleAuthMessage(e)))
 intent();await assert.rejects(auth.finishGoogle(base+'#access_token=untrusted'),e=>auth.googleAuthOffersSignup(e))
 assert.equal(stub.calls.includes('exchange'),false)
 auth.openGoogleSignupOnReturn();assert.equal(auth.shouldOpenGoogleSignup(),true);assert.equal(auth.shouldOpenGoogleSignup(),true);auth.clearGoogleSignupRoute();assert.equal(auth.shouldOpenGoogleSignup(),false)
 intent();await auth.finishGoogle(base+'&code=one_time');assert.equal(stub.calls.filter(x=>x==='exchange').length,1);assert.equal(stub.calls.filter(x=>x==='transfer').length,1);stub.setPending(true);intent();await auth.finishGoogle(base+'&code=deferred');assert.equal(stub.calls.filter(x=>x==='transfer').length,2)
 console.log('PASS: referral callback guidance (query and fragment), cancellation, untrusted tokens rejected, direct signup route, existing Google login unchanged.')
}finally{rmSync(dir,{recursive:true,force:true})}
