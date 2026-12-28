import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {generateLevelQuestions} from '../src/gameQuestions.ts'
import {createListenGuessDeck} from '../src/listenGuess.ts'
import {readGameHistory,rememberGameWords} from '../src/gameHistory.ts'
const words=JSON.parse(readFileSync(new URL('../public/chat-dictionary.json',import.meta.url),'utf8'))
const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}
for(const mode of ['guess','duel','context','listen','odd','wheel','truefalse']){
 const seen=new Set()
 let previous=new Set();
 for(let round=0;round<4;round++){
  const h=readGameHistory('a',mode,'A1'),qs=generateLevelQuestions(mode,words,'A1',10,h)
  assert.equal(qs.length,10,mode)
  const repeat=qs.filter(q=>seen.has(q.word)).length;
  if(round<2)assert.equal(repeat,0,mode);else assert.equal(repeat,6,mode+' review ratio');
  for(const q of qs){assert(!previous.has(q.word),mode+' immediately repeats '+q.word);seen.add(q.word)};previous=new Set(qs.map(q=>q.word));
  rememberGameWords('a',mode,'A1',qs.map(q=>q.word))
 }
 assert.deepEqual(readGameHistory('b',mode,'A1'),{})
}
const h={}
for(let i=0;i<5;i++) h[createListenGuessDeck(words,'A1',()=>0.5,h).next().word]=Date.now()+i
assert.equal(Object.keys(h).length,5)
console.log('PASS: repeated app entries select different words; account history isolated; listening deck resumes.')

const yesterday=Date.now()-86400000;const first=generateLevelQuestions('duel',words,'A1',10);const review=Object.fromEntries(first.map(q=>[q.word,yesterday]));const tomorrow=generateLevelQuestions('duel',words,'A1',10,review);assert.equal(tomorrow.filter(q=>q.word in review).length,6);console.log('PASS daily review even after a single prior round')
