import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'

// CSS-only transport release: keep the exact already-tested 61 JavaScript
// and every other object, even if Vite renamed chunks after changing a style.
export async function profile62(previous, objects, builtDist) {
  if(previous?.schema!==1||previous.sequence!==2147483702||previous.displayRevision!==61||
     previous.channel!=='student'||previous.appId!=='com.studentiraq.app.capacitorpreview'||
     previous.nativeMin!==100||previous.nativeMax!==100||previous.files?.length!==250)
    throw Error('CSS recovery requires the exact OTA61 predecessor')
  const oldPath='assets/index-HvAGxmxM.css'
  const oldHash='13b81e0b2558a00eb59aba55209c6bc567e3f7cb476b3fdded9e2660b0fd2f43'
  const html=await readFile(path.join(builtDist,'index.html'),'utf8')
  const match=html.match(/<link rel="stylesheet"[^>]*href="\/(assets\/index-[A-Za-z0-9_-]+\.css)"/)
  if(!match)throw Error('Missing compiled stylesheet')
  const fresh=await readFile(path.join(builtDist,match[1]))
  if(fresh.length<255236||fresh.length>300000||!fresh.toString('utf8').includes('.referral-personal-ticket'))
    throw Error('Unexpected compiled profile stylesheet')
  const output=await mkdtemp(path.join(tmpdir(),'student-profile-css-'))
  const seen=new Set()
  let changed=0,total=0
  const digest=b=>createHash('sha256').update(b).digest('hex')
  const cssUrls=b=>(b.toString('utf8').match(/url\([^)]*\)/g)||[]).sort().join('\n')
  for(const f of previous.files){
    if(typeof f.path!=='string'||!/^[A-Za-z0-9_.@/+-]{1,200}$/.test(f.path)||
       f.path.split('/').some(p=>!p||p==='.'||p==='..')||seen.has(f.path)||
       !/^[a-f0-9]{64}$/.test(f.sha256)||!Number.isSafeInteger(f.bytes)||
       f.bytes<0||f.bytes>24*1024*1024||(total+=f.bytes)>80*1024*1024)throw Error('Invalid predecessor manifest')
    seen.add(f.path)
    let bytes=await readFile(path.join(objects,f.sha256))
    if(bytes.length!==f.bytes||digest(bytes)!==f.sha256)throw Error('Source hash mismatch: '+f.path)
    if(f.path===oldPath){
      if(f.sha256!==oldHash||cssUrls(bytes)!==cssUrls(fresh))throw Error('Unexpected stylesheet dependencies')
      bytes=fresh;changed++
    }
    const target=path.join(output,f.path)
    await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes)
  }
  if(changed!==1||!seen.has('index.html')||!seen.has('student-ota-meta.json'))throw Error('Incomplete CSS-only release')
  return output
}
