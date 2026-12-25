import {visualImages} from './gameVisualImages'
import {getStored,putStored} from './vocabularyCache'
export type VisualImage={url:string;source:string;credit:string}
type CacheEntry={word:string;image:VisualImage|null;checked:number}
const key='student-game-image-lookup-v1'
const cache=new Map<string,CacheEntry>(),inflight=new Map<string,Promise<VisualImage|null>>()
let hydrated:Promise<void>|null=null,saveTimer:number|undefined
const normal=(s:string)=>s.toLowerCase().normalize('NFKC').trim().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ')
const approved=(s:string)=>/^(cc0|pdm|by|by-sa|public domain|cc by(?:-sa)?)(?:[ \d.]+)?$/i.test(s.trim())
function safe(s:unknown,hosts?:string[]){try{const url=new URL(String(s));return url.protocol==='https:'&&(!hosts||hosts.includes(url.hostname))?url.href:''}catch{return ''}}
function plain(value:unknown){const text=String(value??'');try{return (new DOMParser().parseFromString(text,'text/html').body.textContent??'').trim().slice(0,180)}catch{return text.replace(/<[^>]+>/g,'').slice(0,180)}}
function remember(word:string,image:VisualImage|null){cache.delete(word);cache.set(word,{word,image,checked:Date.now()});while(cache.size>180)cache.delete(cache.keys().next().value!);clearTimeout(saveTimer);saveTimer=window.setTimeout(()=>void putStored(key,[...cache.values()]).catch(()=>{}),250)}
function restore(){hydrated??=getStored(key).then(value=>{if(Array.isArray(value))for(const item of value.slice(-180)){if(typeof item.word==='string'&&typeof item.checked==='number')cache.set(item.word,item)}}).catch(()=>{});return hydrated}
const unsafe=/\b(?:porn|nude|naked|sex|sexual|rape|murder|suicide|gore|torture|genitals|breast|weapon|gun|dead|corpse|blood|massacre|explosive|terrorism)\b/i
async function json(url:string,signal:AbortSignal){const r=await fetch(url,{signal,credentials:'omit'});return r.ok?r.json():null}
const qs=(args:Record<string,string>)=>new URLSearchParams(args).toString()
async function wikiImage(word:string,signal:AbortSignal):Promise<VisualImage|null>{
 const search=await json('https://en.wikipedia.org/w/api.php?'+qs({action:'query',titles:word,prop:'pageimages|pageprops',pithumbsize:'330',piprop:'thumbnail|name',pilicense:'free',format:'json',formatversion:'2',origin:'*'}),signal)
 const candidate=search?.query?.pages?.[0];if(!candidate||candidate.missing||candidate.pageprops?.disambiguation!==undefined||normal(candidate.title)!==normal(word)||!candidate.pageimage)return null
 const media=await json('https://commons.wikimedia.org/w/api.php?'+qs({action:'query',titles:'File:'+candidate.pageimage,prop:'imageinfo',iiprop:'url|extmetadata',iiurlwidth:'330',format:'json',formatversion:'2',origin:'*'}),signal)
 const info=media?.query?.pages?.[0]?.imageinfo?.[0],data=info?.extmetadata
 const license=plain(data?.LicenseShortName?.value??data?.UsageTerms?.value),author=plain(data?.Artist?.value)
 const url=safe(info?.thumburl??candidate.thumbnail?.source,['upload.wikimedia.org','thumb.wikimedia.org']),source=safe(info?.descriptionurl,['commons.wikimedia.org'])
 if(!url||!source||!approved(license)||(!author&&!/public domain|cc0|pdm/i.test(license)))return null
 const desc=plain(data?.ImageDescription?.value);if(unsafe.test(desc))return null
 return {url,source,credit:[author,license].filter(Boolean).join(' · ')}
}
async function openverseImage(word:string,signal:AbortSignal):Promise<VisualImage|null>{
 const data=await json('https://api.openverse.org/v1/images/?'+qs({q:word,page_size:'12',license:'cc0,pdm,by,by-sa',mature:'false'}),signal)
 const w=normal(word),matches=new Set([w,w+'s',w+'es',w.endsWith('y')?w.slice(0,-1)+'ies':w])
 // Exact subject title, not just a coincidental keyword/tag or a random stock photo.
 for(const photo of data?.results??[]){if(photo.mature===true||unsafe.test(String(photo.title??''))||!matches.has(normal(String(photo.title??''))))continue
  const url=safe(photo.thumbnail,['api.openverse.org']),source=safe(photo.foreign_landing_url??photo.detail_url)
  const license=String(photo.license??'').toLowerCase(),author=plain(photo.creator),version=String(photo.license_version??'').slice(0,6)
  if(!url||!source||!['cc0','pdm','by','by-sa'].includes(license)||(!author&&['by','by-sa'].includes(license)))continue
  return {url,source,credit:[author,license==='pdm'?'Public domain':license==='cc0'?'CC0':'CC '+license.toUpperCase()+' '+version].filter(Boolean).join(' · ')}
 }
 return null
}
// Every safe vocabulary word is tried lazily; unavailable or ambiguous images
// never block the text question, and no images are bundled into the APK.
export async function lookupGameImage(raw:string):Promise<VisualImage|null>{
 const word=normal(raw);if(visualImages[word])return visualImages[word];if(!word||word.length>40||unsafe.test(word)||!navigator.onLine)return null
 await restore();const prior=cache.get(word);if(prior&&Date.now()-prior.checked<(prior.image?7*86400000:12*3600000))return prior.image
 const pending=inflight.get(word);if(pending)return pending
 const run=(async()=>{const controller=new AbortController();const timer=window.setTimeout(()=>controller.abort(),2400);let result:VisualImage|null=null;try{result=await wikiImage(word,controller.signal).catch(()=>null);if(!result&&!controller.signal.aborted)result=await openverseImage(word,controller.signal).catch(()=>null);remember(word,result);return result}finally{clearTimeout(timer);inflight.delete(word)}})();inflight.set(word,run);return run
}
