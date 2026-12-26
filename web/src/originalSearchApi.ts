import {matchesSearch,normalizeSearch,searchRank} from './searchText'
import {production,rpc} from './productionClient'
import type {VerificationFields} from './VerifiedBadge'
import {baselineVocabulary,getStored,type Word} from './vocabularyCache'

export type SearchPerson=VerificationFields&{id:string;full_name:string|null;username:string|null;avatar_url:string|null;governorate:string|null}
export type SearchWord={id:string;word:string;meaning_ar:string;level:string;part_of_speech?:string;example_en?:string;example_ar?:string}
export type SearchMaterial={id:string;title:string;description:string|null;material_type:string;file_url:string|null;external_url:string|null;file_name:string|null;mime_type:string|null}
export type BlockState={blocked_id:string;social_blocked:boolean;chat_blocked:boolean}
export type SearchMode='people'|'words'|'materials'
// Keep LIKE wildcards literal and quote PostgREST's filter grammar.
export function literalFilter(input:string,columns:string[]){const term=input.trim().slice(0,120);const pattern='%'+term.replace(/[\\%_*]/g,c=>'\\'+c)+'%';return columns.map(c=>c+'.ilike.'+JSON.stringify(pattern)).join(',')}
export async function searchPeople(term:string,signal:AbortSignal){
 if(!normalizeSearch(term))return []
 const r=await production.rpc('student_search_accounts_v1',{p_term:term.replace(/^@/,'')}).abortSignal(signal)
 if(r.error)throw r.error;return (r.data??[]) as SearchPerson[]
}
export async function searchMaterials(term:string,signal:AbortSignal){
 if(!normalizeSearch(term))return []
 const folded=await production.rpc('student_search_materials_folded_v1',{p_term:term}).abortSignal(signal)
 if(!folded.error)return (folded.data??[]) as SearchMaterial[]
 // Compatibility fallback only while the additive migration is unavailable.
 if(folded.error.code!=='PGRST202')throw folded.error
 const r=await production.from('education_materials').select('id,title,description,material_type,file_url,external_url,file_name,mime_type').eq('status','published').or(literalFilter(term,['title','description'])).order('created_at',{ascending:false}).limit(40).abortSignal(signal);if(r.error)throw r.error;return (r.data??[]) as SearchMaterial[]}
export async function searchWords(term:string,signal:AbortSignal):Promise<{rows:SearchWord[];offline:boolean}>{
 if(!normalizeSearch(term))return {rows:[],offline:false}
 if(navigator.onLine){try{
 const folded=await production.rpc('student_search_words_folded_v1',{p_term:term}).abortSignal(signal)
 if(!folded.error)return {rows:(folded.data??[]) as SearchWord[],offline:false}
 if(folded.error.code!=='PGRST202')throw folded.error
 const r=await production.from('english_vocabulary').select('id,word,meaning_ar,level,part_of_speech,example_en,example_ar').eq('is_active',true).or(literalFilter(term,['word','meaning_ar','example_en','example_ar'])).order('source_rank',{ascending:true,nullsFirst:false}).limit(60).abortSignal(signal);if(r.error)throw r.error;return {rows:r.data??[],offline:false}}catch(e){if(signal.aborted)throw e}}
 const base=await baselineVocabulary(),overrides=await getStored('preview-dictionary-overrides').catch(()=>[]) as Word[];const map=new Map((Array.isArray(overrides)?overrides:[]).map(w=>[w.rank,w]));const rows=base.map(w=>({...w,...map.get(w.rank)})).filter(w=>matchesSearch(term,w.word,w.meaning_ar,w.sense)).sort((a,b)=>searchRank(term,a.word,a.meaning_ar)-searchRank(term,b.word,b.meaning_ar)).slice(0,60).map(w=>({...w,id:String(w.rank)}));return {rows,offline:true}
}
export const readSearchBlocks=()=>rpc<BlockState[]>('student_my_blocked_users_v1')
export const changeSearchBlock=(id:string,block:boolean)=>rpc(block?'student_block_user':'student_unblock_user',{p_user:id})
export function safeMaterialUrl(value:string|null|undefined){try{const u=new URL(value||'');return u.protocol==='https:'&&!u.username&&!u.password?u.href:''}catch{return ''}}
