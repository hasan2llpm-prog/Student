import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {JSDOM}=await import(pathToFileURL(process.env.STUDENT_JSDOM).href)
const html=readFileSync(new URL('../invite-site/verify.html',import.meta.url),'utf8')
const js=readFileSync(new URL('../invite-site/verify.js',import.meta.url),'utf8').replace(/^import[^\n]+\n/,"const downloadCertificate=async c=>{window.downloaded=c};\n")
const token=crypto.randomUUID()
const dom=new JSDOM(html,{url:'https://hasan2llpm-prog.github.io/Student/verify.html#'+token,runScripts:'outside-only'})
const w=dom.window;let calls=0,body=null,response={token,name:'<img src=x onerror=alert(1)>',level:'B2',score:83,skills:{grammar:5,vocabulary:5,reading:5,listening:5,writing:5,image:2},date:'2026-12-28T00:00:00Z'}
w.fetch=async(url,init)=>{calls++;assert.match(url,/student_verify_placement_certificate_public_v1$/);body=JSON.parse(init.body);return {ok:true,json:async()=>response}}
w.AbortSignal=AbortSignal;w.eval(js)
await new Promise(r=>setTimeout(r,15))
assert.equal(calls,1);assert.deepEqual(body,{p_token:token});assert.equal(w.document.querySelector('#result').hidden,false);assert.match(w.document.querySelector('#result').textContent,/83\/100/);assert.match(w.document.querySelector('#result').textContent,/<img src=x onerror=alert\(1\)>/);assert(!w.document.querySelector('#result img'));assert.equal(w.document.querySelector('#download').hidden,false);w.document.querySelector('#download').click();await new Promise(r=>setTimeout(r,15));assert.equal(w.downloaded.token,token)
dom.window.close()
const revoked=new JSDOM(html,{url:'https://hasan2llpm-prog.github.io/Student/verify.html#'+token,runScripts:'outside-only'})
revoked.window.fetch=async()=>({ok:true,json:async()=>null});revoked.window.AbortSignal=AbortSignal;revoked.window.eval(js)
await new Promise(r=>setTimeout(r,15));assert.equal(revoked.window.document.querySelector('#result').hidden,true);assert.match(revoked.window.document.querySelector('#status').textContent,/غير متاحة/)
console.log('PASS actual verification page renders server-only result safely, escapes profile markup and handles revoked token.')
revoked.window.close()
