/** Canonicalize horizontal whitespace, preserving line and paragraph formatting. */
export function normalizeTranslationText(text:string){return text.replace(/\r\n?/g,'\n').split('\n').map(line=>line.replace(/[^\S\n]+/gu,' ').trim()).join('\n').trim()}
const utf8=new TextEncoder()
export const MYMEMORY_BYTE_LIMIT=500
export type TranslationPart={text:string;separator:string}
/** Preserve line boundaries and split by UTF-8 bytes; never slice a surrogate pair. */
export function splitMyMemory(text:string,limit=MYMEMORY_BYTE_LIMIT):TranslationPart[]{
 if(!Number.isInteger(limit)||limit<4)throw Error('invalid_translation_limit')
 const clean=normalizeTranslationText(text),parts:TranslationPart[]=[]
 const lines=clean.split('\n')
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!line){if(parts.length&&i<lines.length-1)parts[parts.length-1].separator+='\n';continue}
  let rem=line
  while(rem){
   let end=0,bytes=0,lastSpace=-1
   for(const cp of rem){const size=utf8.encode(cp).byteLength;if(bytes+size>limit)break;bytes+=size;if(cp===' ')lastSpace=end;end+=cp.length}
   if(end===rem.length){parts.push({text:rem,separator:i<lines.length-1?'\n':''});break}
   if(rem[end]===' '){parts.push({text:rem.slice(0,end),separator:' '});rem=rem.slice(end+1)}
   else if(lastSpace>0){parts.push({text:rem.slice(0,lastSpace),separator:' '});rem=rem.slice(lastSpace+1)}
   else{parts.push({text:rem.slice(0,end),separator:''});rem=rem.slice(end)}
  }
 }
 return parts
}
export type MemoryEntry={source_text:string;translated_text:string;source_lang:'ar'|'en';target_lang:'ar'|'en';timestamp:number}
export function validMemoryAnswer(value:unknown):value is string{return typeof value==='string'&&!!value.trim()&&!/MYMEMORY WARNING|PLEASE SELECT TWO DISTINCT LANGUAGES|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|DAILY QUOTA|USAGE LIMIT|TOO MANY REQUESTS|TRANSLATION LIMIT|SERVICE UNAVAILABLE/i.test(value)}

/** Try one optional free provider, then the established free fallback. Abort must never initiate a new request. */
export async function chooseFreeProvider<T>(enabled:boolean,primary:()=>Promise<T>,secondary:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
 const check=()=>{if(signal?.aborted)throw new DOMException('Aborted','AbortError')}
 check();if(enabled){try{const result=await primary();check();return result}catch{check()}}
 check();const result=await secondary();check();return result
}
export function geminiTextFits(text:string){return utf8.encode(text).byteLength<=4000&&[...text].length<=2000}

/** For short requests, grant Gemini the first chance; start the backup only
 * if the first is slow/unavailable. The first valid response wins. Abort the
 * other task and do not start a backup after cancellation or a successful primary. */
export function fastFreeProvider<T>(enabled:boolean,primary:(signal:AbortSignal)=>Promise<T>,secondary:(signal:AbortSignal)=>Promise<T>,parent?:AbortSignal,delay=850):Promise<T>{
 return new Promise<T>((resolve,reject)=>{
  const first=new AbortController(),second=new AbortController()
  let finished=false,startedBackup=false,firstFailed=!enabled,secondFailed=false,timer:ReturnType<typeof setTimeout>|undefined
  const cleanup=()=>{if(timer!==undefined)clearTimeout(timer);parent?.removeEventListener('abort',cancel);first.abort();second.abort()}
  const settle=(ok:boolean,result:unknown)=>{if(finished)return;finished=true;cleanup();ok?resolve(result as T):reject(result)}
  const cancel=()=>settle(false,new DOMException('Aborted','AbortError'))
  const startBackup=()=>{if(finished||startedBackup)return;startedBackup=true;if(timer!==undefined)clearTimeout(timer);Promise.resolve().then(()=>{if(second.signal.aborted)throw new DOMException('Aborted','AbortError');return secondary(second.signal)}).then(r=>settle(true,r),e=>{secondFailed=true;if(firstFailed)settle(false,e)})}
  if(parent?.aborted){cancel();return}parent?.addEventListener('abort',cancel,{once:true})
  if(!enabled){startBackup();return}
  timer=setTimeout(startBackup,delay)
  Promise.resolve().then(()=>{if(first.signal.aborted)throw new DOMException('Aborted','AbortError');return primary(first.signal)}).then(r=>settle(true,r),e=>{firstFailed=true;if(secondFailed)settle(false,e);else startBackup()})
 })
}
