// Device-local, account-scoped least-recently-shown history. No answer keys or private data leave the device.
export type GameHistory = Record<string,number>
const wordKey=(word:string)=>word.trim().toLowerCase().normalize('NFKC')
export function historyKey(uid:string|undefined,mode:string,level:string){return 'student-game-history-v1:'+encodeURIComponent(uid||'local')+':'+mode+':'+level}
export function readGameHistory(uid:string|undefined,mode:string,level:string):GameHistory{
 try{const raw=JSON.parse(localStorage.getItem(historyKey(uid,mode,level))||'{}');return Object.fromEntries(Object.entries(raw).filter(([k,v])=>k.length<=150&&typeof v==='number'&&Number.isFinite(v)&&v>0)) as GameHistory}catch{return {}}
}
export function rememberGameWords(uid:string|undefined,mode:string,level:string,words:string[]):GameHistory{
 const h=readGameHistory(uid,mode,level),now=Math.max(Date.now(),...Object.values(h),0)+1
 for(let i=0;i<words.length;i++)h[wordKey(words[i])]=now+i
 try{localStorage.setItem(historyKey(uid,mode,level),JSON.stringify(h))}catch{}
 return h
}
export function compareHistory(h:GameHistory,a:string,b:string){return (Object.hasOwn(h,wordKey(a))?h[wordKey(a)]:0)-(Object.hasOwn(h,wordKey(b))?h[wordKey(b)]:0)}

/** Six older words per ten-question round; do not select the immediately preceding ten for review. */
export function spacedGameHistory(h:GameHistory,count=10):GameHistory{
 const out={...h};const day=(t:number)=>Math.floor((t+3*3600000)/86400000);const today=day(Date.now());const older=Object.keys(h).sort((a,b)=>h[b]-h[a]).filter((w,i)=>i>=10||day(h[w])<today).sort((a,b)=>h[a]-h[b]);
 older.slice(0,Math.floor(count*0.6)).forEach((word,i)=>{out[word]=-100+i});return out
}
