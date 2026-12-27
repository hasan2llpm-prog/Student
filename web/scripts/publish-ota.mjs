import {recover59} from './recover-ota59.mjs'
import {profile62} from './profile-css-62.mjs'
import {stampStartupVersion} from './startup-version.mjs'
import {mkdir,readFile,writeFile,readdir,stat,copyFile,access} from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
const out=path.resolve(process.argv[2]||'')
if(!process.argv[2]||!out.includes('ota-student'))throw Error('Use isolated Student update worktree')
let dist=path.resolve('dist'); const objects=path.join(out,'objects')
await mkdir(objects,{recursive:true})
let seq=2147483667,displayRevision=26,previous=null
try{const old=JSON.parse(await readFile(path.join(out,'version.json'),'utf8'));const payload=JSON.parse(Buffer.from(old.payload,'base64').toString('utf8'));previous=payload;if(payload.channel!=='student'||payload.appId!=='com.studentiraq.app.capacitorpreview')throw Error('Incorrect OTA branch');seq=payload.sequence+1;displayRevision=(payload.displayRevision??payload.sequence)+1}catch(e){if(e.code!=='ENOENT')throw e}
// Capacitor Android PluginCall.getLong rejects JSON numbers parsed as Integer. Keep the signed monotonic preview sequence above int32, so installed v1 shells receive a Long. This preserves rollback protection.
seq=Math.max(seq,2147483648)
if(!Number.isSafeInteger(seq)||seq<2||!Number.isSafeInteger(displayRevision))throw Error('Invalid update sequence')
// This exact revision reuses the verified previous release, not new build output.
if(displayRevision===60){dist=await recover59(previous,objects);console.log('Transport recovery: OTA 59 contents retained, three object addresses refreshed')}
if(displayRevision===62){dist=await profile62(previous,objects,dist);console.log('CSS-only profile release: exact 61 code retained')}
let sections=[]
try{const note=JSON.parse(await readFile('ota-release-notes.json','utf8'));if(note.revision===displayRevision&&Array.isArray(note.sections))sections=note.sections.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.slice(0,100)).slice(0,8)}catch{}
const meta={schema:1,sequence:seq,displayRevision,sections,channel:'student',appId:'com.studentiraq.app.capacitorpreview',dictionarySha256:createHash('sha256').update(await readFile(path.join(dist,'chat-dictionary.json'))).digest('hex')}
await writeFile(path.join(dist,'student-ota-meta.json'),JSON.stringify(meta)+'\n')
await stampStartupVersion(dist,displayRevision)
const files=[]
let total=0,newObjects=0
async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isSymbolicLink())throw Error('Symlink forbidden');if(entry.isDirectory()){await walk(p);continue}if(!entry.isFile())throw Error('Unsupported asset');const rel=path.relative(dist,p).replaceAll(path.sep,'/');if(!/^[A-Za-z0-9_.@/+-]{1,200}$/.test(rel)||rel.split('/').some(x=>x==='..'||x==='.'||!x))throw Error('Unsafe asset path');const bytes=await readFile(p);total+=bytes.length;if(bytes.length>24*1024*1024||total>80*1024*1024)throw Error('Bundle size exceeds safety limit');const hash=createHash('sha256').update(bytes).digest('hex');const target=path.join(objects,hash);try{await access(target);const existing=await readFile(target);if(createHash('sha256').update(existing).digest('hex')!==hash)throw Error('Existing object has invalid hash')}catch(e){if(e.code!=='ENOENT')throw e;await copyFile(p,target);newObjects++}files.push({path:rel,sha256:hash,bytes:bytes.length})}}
await walk(dist)
files.sort((a,b)=>a.bytes-b.bytes||a.path.localeCompare(b.path,'en'))
if(files.length>3000||!files.some(f=>f.path==='index.html')||!files.some(f=>f.path==='student-ota-meta.json'))throw Error('Incomplete release')
const gradle=await readFile('android/app/build.gradle','utf8')
const nativeCode=Number(gradle.match(/versionCode\s+(\d+)/)?.[1])
const nativeMin=Number(process.env.STUDENT_NATIVE_MIN||nativeCode),nativeMax=Number(process.env.STUDENT_NATIVE_MAX||nativeCode)
if(!Number.isSafeInteger(nativeMin)||!Number.isSafeInteger(nativeMax)||nativeMin<100||nativeMax<nativeMin)throw Error('Invalid native compatibility')
const payload=JSON.stringify({schema:1,appId:meta.appId,channel:'student',nativeMin,nativeMax,sequence:seq,displayRevision,sections,files})
const tmp=process.env.RUNNER_TEMP||'/tmp'
const payloadPath=path.join(tmp,'student-ota-payload.json'),signaturePath=path.join(tmp,'student-ota-signature.txt')
await writeFile(payloadPath,payload)
execFileSync('java',['scripts/OtaSigner.java',payloadPath,signaturePath],{stdio:'inherit'})
const signature=(await readFile(signaturePath,'utf8')).trim()
await writeFile(path.join(out,'version.json'),JSON.stringify({payload:Buffer.from(payload).toString('base64'),signature})+'\n')
console.log('Student web bundle sequence',seq,'files',files.length,'new content objects',newObjects,'bytes',total)
