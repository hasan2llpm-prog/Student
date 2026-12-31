import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const require=createRequire(path.resolve('package.json'))
const ts=require('typescript')
const source=fs.readFileSync('src/originalNativePush.ts','utf8')
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
function fixture({permission='granted',channels=[],native=true,fail=false,opted=null}={}){
 const events=[],listeners={},store=new Map(); if(opted)store.set('student-original-fcm-opt-v1:me',opted)
 globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
 globalThis.window={setTimeout,dispatchEvent:()=>{}}
 const push={
  checkPermissions:async()=>({receive:permission}),
  requestPermissions:async()=>({receive:permission}),
  listChannels:async()=>{if(fail)throw Error('unavailable');return {channels}},
  createChannel:async c=>{events.push(['create',c]);channels.push(c)},
  addListener:async(k,fn)=>{listeners[k]=fn;return {remove:async()=>{}}},
  register:async()=>{events.push(['register']);await listeners.registration({value:'test-token'})}
 }
 const mod={exports:{}}
 const imp=id=>id==='@capacitor/push-notifications'?{PushNotifications:push}:id==='./productionClient'?{production:{auth:{getSession:async()=>({data:{session:{user:{id:'me'}}}})}},rpc:async()=>{}}:id==='./mobileRuntime'?{isNative:native}:require(id)
 new Function('require','exports','module',js)(imp,mod.exports,mod)
 return {api:mod.exports,events,channels}
}
let f=fixture()
await f.api.startOriginalPush('me',()=>{},()=>{})
assert.equal(f.events[0][0],'create')
assert.equal(f.events[0][1].id,'student_main')
assert.equal(f.events[0][1].importance,4)
assert.equal(f.events[0][1].visibility,0)
assert.equal(f.events[0][1].vibration,true)
assert.equal(f.events[1][0],'register')
assert.equal(await f.api.prepareOriginalHeadsUp(),'ready')
assert.equal(f.events.length,2,'no second create')
f=fixture({channels:[{id:'student_main',importance:2}]})
await f.api.startOriginalPush('me',()=>{},()=>{})
assert.deepEqual(f.events,[['register']])
assert.equal(await f.api.prepareOriginalHeadsUp(),'system-settings')
f=fixture({permission:'denied'})
assert.equal(await f.api.prepareOriginalHeadsUp(),'system-settings')
assert.deepEqual(f.events,[])
f=fixture({opted:'off'})
await f.api.startOriginalPush('me',()=>{},()=>{})
assert.deepEqual(f.events,[])
f=fixture({fail:true})
await f.api.startOriginalPush('me',()=>{},()=>{})
assert.deepEqual(f.events,[['register']],'legacy device still registers')
f=fixture({native:false})
await f.api.startOriginalPush('me',()=>{},()=>{})
assert.deepEqual(f.events,[])
console.log('PASS: automatically creates existing FCM routing channel before registration; preserves lowered importance, opt-out, denied permission, legacy fallback, and web isolation.')
