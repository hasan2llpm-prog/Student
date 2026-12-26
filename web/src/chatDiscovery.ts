import {useEffect,useRef,useState} from 'react'
import {production} from './productionClient'
import type {Person} from './stageChatApi'

// Server-side matching, verified ranking, and block checks. This is independent
// of the cached profiles used to display existing messages and conversations.
export function useChatDiscovery(enabled:boolean,query:string){
 const term=query.trim().toLowerCase().replace(/^@/,'')
 const [result,setResult]=useState<{term:string;rows:Person[];error:boolean}|null>(null)
 const generation=useRef(0)
 useEffect(()=>{
   const epoch=++generation.current
   if(!enabled){setResult(null);return}
   const controller=new AbortController()
   let active=true,request=0
   const load=async()=>{
     const serial=++request
     try{
       const r=await production.rpc('student_preview_chat_people_v1',{p_term:term,p_limit:500}).abortSignal(controller.signal)
       if(!active||epoch!==generation.current||serial!==request)return
       if(r.error)throw r.error
       setResult({term,rows:(r.data??[]) as Person[],error:false})
     }catch{if(active&&epoch===generation.current&&serial===request)setResult({term,rows:[],error:true})}
   }
   const debounce=window.setTimeout(()=>void load(),term?120:0)
   const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void load()},15000)
   return()=>{active=false;controller.abort();clearTimeout(debounce);clearInterval(timer)}
 },[enabled,term])
 const matching=enabled&&result?.term===term
 return {rows:matching?result.rows:[],loading:enabled&&!matching,error:matching&&result.error}
}
