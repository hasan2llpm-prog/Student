// The message stream is the only scroll container. A synchronous position
// update avoids stacking animations when the keyboard, composer or data changes.
export const newestOffset=(el:HTMLDivElement)=>Math.max(0,el.scrollHeight-el.clientHeight)
export const chatNearNewest=(el:HTMLDivElement,threshold=36)=>newestOffset(el)-el.scrollTop<=threshold
export function scrollToNewest(el:HTMLDivElement|null){
 if(!el)return
 const next=newestOffset(el)
 if(Math.abs(el.scrollTop-next)>1)el.scrollTop=next
}
export type ChatAnchor={thread:string;id:string|null;offset:number;top:number;height:number}
export function captureChatAnchor(el:HTMLDivElement|null,thread:string):ChatAnchor|null{
 if(!el)return null
 const edge=el.getBoundingClientRect().top
 const first=Array.from(el.children).find(row=>row.id.startsWith('msg-')&&row.getBoundingClientRect().bottom>edge)
 return {thread,id:first?.id??null,offset:first?first.getBoundingClientRect().top-edge:0,top:el.scrollTop,height:el.scrollHeight}
}
export function restoreChatAnchor(el:HTMLDivElement|null,a:ChatAnchor){
 if(!el)return
 const row=a.id?el.ownerDocument.getElementById(a.id):null
 const next=row&&el.contains(row)?el.scrollTop+row.getBoundingClientRect().top-el.getBoundingClientRect().top-a.offset:a.top+el.scrollHeight-a.height
 const bounded=Math.max(0,Math.min(newestOffset(el),next))
 if(Math.abs(el.scrollTop-bounded)>1)el.scrollTop=bounded
}
export function centerChatMessage(el:HTMLDivElement|null,id:string){
 if(!el)return false
 const row=el.ownerDocument.getElementById('msg-'+id)
 if(!row||!el.contains(row))return false
 const rect=row.getBoundingClientRect(),top=el.getBoundingClientRect().top
 el.scrollTop=Math.max(0,Math.min(newestOffset(el),el.scrollTop+rect.top-top-(el.clientHeight-rect.height)/2))
 return true
}
