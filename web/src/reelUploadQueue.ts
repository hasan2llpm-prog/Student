import {useCallback,useEffect,useRef,useState} from 'react'
import {getStored,putStored} from './vocabularyCache'
import {MAX_VIDEO_BYTES,reelError,uploadReel} from './reelsApi'

export type ReelUploadDraft={file:File;thumbnail:Blob;title:string;description:string;requestId:string}
type Job={owner:string;draft:ReelUploadDraft;createdAt:number}
export type ReelUploadState={owner:string;status:'uploading'|'waiting'|'failed'|'ready';progress:number;message?:string;reelId?:string}
const key=(id:string)=>'student-reel-upload-pending-v1:'+id
const valid=(x:unknown,owner:string):x is Job=>{
 const a=x as Job|undefined,d=a?.draft
 return !!(a&&a.owner===owner&&Date.now()-a.createdAt<24*3600*1000&&d&&d.file instanceof Blob&&d.file.size>0&&d.file.size<=MAX_VIDEO_BYTES&&d.thumbnail instanceof Blob&&d.thumbnail.size>0&&d.thumbnail.size<=128*1024&&typeof d.title==='string'&&typeof d.description==='string'&&typeof d.requestId==='string')
}
const offline=()=>typeof navigator!=='undefined'&&!navigator.onLine
// One explicit publish job per signed-in account. Neither a route nor the file
// picker owns the network request. Persist only these user-selected upload bytes.
export function useReelUploadQueue(uid:string|undefined,enabled:boolean|undefined){
 const [state,setState]=useState<ReelUploadState|null>(null),[revision,setRevision]=useState(0)
 const scope=useRef({uid,enabled});scope.current={uid,enabled}
 const job=useRef<Job|null>(null),running=useRef<AbortController|null>(null),ownerRef=useRef<string|undefined>(uid),alive=useRef(true),writeChain=useRef<Promise<unknown>>(Promise.resolve())
 const persist=useCallback((owner:string,value:Job|null)=>{writeChain.current=writeChain.current.catch(()=>{}).then(()=>putStored(key(owner),value)).catch(()=>{});return writeChain.current},[])
 const current=(j:Job,c?:AbortController)=>alive.current&&job.current===j&&scope.current.uid===j.owner&&scope.current.enabled===true&&!c?.signal.aborted
 const run=useCallback(async(j:Job)=>{
  if(!current(j)||running.current)return
  if(offline()){setState({owner:j.owner,status:'waiting',progress:0,message:'بانتظار الاتصال بالإنترنت'});return}
  const c=new AbortController();running.current=c
  setState({owner:j.owner,status:'uploading',progress:0})
  try{
   const d=j.draft
   const result=await uploadReel(d.file,d.thumbnail,d.title,d.description,d.requestId,c.signal,p=>{
    if(current(j,c))setState(old=>old?.owner===j.owner&&old.status==='uploading'?{...old,progress:Math.max(old.progress,Math.min(99,Math.round(p)))}:old)
   })
   if(!current(j,c))return
   if(result.state!=='ready'||!result.id)throw Error('upload verifying')
   job.current=null;void persist(j.owner,null);setRevision(n=>n+1)
   setState({owner:j.owner,status:'ready',progress:100,reelId:result.id,message:'تم نشر الريل بنجاح'})
  }catch(e){
   if(!current(j,c))return
   const m=String((e as Error)?.message||'')
   // Only a confirmed expired reservation may get a fresh ID. Unknown outcomes
   // retry the original ID, allowing the backend to return already-published reels.
   if(/reel_expired/.test(m)){
    j.draft={...j.draft,requestId:crypto.randomUUID()};void persist(j.owner,j)
   }
   setState(old=>({owner:j.owner,status:offline()?'waiting':'failed',progress:old?.progress??0,message:offline()?'بانتظار الاتصال بالإنترنت':reelError(e)}))
  }finally{if(running.current===c)running.current=null}
 },[persist])
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;running.current?.abort();running.current=null}},[])
 useEffect(()=>{
  if(ownerRef.current!==uid){
   const prior=ownerRef.current;running.current?.abort();running.current=null;job.current=null;ownerRef.current=uid
   if(prior)void persist(prior,null);setState(null);setRevision(0)
  }
  if(!uid||enabled===undefined)return
  if(!enabled){running.current?.abort();running.current=null;job.current=null;void persist(uid,null);setState(null);return}
  let active=true
  // A current publish job must not be overwritten by a slower storage lookup.
  if(!job.current)void getStored(key(uid)).then(value=>{if(!active||!alive.current||scope.current.uid!==uid||scope.current.enabled!==true||job.current)return
   if(!valid(value,uid)){if(value)void persist(uid,null);return}job.current=value;void run(value)
  }).catch(()=>{})
  const resume=()=>{const pending=job.current;if(pending&&pending.owner===uid&&!running.current)void run(pending)}
  window.addEventListener('online',resume)
  return()=>{active=false;window.removeEventListener('online',resume)}
 },[uid,enabled,run,persist])
 const start=useCallback((draft:ReelUploadDraft)=>{
  const {uid:owner,enabled:allowed}=scope.current
  if(!owner||allowed!==true||job.current||running.current)return false
  const j:Job={owner,draft,createdAt:Date.now()};job.current=j
  setState({owner,status:offline()?'waiting':'uploading',progress:0,message:offline()?'بانتظار الاتصال بالإنترنت':undefined})
  // Save before starting wherever supported; memory remains a fallback.
  void Promise.race([persist(owner,j),new Promise<void>(resolve=>setTimeout(resolve,600))]).then(()=>{if(current(j))void run(j)})
  return true
 },[persist,run])
 const retry=useCallback(()=>{if(job.current&&!running.current)void run(job.current)},[run])
 const cancel=useCallback(()=>{
  const owner=scope.current.uid;if(!owner)return
  running.current?.abort();running.current=null;job.current=null;void persist(owner,null);setState(null)
 },[persist])
 const dismiss=useCallback(()=>{if(!job.current)setState(null)},[])
 const visible=state?.owner===uid?state:null
 return {state:visible,revision,start,retry,cancel,dismiss,busy:!!visible&&visible.status!=='ready'}
}
