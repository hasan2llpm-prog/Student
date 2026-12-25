/** A single native-back stack. Modal/subpage handlers take precedence over chat and app routes. */
type Entry={priority:number;handle:()=>boolean}
const handlers=new Set<Entry>()
export function registerMobileBack(handle:()=>boolean,priority=0){const entry={handle,priority};handlers.add(entry);return()=>{handlers.delete(entry)}}
export function dispatchMobileBack(){for(const entry of [...handlers].sort((a,b)=>b.priority-a.priority)){if(entry.handle())return true}return false}
