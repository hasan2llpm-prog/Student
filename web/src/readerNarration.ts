/** Sequential page reader: one bounded utterance at a time, preserving text and order. */
export const readerRates={normal:1,slow:0.72} as const
export type ReaderSpeed=keyof typeof readerRates
export function narrationChunks(text:string,limit=220):string[]{
 const words=text.replace(/\s+/gu,' ').trim().split(' ').filter(Boolean),out:string[]=[];let part=''
 const flush=()=>{if(part){out.push(part);part=''}}
 for(const word of words){
  if(word.length>limit){flush();const chars=Array.from(word);while(chars.length)out.push(chars.splice(0,limit).join(''));continue}
  if(part.length+word.length+1>limit)flush();part+=(part?' ':'')+word
  if(part.length>=80&&/[.!?;:。！？]$/u.test(word))flush()
 }
 flush();return out
}
export const assertNarrationActive=(s:AbortSignal)=>{if(s.aborted)throw new DOMException('Aborted','AbortError')}
export async function readDocumentAloud({count,load,speak,signal,onProgress,onUnreadable}:{count:number;load:(index:number,signal:AbortSignal)=>Promise<string>;speak:(chunk:string,signal:AbortSignal)=>Promise<void>;signal:AbortSignal;onProgress:(index:number,count:number)=>void;onUnreadable:()=>void}){
 let spoken=0,unreadable=0
 for(let i=0;i<count;i++){assertNarrationActive(signal);onProgress(i+1,count);let content='';try{content=await load(i,signal)}catch(e){assertNarrationActive(signal);unreadable++;onUnreadable();continue}assertNarrationActive(signal)
  // British pronunciation is for English text; retain punctuation and numbers in mixed pages.
  const english=content.replace(/[\p{Script=Arabic}\p{M}]+/gu,' ').trim();if(!/[a-z]/i.test(english))continue
  for(const chunk of narrationChunks(english)){assertNarrationActive(signal);await speak(chunk,signal);assertNarrationActive(signal);spoken++}
 }
 return {spoken,unreadable}
}
