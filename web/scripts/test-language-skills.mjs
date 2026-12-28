import assert from 'node:assert/strict'
import {readingForSequence,listeningForSequence,writingForSequence,speakingForSequence,writingFeedback} from '../src/languageSkillsContent.ts'
const selectors=[readingForSequence,listeningForSequence,writingForSequence,speakingForSequence]
for(const f of selectors){
 const items=Array.from({length:250},(_,i)=>f(i))
 assert.equal(new Set(items.map(i=>i.id)).size,250)
 for(const level of ['A1','A2','B1','B2','C1'])assert.equal(items.filter(i=>i.level===level).length,50)
 for(const item of items){
  assert.ok(item.id);assert.ok(item.title)
  assert(!JSON.stringify(item).includes('${'))
  for(const q of item.questions??(item.question?[item.question]:[])){assert.equal(new Set(q.options).size,4);assert(q.options[q.correctIndex])}
 }
 assert.deepEqual(f(250),f(0))
}
assert.equal(readingForSequence(3).id,'read_0_b2')
assert.equal(listeningForSequence(0).id,'listen_job_a2')
assert.equal(writingForSequence(0).id,'write_market_b1')
assert.equal(speakingForSequence(0).id,'speak_clinic_b2')
assert.equal(readingForSequence(0).questions[0].options[readingForSequence(0).questions[0].correctIndex],'home')
assert.equal(writingFeedback('I study English. I write daily!',6).adequate,true)
console.log('PASS 1000 original unique lesson IDs, exact sequence mapping and level counts, answer rotations and writing feedback')
