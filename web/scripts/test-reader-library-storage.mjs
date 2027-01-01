// Execute actual library module with deterministic IndexedDB request/transaction
// fixture. Native browser Blob persistence still needs a device test.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import ts from 'typescript'
const records=new Map()
const key=v=>JSON.stringify(v)
class Tx {
 constructor(mode){this.mode=mode;this.copy=mode==='readwrite'?new Map(records):records;this.pending=0;this.aborted=false;this.error=null}
 request(fn){const r={};this.pending++;setTimeout(()=>{
  if(this.aborted)return
  try{r.result=fn();r.onsuccess?.()}catch(e){r.error=e;this.error=e;r.onerror?.();this.abort()}
  this.pending--;setTimeout(()=>{if(!this.pending&&!this.aborted&&!this.completed){this.completed=true;if(this.mode==='readwrite'){records.clear();for(const [k,v] of this.copy)records.set(k,v)}this.oncomplete?.()}},0)
 },0);return r}
 objectStore(){return {
  get:k=>this.request(()=>this.copy.get(key(k))),
  index:name=>{assert.equal(name,'owner');return {getAll:owner=>this.request(()=>[...this.copy.values()].filter(x=>x.owner===owner))}},
  add:x=>this.request(()=>{const k=key([x.owner,x.id]);if(this.copy.has(k))throw Error('duplicate');this.copy.set(k,x);return [x.owner,x.id]}),
  delete:k=>this.request(()=>this.copy.delete(key(k)))
 }}
 abort(){if(this.completed||this.aborted)throw Error('inactive');this.aborted=true;setTimeout(()=>this.onabort?.(),0)}
}
const fakeDb={objectStoreNames:{contains:()=>true},transaction:(name,mode)=>{assert.equal(name,'files');return new Tx(mode)},close(){}}
globalThis.indexedDB={open(name,version){assert.equal(name,'student-reader-files-v1');assert.equal(version,1);const r={result:fakeDb};setTimeout(()=>r.onsuccess?.(),0);return r}}
const nativeFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('No network access is permitted')}
const f=new URL('.reader-storage-'+process.pid+'.mjs',import.meta.url)
writeFileSync(f,ts.transpileModule(readFileSync(new URL('../src/readerSavedFiles.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText)
try{
 const m=await import(f.href),a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002'
 const original=new File(['private local content'],'my-notes.txt',{type:'text/plain',lastModified:1234}),first=await m.saveReaderFile(a,original)
 assert.equal(first.existing,false);assert.deepEqual(await m.listReaderFiles(b),[])
 const reopened=await m.openReaderFile(a,first.item.id);assert.equal(reopened.name,'my-notes.txt');assert.equal(reopened.type,'text/plain');assert.equal(reopened.lastModified,1234);assert.equal(await reopened.text(),'private local content')
 const same=await m.saveReaderFile(a,new File(['private local content'],'renamed.txt'));assert.equal(same.existing,true);assert.equal((await m.listReaderFiles(a)).length,1)
 const separate=await m.saveReaderFile(b,original);assert.equal(separate.existing,false)
 await m.deleteReaderFile(b,first.item.id);assert.equal((await m.listReaderFiles(a)).length,1)
 await assert.rejects(m.openReaderFile(b,first.item.id),/file_missing/)
 await assert.rejects(m.saveReaderFile('offline-guest',original),/account_required/)
 await assert.rejects(m.saveReaderFile(a,new File(['x'],'bad.exe')),/invalid_file/)
 await assert.rejects(m.saveReaderFile(a,new File([],'empty.txt')),/file_size/)
 await m.deleteReaderFile(a,first.item.id);assert.equal(await original.text(),'private local content')
 const listed=[]
 for(let i=0;i<m.readerFileLimit;i++){const r=await m.saveReaderFile(a,new File(['word'+i],`w${i}.txt`));listed.push(r.item.id)}
 await assert.rejects(m.saveReaderFile(a,new File(['overflow'],'overflow.txt')),/count_limit/)
 assert.equal((await m.listReaderFiles(a)).length,m.readerFileLimit)
 for(const id of listed)await m.deleteReaderFile(a,id)
 const bigIds=[];const chunk=new Uint8Array(m.readerFileSizeLimit)
 for(let i=0;i<4;i++){chunk[0]=i;const r=await m.saveReaderFile(a,new File([chunk],`big${i}.pdf`));bigIds.push(r.item.id)}
 await assert.rejects(m.saveReaderFile(a,new File(['one more'],'overflow.txt')),/total_limit/)
 await assert.rejects(m.saveReaderFile(b,new File([chunk,new Uint8Array(1)],'too-big.pdf')),/file_size/)
 assert.equal((await m.listReaderFiles(a)).length,4)
 for(const id of bigIds)await m.deleteReaderFile(a,id)
 assert.equal((await m.listReaderFiles(a)).length,0)
 console.log('PASS actual local library module against IndexedDB transaction fixture: content dedupe, metadata/blob roundtrip, account isolation/delete, no network, type/size/count/total limits')
}finally{unlinkSync(f);globalThis.fetch=nativeFetch;delete globalThis.indexedDB}
