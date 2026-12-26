// Ship a single non-SIMD LSTM runtime for broad Android WebView compatibility.
// Pinned package versions and lockfile integrity cover these assets.
import {cp,mkdir,stat,writeFile} from 'node:fs/promises'
const root='public/ocr-assets/v6'
await mkdir(root+'/lang',{recursive:true})
for(const [src,dst] of [
 ['node_modules/tesseract.js/dist/worker.min.js','worker.min.js'],
 ['node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt','worker.min.js.LICENSE.txt'],
 ['node_modules/tesseract.js/LICENSE.md','Tesseract-LICENSE.md'],
 ['node_modules/tesseract.js-core/LICENSE','Tesseract-core-LICENSE.txt'],
 ['node_modules/tesseract.js-core/LICENSE','Models-Apache-2.0-LICENSE.txt'],
 ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js','tesseract-core-lstm.wasm.js'],
 ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','lang/eng.traineddata.gz'],
 ['node_modules/@tesseract.js-data/ara/4.0.0_best_int/ara.traineddata.gz','lang/ara.traineddata.gz'],
 ]) await cp(src,root+'/'+dst,{force:true})
await writeFile(root+'/NOTICE.txt',[
 'Student local OCR uses:',
 'Tesseract.js 6.0.1 - https://github.com/naptha/tesseract.js - Apache-2.0.',
 'Tesseract.js-core 6.0.0 - https://github.com/naptha/tesseract.js-core - Apache-2.0.',
 'English and Arabic models: @tesseract.js-data/eng and /ara 1.0.0, 4.0.0_best_int.',
 'The models are the integerized Tessdata Best set from https://github.com/naptha/tessdata; upstream https://github.com/tesseract-ocr/tessdata_best (Apache-2.0). See Models-Apache-2.0-LICENSE.txt. Package wrapper metadata declares MIT; no wrapper code is shipped.',
 'The bundled browser worker was not modified. The application supplies a local reader integration and exact pinned assets.'
 ].join('\n')+'\n')
const assetBytes=(await Promise.all(['worker.min.js','tesseract-core-lstm.wasm.js','lang/eng.traineddata.gz','lang/ara.traineddata.gz'].map(x=>stat(root+'/'+x)))).reduce((a,b)=>a+b.size,0)
if(assetBytes>10*1024*1024)throw Error('Reader OCR assets exceed budget')
console.log('Reader OCR local payload',assetBytes,'bytes')
