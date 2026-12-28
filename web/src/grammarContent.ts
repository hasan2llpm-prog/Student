import {matchesSearch} from './searchText'

export type GrammarLesson={
 id:string;topicKey:string;titleEn:string;titleAr:string;lessonTitleEn:string;lessonTitleAr:string;
 level:string;explanationEn:string;explanationAr:string;form:string;uses:string[];
 examples:{en:string;ar:string}[];commonMistakes:string[];question:string;options:string[];correctIndex:number;keywords:string[]
}
export type GrammarTopic={key:string;titleEn:string;titleAr:string;level:string;lessons:GrammarLesson[]}
export type GrammarCatalog={lessons:GrammarLesson[];topics:GrammarTopic[]}
export function grammarCatalog(rows:GrammarLesson[]):GrammarCatalog{
 if(rows.length!==300||new Set(rows.map(r=>r.id)).size!==300||rows.some(r=>!/^grammar_\d{3}$/.test(r.id)||!r.topicKey||!r.titleEn||!r.titleAr||!r.explanationEn||!r.explanationAr||!r.form||!r.question||!r.options?.[r.correctIndex]||new Set(r.options).size!==4||!r.examples?.length))throw Error('incomplete_grammar_catalog')
 const groups=new Map<string,GrammarTopic>()
 for(const lesson of rows){
  let topic=groups.get(lesson.topicKey)
  if(!topic){topic={key:lesson.topicKey,titleEn:lesson.titleEn,titleAr:lesson.titleAr,level:lesson.level,lessons:[]};groups.set(topic.key,topic)}
  topic.lessons.push(lesson)
 }
 const topics=Array.from(groups.values())
 if(topics.length!==60||topics.some(t=>t.lessons.length!==5))throw Error('incomplete_grammar_topics')
 return {lessons:rows,topics}
}
let pending:Promise<GrammarCatalog>|null=null
export function loadGrammar(){
 // All six small source-data assets ship locally inside the signed bundle;
 // they are served by the device WebView even with no internet.
 pending??=Promise.all(Array.from({length:6},(_,i)=>fetch('/grammar/lessons-'+(i+1)+'.json').then(r=>{
  if(!r.ok)throw Error('grammar_asset_unavailable');return r.json() as Promise<GrammarLesson[]>
 }))).then(parts=>grammarCatalog(parts.flat())).catch(e=>{pending=null;throw e})
 return pending
}
export function filterGrammar(topics:GrammarTopic[],query:string){
 return topics.filter(t=>matchesSearch(query,t.titleEn,t.titleAr,t.level)||t.lessons.some(l=>matchesSearch(query,l.lessonTitleEn,l.lessonTitleAr,...l.keywords)))
}
export function grammarUnit(catalog:GrammarCatalog,sequence:number){
 // The original first 20 three-rule units used distinct topics in this order.
 // Reuse the same 100-unit progress pointer; subsequent passes expose each
 // of the other four original detailed lessons instead of repeating an overview.
 if(!Number.isInteger(sequence)||sequence<0||sequence>=100)return []
 const start=(sequence%20)*3,part=Math.floor(sequence/20)
 return catalog.topics.slice(start,start+3).map(t=>t.lessons[part])
}
export function grammarOptions(lesson:GrammarLesson){
 const shift=Number(lesson.id.slice(-3))%lesson.options.length
 // Keep the source options and answer intact, but rotate their display
 // order: the original file stores the right choice first on every lesson.
 return lesson.options.map((_,i)=>{const index=(i+shift)%lesson.options.length;return {index,text:lesson.options[index]}})
}
