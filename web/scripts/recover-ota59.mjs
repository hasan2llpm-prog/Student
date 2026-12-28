import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'

// One-time transport recovery: preserve the existing release, only refresh
// content addresses of the assets that returned HTTP 503. Never downgrade.
export async function recover59(previous, objects) {
  if(previous?.sequence!==2147483700 || previous.displayRevision!==59 ||
     previous.schema!==1 || previous.appId!=='com.studentiraq.app.capacitorpreview' ||
     previous.channel!=='student' || previous.nativeMin!==100 || previous.nativeMax!==100)
    throw Error('Recovery requires the exact Student OTA 59 predecessor')
  const refresh=new Map([["assets/index-DNwRXF_L.js","0537d3ed0e6c553ec2896044399a4325239e9b4adac1c02d640dfa086aa6316a"],["assets/StageVoiceRooms-DW-Ia_Ym.js","67011108ae549264fb37c22894f2766d987f49877a12cc5ac79f712f8d781905"],["assets/StageVoiceRooms-FKNgiUsA.css","57f707f35a2d951c76ed5dc062ca13b32d594c6f763ca7bf43b277abeec1a7fe"]])
  const dist=await mkdtemp(path.join(tmpdir(),'student-ota-recovery-'))
  const seen=new Set()
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
  let total=0
  for(const f of previous.files){
    if(typeof f.path!=='string'||! /^[A-Za-z0-9_.@/+-]{1,200}$/.test(f.path)||
       f.path.split('/').some(p=>!p||p==='.'||p==='..')||seen.has(f.path)||
       !/^[a-f0-9]{64}$/.test(f.sha256)||!Number.isSafeInteger(f.bytes)||
       f.bytes<0||f.bytes>24*1024*1024|| (total+=f.bytes)>80*1024*1024)
      throw Error('Invalid recovery manifest')
    seen.add(f.path)
    let bytes=await readFile(path.join(objects,f.sha256))
    if(bytes.length!==f.bytes||digest(bytes)!==f.sha256)throw Error('Source hash mismatch: '+f.path)
    if(refresh.has(f.path)){
      if(refresh.get(f.path)!==f.sha256)throw Error('Unexpected recovery asset')
      bytes=Buffer.concat([bytes,Buffer.from('\n/* Student transport refresh 60 */\n')])
      refresh.delete(f.path)
    }
    const target=path.join(dist,f.path)
    await mkdir(path.dirname(target),{recursive:true})
    await writeFile(target,bytes)
  }
  if(seen.size!==245||refresh.size||!seen.has('index.html')||!seen.has('student-ota-meta.json'))
    throw Error('Incomplete recovery')
  return dist
}
