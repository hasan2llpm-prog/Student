import {production} from './productionClient'
import type {GrammarTopic} from './grammarContent'

const key=(uid:string,part:string)=>'student-grammar:'+uid+':'+part
function read(uid:string,part:string):string[]{
 try{const v:unknown=JSON.parse(localStorage.getItem(key(uid,part))||'[]');return Array.isArray(v)?v.filter((s):s is string=>typeof s==='string'&&/^[a-z0-9_]+$/.test(s)).slice(0,300):[]}catch{return []}
}
const write=(uid:string,part:string,ids:string[])=>localStorage.setItem(key(uid,part),JSON.stringify([...new Set(ids)]))
export function cachedGrammarBookmarks(uid:string){return new Set([...read(uid,'saved'),...read(uid,'pending')])}
export function queueGrammarBookmark(uid:string,topic:GrammarTopic){
 write(uid,'pending',[...read(uid,'pending'),topic.key])
 return cachedGrammarBookmarks(uid)
}
const runs=new Map<string,Promise<Set<string>>>()
export function syncGrammarBookmarks(uid:string,topics:GrammarTopic[]){
 if(runs.has(uid))return runs.get(uid)!
 const run=(async()=>{
  if(!navigator.onLine)throw Error('offline')
  const session=(await production.auth.getSession()).data.session
  if(session?.user.id!==uid)throw Error('wrong_account')
  const token='Bearer '+session.access_token
  for(const id of read(uid,'pending')){
   const topic=topics.find(t=>t.key===id)
   if(!topic)continue
   const res=await production.rpc('student_saved_upsert_v292',{p_content_type:'grammar',p_content_id:topic.key,p_title:topic.titleAr,p_subtitle:topic.titleEn,p_source:'english_grammar',p_target:'english/grammar',p_metadata:{reminder:true}}).setHeader('Authorization',token)
   if(res.error)throw res.error
   // Keep a local confirmed copy if the following server read fails.
   write(uid,'saved',[...read(uid,'saved'),id]);write(uid,'pending',read(uid,'pending').filter(x=>x!==id))
  }
  const res=await production.from('student_saved_items').select('content_id').eq('user_id',uid).eq('content_type','grammar').limit(300).setHeader('Authorization',token)
  if(res.error)throw res.error
  const ids=(res.data??[]).map(x=>topics.find(t=>t.key===x.content_id||t.lessons.some(l=>l.id===x.content_id))?.key).filter((s):s is string=>!!s)
  write(uid,'saved',ids)
  return cachedGrammarBookmarks(uid)
 })().finally(()=>runs.delete(uid))
 runs.set(uid,run);return run
}
