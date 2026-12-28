// Original Student placement questions, expanded with vocabulary checks.
// This short assessment is indicative, not a certified CEFR examination.
export const levels=['A1','A2','B1','B2','C1','C2'] as const
export type Level=typeof levels[number]
type Question={prompt:string;options:string[];correct:number}
export const placementQuestions:Question[]=[
 {prompt:'I ___ a student.',options:['am','is','are','be'],correct:0},
 {prompt:'She ___ English every day.',options:['study','studies','studying','studied'],correct:1},
 {prompt:'The opposite of “hot” is ___.',options:['tall','small','cold','fast'],correct:2},
 {prompt:'Yesterday we ___ to the library.',options:['go','went','gone','going'],correct:1},
 {prompt:'I have lived here ___ 2020.',options:['for','since','from','at'],correct:1},
 {prompt:'To take something and return it later means to ___.',options:['break','borrow','forget','sell'],correct:1},
 {prompt:'If I had more time, I ___ more.',options:['read','will read','would read','am reading'],correct:2},
 {prompt:'He told me he ___ tired the previous day.',options:['is','was','will be','be'],correct:1},
 {prompt:'I cannot ___ to buy a new laptop; it costs too much.',options:['afford','announce','depend','describe'],correct:0},
 {prompt:'The report ___ before the meeting started.',options:['completed','had been completed','has completed','was completing'],correct:1},
 {prompt:'By next June, she ___ her course.',options:['finished','has finished','will have finished','finishes'],correct:2},
 {prompt:'To give a good reason for a decision is to ___ it.',options:['ignore','justify','consume','replace'],correct:1},
 {prompt:'Hardly ___ the room when the phone rang.',options:['I left','had I left','I had left','did I leave'],correct:1},
 {prompt:'Not only ___ the error, but she also corrected it.',options:['she noticed','did she notice','she did notice','noticed she'],correct:1},
 {prompt:'Her argument was both nuanced and ___.',options:['compelling','compel','compelledly','compulsion'],correct:0},
 {prompt:'Were it not for their support, we ___ unable to continue.',options:['will be','would be','have been','are'],correct:1},
 {prompt:'The proposal, ___ attractive at first glance, is fundamentally flawed.',options:['despite','however','though','because of'],correct:2},
 {prompt:'An answer that is deliberately unclear and open to different interpretations is ___.',options:['equivocal','explicit','unanimous','inevitable'],correct:0}
]
export function scorePlacement(answers:number[]){if(answers.length!==placementQuestions.length||answers.some(a=>!Number.isInteger(a)||a<0||a>3))throw Error('invalid_answers');let band=0,grammar=0,vocabulary=0,total=0,open=true,gOpen=true,vOpen=true;for(let i=0;i<6;i++){const a=answers.slice(i*3,i*3+3).map((v,j)=>Number(v===placementQuestions[i*3+j].correct));total+=a.reduce((s,v)=>s+v,0);if(open&&a[0]+a[1]+a[2]>=2)band=i;else open=false;if(gOpen&&a[0]+a[1]>=1)grammar=i;else gOpen=false;if(vOpen&&a[2]===1)vocabulary=i;else vOpen=false}return {overall_level:levels[band],grammar_level:levels[grammar],vocabulary_level:levels[vocabulary],placement_score:Math.round(total/18*100),correct:total}}
export function levelRank(value?:string|null){const l=(value||'').toUpperCase();return l==='B2/C1'?4.5:Math.max(1,levels.indexOf(l as Level)+1)}
export function levelDistance(word:string,level:Level){return Math.abs(Math.min(5,levelRank(level))-Math.min(5,levelRank(word)))}
