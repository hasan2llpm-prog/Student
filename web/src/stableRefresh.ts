import {useEffect,useState} from 'react'
/** Ignore momentary connection flaps while preserving real offline detection. */
export function makeStableConnection(initial:boolean,report:(online:boolean)=>void,delay=1800){
 let value=initial,timer:ReturnType<typeof setTimeout>|undefined
 const clear=()=>{if(timer!==undefined){clearTimeout(timer);timer=undefined}}
 return {observe(online:boolean){clear();if(online){if(!value){value=true;report(true)}}else if(value){timer=setTimeout(()=>{timer=undefined;value=false;report(false)},delay)}},dispose:clear}
}
export function useStableOnline(){
 const [online,setOnline]=useState(navigator.onLine)
 useEffect(()=>{const connection=makeStableConnection(navigator.onLine,setOnline),change=()=>connection.observe(navigator.onLine);window.addEventListener('online',change);window.addEventListener('offline',change);return()=>{connection.dispose();window.removeEventListener('online',change);window.removeEventListener('offline',change)}},[])
 return online
}
export function unchanged<T>(before:T,after:T):T{try{return JSON.stringify(before)===JSON.stringify(after)?before:after}catch{return after}}
/** A short second read confirms unexpected empty/omitted results before replacing visible content. */
export async function confirmMissing<T>(next:T[],prior:T[],read:()=>Promise<T[]>,isImportant:(item:T)=>boolean,identity:(item:T)=>string,delay=250):Promise<T[]>{
 const missing=prior.some(old=>isImportant(old)&&!next.some(row=>identity(row)===identity(old)))
 if(!missing)return next
 await new Promise<void>(resolve=>setTimeout(resolve,delay))
 return await read()
}
