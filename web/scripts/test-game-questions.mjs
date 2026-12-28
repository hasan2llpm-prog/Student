import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {generateQuestions,generateLevelQuestions} from '../src/gameQuestions.ts'
import {placementQuestions,scorePlacement,levels,levelDistance} from '../src/placementQuestions.ts'
const dictionary=JSON.parse(readFileSync(new URL('../public/chat-dictionary.json',import.meta.url),'utf8'))
const modes=['guess','duel','context','listen','odd','wheel','truefalse']
const wordSet=new Set(dictionary.map(w=>w.word))
let seed=37
Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
for(let round=0;round<20;round++)for(const mode of modes){
 const questions=generateQuestions(mode,dictionary,10)
 assert.equal(questions.length,10,mode+' insufficient questions')
 assert.equal(new Set(questions.map(q=>q.word)).size,10,mode+' repeated question')
 for(const q of questions){
  assert(wordSet.has(q.word),mode+' dictionary membership')
  assert(q.meaning.length>0&&q.prompt.length>0&&q.seconds>0)
  if(q.kind==='letters'){
   assert.equal(q.options.length,0)
   assert.equal(q.correct,0)
   assert.equal([...q.letters].sort().join(''),q.word.toLowerCase().split('').sort().join(''))
   if(mode==='wheel')assert(q.word.length===5||q.word.length===6)
  }else if(q.kind==='truefalse'){
   assert.deepEqual(q.options,['صح','خطأ'])
   assert.equal(q.seconds,4)
   assert.equal(q.prompt===q.word+' = '+q.meaning,q.correct===0)
  }else {
   assert.equal(q.options.length,4)
   assert.equal(new Set(q.options).size,4)
   assert.equal(q.options[q.correct],q.word)
   assert(q.options.every(w=>wordSet.has(w)))
  }
 }
}
assert.deepEqual(generateQuestions('guess',dictionary,0),[])
assert.deepEqual(generateQuestions('context',[],10),[])
console.log('Game questions validated: 1,400 questions across seven modes.')

// Placement and adaptive exercise regression, including C2's C1 vocabulary ceiling.
const answers=placementQuestions.map(q=>q.correct)
assert.equal(scorePlacement(answers).overall_level,'C2')
assert.equal(scorePlacement(answers.map(x=>(x+1)%4)).overall_level,'A1')
assert.throws(()=>scorePlacement([0,1]))
for(let i=1;i<6;i++)assert.equal(scorePlacement(answers.map((x,j)=>j<i*3?x:(x+1)%4)).overall_level,levels[i-1])
for(const level of levels)for(const mode of modes){
 const qs=generateLevelQuestions(mode,dictionary,level,10)
 assert.equal(qs.length,10,level+' '+mode)
 assert.equal(new Set(qs.map(q=>q.word)).size,10)
 assert(qs.every(q=>dictionary.some(w=>w.word===q.word&&levelDistance(w.level,level)===0)),level+' '+mode+' unexpected answer difficulty')
}
console.log('Placement & adaptive games validated: 42 level/mode combinations.')
