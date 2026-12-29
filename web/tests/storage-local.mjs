import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import ts from 'typescript'
const source=path.resolve('src'),temp=path.resolve('tests/generated-storage');fs.rmSync(temp,{recursive:true,force:true});fs.mkdirSync(temp,{recursive:true});fs.symlinkSync(path.join(source,'vendor'),path.join(temp,'vendor'),'dir')
for(const f of ['pdfStudioModel','pdfStudioStorage']){
 let s=fs.readFileSync(path.join(source,f+'.ts'),'utf8')
 s=s.replace(/from '\.\/(pdfStudio\w+)'/g,"from './$1.mjs'")
 const code=ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;fs.writeFileSync(path.join(temp,f+'.mjs'),code)
}

const {indexedDB}=await import(process.env.FAKE_INDEXEDDB_MODULE||'fake-indexeddb');globalThis.indexedDB=indexedDB
const {makeStudioDoc}=await import('./generated-storage/pdfStudioModel.mjs')
const {saveStudioDocument,listStudioDocuments,openStudioDocument,deleteStudioDocument}=await import('./generated-storage/pdfStudioStorage.mjs')
const blob = new File([new Uint8Array([37,80,68,70])],'sample.pdf',{type:'application/pdf'})
const doc=makeStudioDoc();doc.title='اختبار'
const a=await saveStudioDocument('A',blob,doc,1)
assert.equal((await listStudioDocuments('A')).length,1)
assert.equal((await listStudioDocuments('B')).length,0)
assert.equal((await listStudioDocuments()).length,0)
const reopened=await openStudioDocument('A',a.id)
assert.equal(reopened.doc.title,'اختبار');assert.deepEqual(new Uint8Array(await reopened.blob.arrayBuffer()),new Uint8Array([37,80,68,70]))
await assert.rejects(openStudioDocument('B',a.id))
await assert.rejects(deleteStudioDocument('B',a.id))
await deleteStudioDocument('A',a.id);assert.equal((await listStudioDocuments('A')).length,0)
console.log('PASS real IndexedDB API emulation: PDF Blob save, uid isolation, reopen, denied cross-account access and delete')
