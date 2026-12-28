import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {stripTypeScriptTypes} from 'node:module'
let handler, authCalls=0, providerCalls=0, reservations=[], valid=true, allowed=true, reason='quota', time=Date.now()
let providerResponse=new Response(JSON.stringify({responseStatus:200,responseData:{translatedText:'test &amp; &#x41;'}}),{status:200})
class Clock extends Date {static now(){return time}}
const mockClient=()=>({auth:{getUser:async(token)=>{authCalls++;return valid&&token==='fixture-token'?{data:{user:{id:'fictional-user'}},error:null}:{data:{user:null},error:{}}}},rpc:async(name,args)=>{assert.equal(name,'student_translation_reserve_v1');assert.equal(args.p_user,'fictional-user');reservations.push(args.p_chars);return allowed?{data:{allowed:true,de:'test-config-only'}}:{data:{allowed:false,reason}}}})
const mockFetch=async(url,opts)=>{providerCalls++;const u=new URL(url);assert.equal(u.origin,'https://api.mymemory.translated.net');assert.equal(u.pathname,'/get');assert.equal(u.searchParams.get('de'),'test-config-only');assert.ok(['ar|en','en|ar'].includes(u.searchParams.get('langpair')));assert.ok(new TextEncoder().encode(u.searchParams.get('q')).length<=500);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');return providerResponse.clone()}
const src=fs.readFileSync(new URL('./index.ts',import.meta.url),'utf8').replace(/^import .*?;\n/,'')
vm.runInNewContext(stripTypeScriptTypes(src),{Deno:{serve:f=>handler=f,env:{get:()=> 'TEST_ONLY'}},createClient:mockClient,fetch:mockFetch,Date:Clock,Response,Request,AbortSignal,TextEncoder,TextDecoder,URLSearchParams})
const req=async(text='test',source='en',target='ar',auth='Bearer fixture-token')=>{const r=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify({text,source,target})}));return {status:r.status,data:await r.json()}}
let r=await req('test','en','ar','');assert.equal(r.status,401);assert.equal(authCalls,0);assert.equal(providerCalls,0)
valid=false;r=await req();assert.equal(r.status,401);assert.equal(providerCalls,0);valid=true
r=await req('test','fr','en');assert.equal(r.status,400);assert.equal(r.data.error,'TRANSLATION_INVALID_LANGUAGE')
r=await req('aaa\nbbb');assert.equal(r.status,413);assert.equal(providerCalls,0)
r=await req('ع'.repeat(251),'ar','en');assert.equal(r.status,413);assert.equal(reservations.length,0)
r=await req('ع'.repeat(250),'ar','en');assert.equal(r.status,200);assert.equal(r.data.engine,'MyMemory');assert.equal(r.data.answer,'test & A');assert.equal(reservations[0],250)
r=await req('😀'.repeat(125),'en','ar');assert.equal(r.status,200);assert.equal(reservations[1],125)
r=await req('😀'.repeat(126),'en','ar');assert.equal(r.status,413);assert.equal(providerCalls,2)
allowed=false;r=await req();assert.equal(r.status,429);assert.equal(r.data.error,'TRANSLATION_QUOTA');assert.equal(providerCalls,2)
reason='unauthorized';r=await req();assert.equal(r.status,401);allowed=true
providerResponse=new Response(JSON.stringify({responseStatus:200,quotaFinished:true,responseData:{translatedText:'warning not a translation'}}),{status:200})
r=await req();assert.equal(r.status,429);assert.equal(r.data.error,'TRANSLATION_QUOTA');assert.equal(providerCalls,3)
r=await req();assert.equal(r.status,429);assert.equal(providerCalls,3)
time+=61000
providerResponse=new Response('busy',{status:429})
r=await req();assert.equal(r.status,429);assert.equal(r.data.error,'TRANSLATION_RATE_LIMIT');assert.equal(providerCalls,4)
time+=31000
providerResponse=new Response(JSON.stringify({responseStatus:200,responseData:{translatedText:'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY'}}),{status:200})
r=await req();assert.equal(r.status,429);assert.equal(r.data.error,'TRANSLATION_QUOTA');assert.equal(providerCalls,5)
time+=61000
providerResponse=new Response(JSON.stringify({responseStatus:200,responseData:{translatedText:'MYMEMORY WARNING: unknown problem'}}),{status:200})
r=await req();assert.equal(r.status,503);assert.ok(!JSON.stringify(r).includes('unknown problem'))
providerResponse=new Response(JSON.stringify({responseStatus:'200',warning:'unreliable response',responseData:{translatedText:'not safe to accept'}}),{status:200})
r=await req();assert.equal(r.status,503)
providerResponse=new Response(JSON.stringify({responseStatus:200,responseData:{translatedText:'&lt;tag&gt; &quot;ok&quot; &#x1f600;'}}),{status:200})
r=await req();assert.equal(r.status,200);assert.equal(r.data.answer,'<tag> "ok" 😀');assert.ok(!JSON.stringify(r).includes('test-config-only'))
console.log('PASS: auth, pair validation, paragraph/500 UTF-8 byte limits, Unicode-character quota, private config, provider quota/warnings/rate/cooldown, safe plain entity decoding, no real provider requests')
