import {stampStartupVersion} from './startup-version.mjs'
import {writeFile,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const sequence=Number(process.env.STUDENT_OTA_SEQUENCE||2147483666)
if(!Number.isSafeInteger(sequence)||sequence<1)throw Error('Invalid sequence')
const dictionary=await readFile('dist/chat-dictionary.json')
if(JSON.parse(dictionary.toString('utf8')).length!==5000)throw Error('Dictionary must have exactly 5000 original entries')
const displayRevision=Number(process.env.STUDENT_OTA_DISPLAY_REVISION||25)
await stampStartupVersion('dist',displayRevision)
await writeFile('dist/student-ota-meta.json',JSON.stringify({schema:1,sequence,displayRevision,channel:'student',appId:'com.studentiraq.app.capacitorpreview',dictionarySha256:createHash('sha256').update(dictionary).digest('hex')})+'\n')
