import ts from 'typescript'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const source=ts.transpileModule(fs.readFileSync(new URL('../src/myMemoryTranslation.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
const {fastFreeProvider,splitMyMemory,geminiTextFits}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const wait=(ms)=>new Promise(r=>setTimeout(r,ms))
let calls=0,aborted=false
assert.equal(await fastFreeProvider(true,async()=>1,async()=>{calls++;return 2},undefined,50),1);await wait(70);assert.equal(calls,0)
assert.equal(await fastFreeProvider(true,async()=>{throw Error('fail')},async()=>{calls++;return 2},undefined,100),2)
assert.equal(await fastFreeProvider(true,s=>new Promise((_,reject)=>s.addEventListener('abort',()=>{aborted=true;reject(Error('abort'))})),async()=>2,undefined,10),2);assert.equal(aborted,true)
assert.equal(await fastFreeProvider(false,async()=>{throw Error('never')},async()=>3),3)
await assert.rejects(fastFreeProvider(true,async()=>{throw Error('first')},async()=>{throw Error('second')},undefined,10))
const c=new AbortController(),p=fastFreeProvider(true,s=>new Promise((_,r)=>s.addEventListener('abort',()=>r(Error('abort')))),async()=>{throw Error('must not call')},c.signal,50);c.abort();await assert.rejects(p,{name:'AbortError'})
assert.equal(splitMyMemory('مرحبا').length,1);assert.equal(geminiTextFits('hello'),true)
console.log('PASS: primary preference, immediate error fallback, delayed hedge, loser cancellation, disabled bypass, both failures, parent abort, byte limit')
