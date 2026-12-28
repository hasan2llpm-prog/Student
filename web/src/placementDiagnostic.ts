import {levels,type Level} from './placementQuestions.ts'
import {placementBank,type DiagnosticQuestion,type PlacementSkill} from './placementBank.v2.ts'
export type DiagnosticAnswer={id:string;value:string|null}
export type DiagnosticScore={overall_level:Level;grammar_level:Level;vocabulary_level:Level;placement_score:number;correct:number;attempted:number;skills:Record<PlacementSkill,{correct:number;attempted:number}>}
const skills=['grammar','vocabulary','reading','listening','writing'] as const
const byId=new Map(placementBank.map(q=>[q.id,q]))
export const normalizeAnswer=(value:string)=>value.toLowerCase().replace(/[‘’]/g,"'").trim().replace(/\s+/g,' ')
function shuffle<T>(array:T[],random:()=>number){const copy=[...array];for(let i=copy.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]]}return copy}
/** A new balanced form, keeping the previous form's questions out whenever possible. */
export function createDiagnostic(previous:string[]=[],random=Math.random):DiagnosticQuestion[]{
 const used=new Set(previous);const choose=(pool:DiagnosticQuestion[])=>shuffle(pool.filter(q=>!used.has(q.id)),random)[0]??shuffle(pool,random)[0]
 const selected=levels.flatMap(level=>skills.map(skill=>choose(placementBank.filter(q=>q.level===level&&q.skill===skill))))
 const img=placementBank.filter(q=>q.skill==='image')
 selected.splice(5,0,choose(img.filter(q=>q.level==='A1')))
 selected.splice(12,0,choose(img.filter(q=>q.level==='A2')))
 return selected.map(q=>({...q,options:q.options?shuffle(q.options,random):undefined}))
}
export function scoreDiagnostic(answers:DiagnosticAnswer[]):DiagnosticScore{
 if(answers.length!==32||new Set(answers.map(a=>a.id)).size!==32)throw Error('invalid_assessment')
 const scores:Record<PlacementSkill,{correct:number;attempted:number}>={grammar:{correct:0,attempted:0},vocabulary:{correct:0,attempted:0},reading:{correct:0,attempted:0},listening:{correct:0,attempted:0},writing:{correct:0,attempted:0},image:{correct:0,attempted:0}}
 const bands=levels.map(()=>({correct:0,attempted:0,grammar:0,vocabulary:0}))
 const seen=new Map<string,number>()
 let correct=0,attempted=0
 for(const a of answers){
  const q=byId.get(a.id);if(!q||!(a.value===null||typeof a.value==='string')||(a.value?.length??0)>200|| (a.value===null&&q.skill!=='listening'))throw Error('invalid_answer')
  const group=q.level+':'+q.skill;seen.set(group,(seen.get(group)??0)+1)
  if(a.value===null)continue
  const hit=Number(q.accepted.some(v=>normalizeAnswer(v)===normalizeAnswer(a.value!)))
  correct+=hit;attempted++;scores[q.skill].correct+=hit;scores[q.skill].attempted++
  if(q.skill==='image')continue
  const band=bands[levels.indexOf(q.level)]
  band.correct+=hit;band.attempted++;if(q.skill==='grammar')band.grammar+=hit;if(q.skill==='vocabulary')band.vocabulary+=hit
 }
 if(levels.some(level=>skills.some(skill=>seen.get(level+':'+skill)!==1))||seen.get('A1:image')!==1||seen.get('A2:image')!==1)throw Error('invalid_assessment')
 let best=0,grammar=0,vocab=0,open=true,gOpen=true,vOpen=true
 bands.forEach((b,i)=>{if(open&&b.correct>=Math.ceil(b.attempted*.7))best=i;else open=false;if(gOpen&&b.grammar===1)grammar=i;else gOpen=false;if(vOpen&&b.vocabulary===1)vocab=i;else vOpen=false})
 return {overall_level:levels[best],grammar_level:levels[grammar],vocabulary_level:levels[vocab],placement_score:Math.round(correct*100/attempted),correct,attempted,skills:scores}
}
/** An exact word-order transcript comparison, not a clinical/acoustic pronunciation score. */
export function compareSpokenText(expected:string,transcript:string){
 // Recognition may spell a correctly pronounced word in American rather than British English.
 const equivalents:Record<string,string>={favourite:'favorite',practise:'practice',colour:'color',organisation:'organization',organise:'organize',recognise:'recognize',centre:'center',travelling:'traveling'}
 const words=(s:string)=>normalizeAnswer(s).replace(/[^a-z0-9' ]/g,' ').split(/\s+/).filter(Boolean).map(word=>equivalents[word]??word)
 const ref=words(expected),heard=words(transcript)
 const distance=Array.from({length:ref.length+1},(_,i)=>[i,...heard.map((_,j)=>i===0?j+1:0)])
 for(let i=1;i<=ref.length;i++)for(let j=1;j<=heard.length;j++)distance[i][j]=Math.min(distance[i-1][j]+1,distance[i][j-1]+1,distance[i-1][j-1]+Number(ref[i-1]!==heard[j-1]))
 return Math.max(0,Math.round((1-distance[ref.length][heard.length]/Math.max(1,ref.length))*100))
}
export const writingPrompts=[
 'Describe a typical day at school or university. Include one thing you enjoy and one thing you would change.',
 'Write an email to a friend who missed class. Explain what happened, give advice, and offer help.',
 'Describe a difficulty you faced while learning English. Explain what happened and what you learned.',
 'Explain whether technology makes learning easier. Give your opinion, a reason, and an example.',
]
export const speakingPrompts=[
 ['I usually study English in the evening.','Although the journey was tiring, we enjoyed the experience.'],
 ['My favourite subject is English.','The most effective way to learn is to practise regularly.'],
 ['I take the bus to university every morning.','It is important to consider different perspectives before reaching a conclusion.'],
 ['I borrowed a book from the library.','The benefits of education extend beyond individual achievement.']
]
/** Observable mechanical signals only; no grammar, coherence or semantic claims.
 * Unknown words are not treated as misspellings. No writing leaves the device. */
export function writingFeedback(text:string){
 const tokens=text.match(/[A-Za-z]+(?:['’][A-Za-z]+)*/g)??[]
 const sentences=text.split(/[.!?]+/).map(v=>v.trim()).filter(Boolean)
 const repeats=tokens.filter((w,i)=>i>0&&w.toLowerCase()===tokens[i-1].toLowerCase())
 const spellings:Record<string,string>={becuase:'because',recieve:'receive',freind:'friend',enviroment:'environment',seperate:'separate',definately:'definitely',untill:'until',grammer:'grammar',writting:'writing',comming:'coming',neccessary:'necessary'}
 const corrections=[...new Set(tokens.map(x=>x.toLowerCase()).filter(x=>spellings[x]))].map(x=>x+' → '+spellings[x])
 if(/\bi\b/.test(text))corrections.push('i → I')
 return {words:tokens.length,sentences:sentences.length,terminal:/[.!?]["')\s]*$/.test(text),lowercaseStarts:sentences.filter(x=>/^[a-z]/.test(x)).length,repeats:[...new Set(repeats.map(x=>x.toLowerCase()))],corrections}
}
export const writingChecklist=[
 ['وصفت يوماً دراسياً اعتيادياً','ذكرت شيئاً تستمتع به','ذكرت شيئاً تريد تغييره'],
 ['أوضحت ما حدث في الصف','قدمت نصيحة','عرضت المساعدة'],
 ['وصفت صعوبة واجهتها','أوضحت ما حدث','ذكرت ما تعلمته'],
 ['ذكرت رأيك','قدمت سبباً','قدمت مثالاً'],
]
