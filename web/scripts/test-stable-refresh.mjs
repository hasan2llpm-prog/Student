import ts from 'typescript'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const input=fs.readFileSync(new URL('../src/stableRefresh.ts',import.meta.url),'utf8')
const pure=input.replace(/import \{useEffect,useState\} from 'react'\n/,'').replace(/export function useStableOnline\(\)\{[\s\S]*?\n\}/,'')
const source=ts.transpileModule(pure,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
const {makeStableConnection,unchanged,confirmMissing,mergeConfirmed}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const wait=ms=>new Promise(r=>setTimeout(r,ms));const events=[];const connection=makeStableConnection(true,v=>events.push(v),30)
connection.observe(false);await wait(8);connection.observe(true);await wait(45);assert.deepEqual(events,[])
connection.observe(false);await wait(45);assert.deepEqual(events,[false]);connection.observe(true);assert.deepEqual(events,[false,true]);connection.observe(false);connection.dispose();await wait(45);assert.deepEqual(events,[false,true])
const old=[{id:'a',x:1}];assert.equal(unchanged(old,[{id:'a',x:1}]),old);assert.notEqual(unchanged(old,[{id:'a',x:2}]),old)
let reads=0;assert.deepEqual(await confirmMissing([],old,async()=>{reads++;return old},()=>true,r=>r.id,1),old);assert.equal(reads,1)
assert.deepEqual(await confirmMissing([],old,async()=>{reads++;return []},()=>true,r=>r.id,1),[])
assert.deepEqual(await confirmMissing(old,old,async()=>{throw Error('unexpected')},()=>true,r=>r.id,1),old)
console.log('PASS: transient connection flaps, real disconnect and reconnect, dispose, reference stability, missing-data confirmation, real deletion')

const prior={a:{badge:true},b:{font:'bold'}};assert.deepEqual(mergeConfirmed(prior,['a','b','c'],[{ids:['a'],value:null},{ids:['b','c'],value:{c:{badge:true}}}]),{a:{badge:true},c:{badge:true}})
assert.deepEqual(mergeConfirmed(prior,['a'],[{ids:['a'],value:{}}]),{});assert.deepEqual(mergeConfirmed(prior,[],[]),{});console.log('PASS: cosmetic data preserved only on transient errors; successful removal, permission denial and no IDs clear it')
