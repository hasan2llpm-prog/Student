/** A single native-back stack. Modal/subpage handlers take precedence over chat and app routes. */
type Entry={priority:number;handle:()=>boolean}
const handlers=new Set<Entry>()
export function registerMobileBack(handle:()=>boolean,priority=0){const entry={handle,priority};handlers.add(entry);return()=>{handlers.delete(entry)}}
export function dispatchMobileBack(){for(const entry of [...handlers].sort((a,b)=>b.priority-a.priority)){if(entry.handle())return true}return false}

/** Keep the previous route (including its target), rather than always jumping home. */
export function createRouteHistory<T extends {route:string}>(limit=50){
 const entries:T[]=[]
 return {
  push(previous:T,nextRoute:string,force=false){if(previous.route===nextRoute&&!force)return;entries.push({...previous});if(entries.length>limit)entries.shift()},
  pop(){return entries.pop()},
  clear(){entries.length=0}
 }
}
