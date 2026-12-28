export type WordFeedback={expected:string;heard?:string;status:'matched'|'missing'|'changed'|'extra'}
const equivalents:Record<string,string>={favourite:'favorite',practise:'practice',colour:'color',organisation:'organization',organise:'organize',recognise:'recognize',centre:'center',travelling:'traveling'}
const tokens=(s:string)=>(s.replace(/[‘’]/g,"'").match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g)??[]).slice(0,128).map(display=>({display,key:equivalents[display.toLowerCase()]??display.toLowerCase()}))
/** Alignment of actual recognized words, not direct evidence of phoneme accuracy. */
export function alignRecognizedWords(expected:string,heard:string){
 const a=tokens(expected),b=tokens(heard),d=Array.from({length:a.length+1},(_,i)=>Array.from({length:b.length+1},(_,j)=>i===0?j:j===0?i:0))
 for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)d[i][j]=Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+Number(a[i-1].key!==b[j-1].key))
 const words:WordFeedback[]=[];let i=a.length,j=b.length
 while(i||j){
  if(i&&j&&a[i-1].key===b[j-1].key&&d[i][j]===d[i-1][j-1]){words.push({expected:a[--i].display,heard:b[--j].display,status:'matched'});continue}
  if(i&&d[i][j]===d[i-1][j]+1){words.push({expected:a[--i].display,status:'missing'});continue}
  if(j&&d[i][j]===d[i][j-1]+1){words.push({expected:'',heard:b[--j].display,status:'extra'});continue}
  words.push({expected:a[--i].display,heard:b[--j].display,status:'changed'})
 }
 words.reverse();const matched=words.filter(w=>w.status==='matched').length
 return {words,matched,total:a.length,missing:words.filter(w=>w.status==='missing').length,changed:words.filter(w=>w.status==='changed').length,extras:words.filter(w=>w.status==='extra').length,score:a.length?Math.max(0,Math.round((1-d[a.length][b.length]/a.length)*100)):0}
}
