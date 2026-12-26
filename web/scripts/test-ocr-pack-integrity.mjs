import ts from 'typescript'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {webcrypto} from 'node:crypto'
const src=fs.readFileSync(new URL('../src/readerOcrPack.ts',import.meta.url),'utf8').replace("import {getStored,putStored} from './vocabularyCache'","const getStored=async()=>null,putStored=async()=>{}")
const code=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
if(!globalThis.crypto)globalThis.crypto=webcrypto
const {verifyOcrPack,OCR_PACK}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
for(const [part,file] of [['core','tesseract.js-core/tesseract-core-lstm.wasm.js'],['eng','@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'],['ara','@tesseract.js-data/ara/4.0.0_best_int/ara.traineddata.gz']]){
 const data=fs.readFileSync(new URL('../node_modules/'+file,import.meta.url)),bytes=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength)
 assert.equal(bytes.byteLength,OCR_PACK[part].bytes);assert(await verifyOcrPack(part,bytes));const tampered=bytes.slice(0);new Uint8Array(tampered)[0]^=1;assert.equal(await verifyOcrPack(part,tampered),false)
}
console.log('PASS: pinned OCR bytes and hashes; corruption rejected')
