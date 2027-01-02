/** Sequential page reader. A mutable, document-local cursor records only completed
 * phrases and reported word boundaries; cancellation never advances it. */
export const readerRates={normal:1,slow:0.72} as const
export type ReaderSpeed=keyof typeof readerRates
export type ReaderNarrationCursor={
 page:number;part:number;offset:number;chunks:string[]|null;spoken:number;unreadable:number
}
export const newNarrationCursor=():ReaderNarrationCursor=>({page:0,part:0,offset:0,chunks:null,spoken:0,unreadable:0})
// Android's installed native bridge reports utterance completion, not word offsets.
// Keep utterances short so pause/rate-change repeats at most the current phrase
// on engines without boundary callbacks, never a completed phrase or page.
export function narrationChunks(text:string,limit=72,maxWords=6):string[]{
 const words=text.replace(/\s+/gu,' ').trim().split(' ').filter(Boolean),out:string[]=[];let part='',count=0
 const flush=()=>{if(part){out.push(part);part='';count=0}}
 for(const word of words){
  if(word.length>limit){flush();const chars=Array.from(word);while(chars.length)out.push(chars.splice(0,limit).join(''));continue}
  if(part.length+word.length+1>limit||count>=maxWords)flush()
  part+=(part?' ':'')+word;count++
  if(count>=2&&/[.!?;:。！？]$/u.test(word))flush()
 }
 flush();return out
}
export const assertNarrationActive=(s:AbortSignal)=>{if(s.aborted)throw new DOMException('Aborted','AbortError')}
function nearestWordStart(text:string,at:number){
 let i=at;while(i>0&&!/\s/u.test(text[i-1]))i--
 return i
}
export async function readDocumentAloud({count,load,speak,signal,onProgress,onUnreadable,cursor=newNarrationCursor()}:{count:number;load:(index:number,signal:AbortSignal)=>Promise<string>;speak:(chunk:string,signal:AbortSignal,onBoundary:(offset:number)=>void)=>Promise<void>;signal:AbortSignal;onProgress:(index:number,count:number)=>void;onUnreadable:()=>void;cursor?:ReaderNarrationCursor}){
 while(cursor.page<count){
  assertNarrationActive(signal);onProgress(cursor.page+1,count)
  if(cursor.chunks===null){
   let content='';try{content=await load(cursor.page,signal)}catch(e){assertNarrationActive(signal);cursor.unreadable++;cursor.page++;onUnreadable();continue}
   assertNarrationActive(signal)
   // British pronunciation is for English text; retain punctuation and numbers in mixed pages.
   const english=content.replace(/[\p{Script=Arabic}\p{M}]+/gu,' ').trim()
   cursor.chunks=/[a-z]/i.test(english)?narrationChunks(english):[]
  }
  while(cursor.part<cursor.chunks.length){
   assertNarrationActive(signal)
   const phrase=cursor.chunks[cursor.part],start=cursor.offset
   const page=cursor.page,part=cursor.part
   await speak(phrase.slice(start),signal,index=>{
    if(signal.aborted||cursor.page!==page||cursor.part!==part||!Number.isInteger(index)||index<0||start+index>=phrase.length)return
    // An interrupted word may need repeating. Never skip unconfirmed text.
    cursor.offset=Math.max(cursor.offset,nearestWordStart(phrase,start+index))
   })
   assertNarrationActive(signal)
   cursor.spoken++;cursor.part++;cursor.offset=0
  }
  cursor.page++;cursor.part=0;cursor.offset=0;cursor.chunks=null
 }
 return {spoken:cursor.spoken,unreadable:cursor.unreadable}
}
