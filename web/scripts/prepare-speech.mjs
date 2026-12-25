// Assemble the exact GPL source archive, independently of the application bundle.
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import JSZip from 'jszip'
const parts=await Promise.all(Array.from({length:6},(_,i)=>readFile(new URL('../../third-party/mespeak/mespeak-2.0.7-source.part-'+String(i).padStart(2,'0'),import.meta.url))))
const archive=Buffer.concat(parts)
if(createHash('sha256').update(archive).digest('hex')!=='0f64d9659cff8551d16473b65fae6e02439292c249e0c2c76f602b16838e5156')throw Error('Unexpected meSpeak source archive')
const zip=await JSZip.loadAsync(archive)
const files=['mespeak-core.js','License.txt','voices/en/en.json','voices/en/en-us.json']
for(const file of files){const target=new URL('../public/speech/'+file,import.meta.url);await mkdir(new URL('.',target),{recursive:true});await writeFile(target,await zip.file('mespeak/'+file).async('nodebuffer'))}
await writeFile(new URL('../public/speech/SOURCE.txt',import.meta.url),'meSpeak core 2.0.7 — Norbert Landsteiner / mass:werk, eSpeak and speak.js contributors. GPL version 3; see License.txt.\nOriginal source: https://www.masswerk.at/mespeak/mespeak.zip\nAn exact copy is in the repository third-party/mespeak/mespeak-2.0.7-source.part-00 through part-05. Concatenate in order to recover the ZIP.\nSHA-256: 0f64d9659cff8551d16473b65fae6e02439292c249e0c2c76f602b16838e5156\nThis standalone local worker generates WAV audio without network requests.\n')
