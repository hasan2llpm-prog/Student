// Ship a single non-SIMD LSTM runtime for broad Android WebView compatibility.
// Pinned package versions and lockfile integrity cover these assets.
import {cp,mkdir,stat,writeFile,rm,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const root='public/ocr-assets/v6'
await rm(root,{recursive:true,force:true});await mkdir(root,{recursive:true})
for(const [src,dst] of [
 ['node_modules/tesseract.js/dist/worker.min.js','worker.min.js'],
 ['node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt','worker.min.js.LICENSE.txt'],
 ['node_modules/tesseract.js/LICENSE.md','Tesseract-LICENSE.md'],
 ['node_modules/tesseract.js-core/LICENSE','Tesseract-core-LICENSE.txt'],
 ['node_modules/tesseract.js-core/LICENSE','Models-Apache-2.0-LICENSE.txt'],
 ['scripts/reader-ocr-bootstrap.js','bootstrap.js'],
 ]) await cp(src,root+'/'+dst,{force:true})
await writeFile(root+'/NOTICE.txt',[
 'Student local OCR uses:',
 'Tesseract.js 6.0.1 - https://github.com/naptha/tesseract.js - Apache-2.0.',
 'Tesseract.js-core 6.0.0 - https://github.com/naptha/tesseract.js-core - Apache-2.0.',
 'English and Arabic models: @tesseract.js-data/eng and /ara 1.0.0, 4.0.0_best_int.',
 'The models are the integerized Tessdata Best set from https://github.com/naptha/tessdata; upstream https://github.com/tesseract-ocr/tessdata_best (Apache-2.0). See Models-Apache-2.0-LICENSE.txt. Package wrapper metadata declares MIT; no wrapper code is shipped.',
 'The bundled browser worker was not modified. Optional core/model files are exact, pinned assets from Student OTA 48, verified before use and cached locally.'
 ].join('\n')+'\n')
// Verify the pinned model/core hashes from the lockfile; intentionally do not
// copy them into the primary signed OTA to avoid forcing a large update.
for(const [file,size,expected] of [
 ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',3954181,'775a35df6f2ae100e02609443e6bd5cafcd07983dd6175454ca4a432a7730687'],
 ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',2952873,'45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'],
 ['node_modules/@tesseract.js-data/ara/4.0.0_best_int/ara.traineddata.gz',1661906,'f4746c44b02342dd5b3d4f0198000f47d7c49f1a229e63e0f436c0592dcd9639'],
]){const bytes=await readFile(file);if(bytes.length!==size||createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('Optional OCR pack checksum mismatch')}
const assetBytes=(await Promise.all(['bootstrap.js','worker.min.js'].map(x=>stat(root+'/'+x)))).reduce((a,b)=>a+b.size,0)
console.log('Reader OCR bootstrap payload',assetBytes,'bytes; language data is optional')
