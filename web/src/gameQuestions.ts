// The game engine consumes the same local dictionary as the vocabulary screen.
// Context sentences and semantic groups below are original learning exercises,
// not examples extracted from an Oxford edition.
import type {Word} from './vocabularyCache'
import {levelDistance,type Level} from './placementQuestions.ts'
import {compareHistory,spacedGameHistory,type GameHistory} from './gameHistory.ts'

export type GameMode='guess'|'duel'|'context'|'listen'|'odd'|'wheel'|'truefalse'
export type GameQuestion={prompt:string;options:string[];correct:number;word:string;meaning:string;kind:'choice'|'letters'|'truefalse';letters?:string[];hint?:string;seconds:number}

type ContextItem={word:string;sentence:string;wrong:string[]}
const contextItems:ContextItem[]=[
 {word:'apple',sentence:'She picked a red ___ from the tree.',wrong:['chair','pencil','engine']},
 {word:'airport',sentence:'We arrived at the ___ two hours before our flight.',wrong:['kitchen','forest','classroom']},
 {word:'library',sentence:'I borrowed three books from the ___.',wrong:['hospital','airport','beach']},
 {word:'doctor',sentence:'The ___ examined the patient and wrote a prescription.',wrong:['farmer','pilot','painter']},
 {word:'winter',sentence:'Snow often falls during the ___.',wrong:['minute','breakfast','lesson']},
 {word:'umbrella',sentence:'Take an ___ so you can stay dry in the rain.',wrong:['envelope','egg','engine']},
 {word:'thirsty',sentence:'After running in the heat, I was ___ and needed water.',wrong:['empty','political','wooden']},
 {word:'hungry',sentence:'He had not eaten all day, so he was very ___.',wrong:['round','wooden','electronic']},
 {word:'bus',sentence:'The students waited at the ___ stop.',wrong:['fork','door','shirt']},
 {word:'breakfast',sentence:'We usually eat eggs and bread for ___ before school.',wrong:['homework','traffic','medicine']},
 {word:'borrow',sentence:'May I ___ your pen? I will return it after class.',wrong:['destroy','forget','burn']},
 {word:'return',sentence:'Please ___ the borrowed book when you finish reading it.',wrong:['throw','paint','cook']},
 {word:'remember',sentence:'Write down the address so you can ___ it later.',wrong:['melt','boil','cut']},
 {word:'listen',sentence:'Please ___ carefully to what the teacher is saying.',wrong:['taste','smell','lift']},
 {word:'swim',sentence:'The children learned to ___ in a swimming pool.',wrong:['cook','write','drive']},
 {word:'sleep',sentence:'I need to ___ for eight hours every night.',wrong:['print','wash','build']},
 {word:'boil',sentence:'Heat the water until it begins to ___.',wrong:['drive','read','borrow']},
 {word:'bake',sentence:'We will ___ a cake in the oven.',wrong:['swim','listen','translate']},
 {word:'translate',sentence:'Can you ___ this English sentence into Arabic?',wrong:['bake','wash','fold']},
 {word:'teacher',sentence:'The ___ explained the grammar rule to the class.',wrong:['engine','mountain','bottle']},
 {word:'ticket',sentence:'You need a ___ to enter the cinema.',wrong:['sofa','mirror','spoon']},
 {word:'recipe',sentence:'The ___ explains which ingredients to use and how to cook the meal.',wrong:['passport','blanket','pencil']},
 {word:'passport',sentence:'Show your ___ when you reach the international border.',wrong:['knife','pillow','soap']},
 {word:'camera',sentence:'She took a photograph with her ___.',wrong:['wallet','fork','blanket']},
 {word:'clock',sentence:'The wall ___ shows that it is eight o’clock.',wrong:['carpet','cup','coat']},
 {word:'dictionary',sentence:'A ___ tells you the meanings of unfamiliar words.',wrong:['bicycle','helmet','refrigerator']},
 {word:'gloves',sentence:'Wear warm ___ to protect your hands from the cold.',wrong:['bottles','pencils','lamps']},
 {word:'shoes',sentence:'Take off your muddy ___ before walking on the carpet.',wrong:['books','spoons','letters']},
 {word:'empty',sentence:'There is nothing inside the box; it is completely ___.',wrong:['hungry','famous','friendly']},
 {word:'silent',sentence:'Nobody spoke, and the room was completely ___.',wrong:['thirsty','expensive','salty']},
 {word:'dangerous',sentence:'Walking on the highway at night can be ___.',wrong:['wooden','delicious','square']},
 {word:'delicious',sentence:'The soup tasted ___. Everybody asked for another bowl.',wrong:['wooden','silent','political']},
 {word:'expensive',sentence:'The phone costs a thousand dollars; it is very ___.',wrong:['thirsty','silent','salty']},
 {word:'repair',sentence:'The mechanic will ___ the broken car.',wrong:['drink','translate','swim']},
 {word:'pollution',sentence:'Smoke from factories contributes to air ___.',wrong:['breakfast','furniture','grammar']},
 {word:'patient',sentence:'The nurse gave medicine to the ___ in the hospital bed.',wrong:['bicycle','pencil','mountain']},
 {word:'temperature',sentence:'A thermometer measures the ___.',wrong:['passport','furniture','history']},
 {word:'medicine',sentence:'The pharmacist gave me the prescribed ___.',wrong:['carpet','window','engine']},
 {word:'volunteer',sentence:'She decided to ___ at a charity without receiving payment.',wrong:['boil','melt','rain']},
 {word:'celebrate',sentence:'They gathered to ___ their graduation.',wrong:['freeze','boil','wash']},
 {word:'protect',sentence:'A helmet helps to ___ your head from injury.',wrong:['taste','print','borrow']},
 {word:'improve',sentence:'Regular practice can ___ your English skills.',wrong:['boil','melt','swim']},
 {word:'journey',sentence:'The long ___ across the country lasted two days.',wrong:['spoon','shelf','sentence']},
 {word:'island',sentence:'An ___ is a piece of land surrounded by water.',wrong:['airport','envelope','hospital']},
 {word:'desert',sentence:'The ___ is a very dry place with little rain.',wrong:['classroom','kitchen','theatre']},
 {word:'mountain',sentence:'The climbers reached the top of the ___.',wrong:['mirror','wallet','pencil']},
 {word:'river',sentence:'The ___ flows from the mountains towards the sea.',wrong:['book','chair','shirt']},
 {word:'bridge',sentence:'The ___ carries vehicles across the river.',wrong:['spoon','wallet','mirror']},
 {word:'piano',sentence:'She played a melody on the ___.',wrong:['passport','bottle','helmet']},
 {word:'guitar',sentence:'He strummed the strings of his ___.',wrong:['mirror','sofa','wallet']},
 {word:'hospital',sentence:'The ambulance took the injured person to the ___.',wrong:['cinema','restaurant','playground']},
 {word:'envelope',sentence:'Put the letter inside the ___ before mailing it.',wrong:['engine','helmet','refrigerator']},
 {word:'bicycle',sentence:'He rode his ___ to school, pedalling all the way.',wrong:['blanket','camera','knife']},
 {word:'wallet',sentence:'He keeps his money and bank cards in his ___.',wrong:['pillow','window','engine']},
 {word:'recycle',sentence:'We should ___ used paper rather than throw it away.',wrong:['swim','bake','listen']},
 {word:'advice',sentence:'The teacher gave us useful ___ about studying for exams.',wrong:['furniture','weather','traffic']},
 {word:'history',sentence:'In ___ class, we study events from the past.',wrong:['breakfast','furniture','telephone']},
 {word:'exercise',sentence:'Regular physical ___ keeps your body healthy.',wrong:['passport','envelope','furniture']},
 {word:'appointment',sentence:'I have a dental ___ at nine tomorrow morning.',wrong:['umbrella','forest','passport']},
 {"word":"afford","sentence":"I cannot ___ to buy the apartment on my current salary.","wrong":["announce","survive","investigate"]},
 {"word":"announce","sentence":"The head teacher will ___ the exam results tomorrow.","wrong":["afford","survive","revise"]},
 {"word":"confirm","sentence":"Please ___ your reservation before Friday.","wrong":["survive","afford","participate"]},
 {"word":"encourage","sentence":"Good teachers ___ their students to ask questions.","wrong":["confirm","consume","revise"]},
 {"word":"occur","sentence":"Earthquakes can ___ without warning.","wrong":["encourage","confirm","analyse"]},
 {"word":"remind","sentence":"Could you ___ me to bring my passport tomorrow?","wrong":["consume","survive","determine"]},
 {"word":"require","sentence":"Some courses ___ students to pass an entrance examination.","wrong":["announce","occur","explore"]},
 {"word":"survive","sentence":"Many plants cannot ___ without water.","wrong":["confirm","announce","analyse"]},
 {"word":"analyse","sentence":"The researchers will ___ the data before drawing conclusions.","wrong":["afford","consume","remind"]},
 {"word":"determine","sentence":"The test helps doctors ___ the cause of the illness.","wrong":["afford","promote","consume"]},
 {"word":"investigate","sentence":"The police will ___ the theft.","wrong":["afford","encourage","occur"]},
 {"word":"revise","sentence":"Before the examination, students should ___ their notes.","wrong":["occur","survive","consume"]},
 {"word":"assess","sentence":"Before approving the plan, the team must ___ the risks.","wrong":["cope","decline","distribute"]},
 {"word":"clarify","sentence":"Could you ___ what you meant by that statement?","wrong":["consume","obtain","eliminate"]},
 {"word":"contribute","sentence":"Every participant is expected to ___ something to the discussion.","wrong":["decline","distinguish","obtain"]},
 {"word":"demonstrate","sentence":"The experiment will ___ how the new process works.","wrong":["cope","negotiate","retain"]},
 {"word":"distinguish","sentence":"It is sometimes difficult to ___ between fact and opinion.","wrong":["distribute","obtain","decline"]},
 {"word":"eliminate","sentence":"We must ___ unnecessary costs from the budget.","wrong":["interpret","negotiate","cope"]},
 {"word":"evaluate","sentence":"The committee will ___ the effectiveness of the programme.","wrong":["distribute","retain","decline"]},
 {"word":"implement","sentence":"The government plans to ___ the new policy next year.","wrong":["cope","distinguish","obtain"]},
 {"word":"interpret","sentence":"The translator must ___ the speaker’s meaning accurately.","wrong":["decline","distribute","retain"]},
 {"word":"justify","sentence":"The manager must ___ the extra expenditure with evidence.","wrong":["cope","consume","decline"]},
 {"word":"negotiate","sentence":"The two sides will ___ the terms of the contract.","wrong":["eliminate","interpret","distinguish"]},
 {"word":"resolve","sentence":"They need to ___ the disagreement through discussion.","wrong":["distribute","cope","retain"]},
 {"word":"abolish","sentence":"The parliament voted to ___ the outdated law completely.","wrong":["cultivate","retrieve","evoke"]},
 {"word":"allocate","sentence":"The committee will ___ additional funding to rural schools.","wrong":["concede","conceal","evoke"]},
 {"word":"articulate","sentence":"She could ___ her concerns clearly and precisely.","wrong":["abolish","retrieve","consolidate"]},
 {"word":"conceal","sentence":"The company tried to ___ evidence of its misconduct.","wrong":["cultivate","evoke","allocate"]},
 {"word":"concede","sentence":"After seeing the evidence, he had to ___ that he was mistaken.","wrong":["cultivate","abolish","retrieve"]},
 {"word":"consolidate","sentence":"The merger will ___ the two departments into a single unit.","wrong":["evoke","concede","conceal"]},
 {"word":"deteriorate","sentence":"Without maintenance, the condition of the bridge will ___.","wrong":["allocate","retrieve","articulate"]},
 {"word":"disclose","sentence":"The lawyer must ___ any conflict of interest.","wrong":["cultivate","evoke","consolidate"]},
 {"word":"enact","sentence":"The legislature intends to ___ a new law.","wrong":["evoke","cultivate","retrieve"]},
 {"word":"foster","sentence":"The programme aims to ___ cooperation among young researchers.","wrong":["retrieve","concede","abolish"]},
 {"word":"undermine","sentence":"Repeated dishonesty can ___ public trust in an institution.","wrong":["retrieve","concede","allocate"]},
 {"word":"verify","sentence":"The editor must ___ the accuracy of every source.","wrong":["cultivate","evoke","abolish"]},
 {"word":"rain","sentence":"Carry an umbrella because it may ___ this afternoon.","wrong":["sleep","read","smile"]},
 {"word":"candle","sentence":"We lit a ___ when the electricity went off.","wrong":["chair","plate","carpet"]},
 {"word":"mirror","sentence":"She looked at her reflection in the ___.","wrong":["basket","blanket","spoon"]},
 {"word":"salt","sentence":"The soup tastes too sweet; add a little ___.","wrong":["paper","plastic","cloth"]},
 {"word":"knife","sentence":"Cut the bread with a sharp ___.","wrong":["cup","chair","clock"]},
 {"word":"garden","sentence":"They grow tomatoes and flowers in the ___.","wrong":["bathroom","airport","office"]},
 {"word":"ceiling","sentence":"The lamp hangs from the ___ above our heads.","wrong":["road","river","door"]},
 {"word":"roof","sentence":"The ___ keeps rain from entering the house from above.","wrong":["floor","desk","window"]},
 {"word":"dentist","sentence":"A ___ treats problems with teeth and gums.","wrong":["pilot","farmer","driver"]},
 {"word":"mechanic","sentence":"A ___ repairs cars and engines.","wrong":["nurse","cook","painter"]},
 {"word":"breathe","sentence":"You need to ___ air to stay alive.","wrong":["write","paint","read"]},
 {"word":"freeze","sentence":"Water will ___ at zero degrees Celsius.","wrong":["boil","burn","melt"]},
 {"word":"melt","sentence":"Ice starts to ___ when it becomes warm.","wrong":["freeze","print","swim"]},
 {"word":"whisper","sentence":"Please ___ so that the sleeping child does not wake up.","wrong":["shout","sing","scream"]},
 {"word":"apologize","sentence":"You should ___ for hurting your friend's feelings.","wrong":["celebrate","swim","boil"]},
 {"word":"measure","sentence":"Use a ruler to ___ the length of the pencil.","wrong":["taste","whisper","bake"]},
 {"word":"pour","sentence":"Please ___ the juice into the glass.","wrong":["fold","print","climb"]},
 {"word":"fold","sentence":"Please ___ the piece of paper in half.","wrong":["boil","swim","taste"]},
 {"word":"stir","sentence":"___ the soup with a spoon while it cooks.","wrong":["climb","fold","print"]},
 {"word":"sweep","sentence":"Use a broom to ___ the kitchen floor.","wrong":["boil","swim","taste"]},
 {"word":"evacuate","sentence":"Firefighters told residents to ___ the burning building.","wrong":["decorate","paint","construct"]},
 {"word":"preserve","sentence":"The museum works to ___ ancient objects for future generations.","wrong":["destroy","translate","boil"]},
 {"word":"diagnose","sentence":"The specialist ran tests to ___ the disease.","wrong":["celebrate","borrow","decorate"]},
 {"word":"forecast","sentence":"Meteorologists ___ tomorrow's weather.","wrong":["assemble","whisper","repair"]},
 {"word":"compensate","sentence":"The company agreed to ___ customers for their financial loss.","wrong":["decorate","boil","translate"]},
 {"word":"suspend","sentence":"The school may ___ classes during a severe storm.","wrong":["boil","paint","swim"]},
 {"word":"dissolve","sentence":"Stir the sugar in hot water until it begins to ___.","wrong":["freeze","climb","write"]},
 {"word":"accelerate","sentence":"Press the pedal to ___ the car.","wrong":["fold","bake","whisper"]},
 {"word":"civilian","sentence":"A person who is not a member of the armed forces is a ___.","wrong":["soldier","general","captain"]},
 {"word":"transparent","sentence":"Glass is usually ___, so you can see through it.","wrong":["hungry","noisy","heavy"]},
 {"word":"annual","sentence":"An ___ meeting takes place once every year.","wrong":["empty","silent","wooden"]}
]

const semanticGroups:readonly string[][]=[
 ['apple','banana','orange','lemon','pear','grape','peach','pineapple'],
 ['car','bus','train','bicycle','truck','motorcycle','van'],
 ['shirt','coat','jacket','trousers','skirt','dress','sweater'],
 ['spoon','knife','fork','plate','cup','bowl'],
 ['cat','dog','horse','cow','sheep','rabbit','goat'],
 ['lion','tiger','bear','elephant','wolf','monkey'],
 ['red','green','blue','yellow','purple','pink','brown'],
 ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'],
 ['January','February','March','April','May','June','July','August','September','October','November','December'],
 ['spring','summer','autumn','winter'],
 ['football','tennis','basketball','volleyball','golf','hockey'],
 ['piano','guitar','violin','drum','trumpet','flute'],
 ['doctor','nurse','dentist','surgeon','pharmacist'],
 ['hospital','clinic','pharmacy'],
 ['kitchen','bedroom','bathroom','living room','dining room'],
 ['arm','leg','hand','foot','finger','toe','shoulder'],
 ['eye','ear','nose','mouth','tongue','tooth'],
 ['rain','snow','wind','fog','storm','thunder'],
 ['river','sea','ocean','lake','stream'],
 ['mountain','hill','valley','desert','forest'],
 ['bread','rice','pasta','cheese','butter','yoghurt'],
 ['water','milk','juice','tea','coffee'],
 ['chair','table','sofa','bed','desk','wardrobe'],
 ['hammer','screwdriver','saw','drill','spanner'],
 ['train','plane','ship','boat','car','bus'],
 ['pencil','pen','eraser','ruler'],
 ['gold','silver','copper','iron'],
 ['morning','afternoon','evening','night'],
 ['north','south','east','west'],
 ['happy','sad','angry','afraid','excited','nervous'],
 ["treaty","alliance","coalition","delegation"],
 ["legislation","amendment","referendum","ballot"],
 ["verdict","prosecution","conviction","testimony"],
 ["integrity","accountability","transparency","credibility"],
 ["reliability","validity","precision","consistency"],
 ["grief","guilt","compassion","affection"],
 ["loyalty","dedication","integrity"],
 ["choir","orchestra","opera","ballet"],
 ["contract","regulation","resolution","motion"],
 ["committee","panel","council","commission"],
 ["oxygen","carbon","protein","hydrogen"],
 ["bacteria","gene","species","evolution"],
 ["drought","flood","earthquake","storm"],
 ["anxiety","pride","regret","shame"],
 ["election","campaign","debate","vote"],
 ["judge","court","witness","jury"],
 ["literature","poetry","narrative","fiction"],
 ["sculpture","portrait","exhibition","sketch"],
 ["accountant","analyst","investor","shareholder"]
]
const definitions:Record<string,string>={
 apple:'A round fruit, often red or green.',airport:'A place where aircraft take off and land.',library:'A place where people can read or borrow books.',doctor:'A person trained to treat sick or injured people.',umbrella:'An object held above the head to protect against rain.',dictionary:'A book or resource that explains the meanings of words.',bicycle:'A vehicle with two wheels that you move by pedalling.',camera:'A device used to take photographs.',wallet:'A small case for carrying money and cards.',bridge:'A structure that allows people to cross a river or road.',island:'A piece of land surrounded by water.',desert:'A large, very dry area with little rain.',river:'A natural stream of water flowing towards the sea or a lake.',mountain:'A very high natural area of land.',thirsty:'Feeling that you need to drink.',hungry:'Feeling that you need to eat.',silent:'Making no sound.',empty:'Containing nothing.',repair:'To fix something that is broken.',borrow:'To take something for a short time and return it later.',celebrate:'To do something special because of a happy event.',protect:'To keep someone or something safe from harm.',pollution:'Damage to air, water or land caused by harmful substances.',temperature:'A measure of how hot or cold something is.',recipe:'A set of instructions for preparing food.',passport:'An official document used when travelling internationally.',envelope:'A paper container for a letter.',guitar:'A musical instrument with strings, usually played by hand.',piano:'A musical instrument with black and white keys.',winter:'The coldest season of the year.',breakfast:'The first meal of the day.',journey:'An act of travelling from one place to another.',advice:'An opinion or suggestion about what someone should do.',medicine:'A substance taken to treat an illness.',appointment:'An arrangement to meet someone at a particular time.'
}

const concrete=new Set(['apple','dog','cat','bird','house','car','table','chair','tree','book','phone','bicycle','airport','library','umbrella','camera','wallet','bridge','island','mountain','river','piano','guitar','passport','envelope','bread','banana','orange','lemon','horse','sheep','train','bus','boat','shoe','shirt','clock','pen','pencil','cup','bottle','flower','football','desk','fish','hat','door','window','bed','spoon','fork','ball'])
const key=(s:string)=>s.trim().toLowerCase().normalize('NFKC')
const lexical=(s:string)=>/^[a-z]+(?:[-'][a-z]+)*$/i.test(s)
const arabic=(s:string)=>s.normalize('NFKC').replace(/[\u064B-\u065F\u0670ـ]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/[^\u0621-\u064A\s]/g,' ').replace(/\s+/g,' ').trim()
const tokens=(s:string)=>arabic(s).split(' ').filter(t=>t.length>=3)
function similarMeaning(a:string,b:string){const x=arabic(a),y=arabic(b);if(!x||!y||x===y||x.includes(y)||y.includes(x))return true;const left=tokens(a),right=tokens(b);return left.some(i=>right.some(j=>i===j||(i.length>=4&&j.length>=4&&(i.endsWith(j)||j.endsWith(i)))))}
function shuffle<T>(list:readonly T[]):T[]{const out=[...list];for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]]}return out}
function relatedWords(a:string,b:string){const x=key(a),y=key(b);return x===y||(Math.min(x.length,y.length)>=4&&(x.startsWith(y)||y.startsWith(x)))}
function sameLevel(a:Word,b:Word){return a.level===b.level}
function distractors(answer:Word,pool:readonly Word[],limit=3){const used:Word[]=[];const add=(w:Word)=>{if(used.length>=limit||relatedWords(w.word,answer.word)||similarMeaning(w.meaning_ar,answer.meaning_ar)||used.some(p=>relatedWords(w.word,p.word)||similarMeaning(w.meaning_ar,p.meaning_ar)))return;used.push(w)};const near=pool.filter(w=>sameLevel(answer,w)&&w.category===answer.category);for(const w of shuffle(near))add(w);if(used.length<limit)for(const w of shuffle(pool))add(w);return used}
function choose(answer:Word,options:string[],prompt:string,seconds:number,hint?:string):GameQuestion {const all=shuffle(options);return {kind:'choice',word:answer.word,meaning:answer.meaning_ar,prompt,options:all,correct:all.indexOf(answer.word),seconds,hint}}
function questionsFrom<T>(rows:readonly T[],count:number,make:(w:T)=>GameQuestion|undefined,rank?:(a:T,b:T)=>number):GameQuestion[]{if(count<=0)return [];const out:GameQuestion[]=[];const seen=new Set<string>();const ordered=shuffle(rows);if(rank)ordered.sort(rank);for(const row of ordered){const q=make(row);if(q&&!seen.has(key(q.word))){seen.add(key(q.word));out.push(q);if(out.length>=count)break}}return out}
export function generateQuestions(mode:GameMode,words:Word[],count=10,history:GameHistory={},answerLevel:Level|null=null):GameQuestion[]{
 const n=Math.min(100,Math.max(0,Math.floor(Number.isFinite(count)?count:10)));if(!n)return []
 const entries=new Map<string,Word>();for(const input of words){if(!input?.word||!input.meaning_ar||!arabic(input.meaning_ar))continue;const word=input.word.trim();if(!word||word.length>40)continue;const id=key(word);if(!entries.has(id))entries.set(id,{...input,word})}
 const byWord=(s:string)=>entries.get(key(s));const rank=(a:{word:string},b:{word:string})=>compareHistory(history,a.word,b.word);const pool=[...entries.values()].filter(w=>lexical(w.word))
 if(mode==='context')return questionsFrom(contextItems.filter(item=>!answerLevel||levelDistance(byWord(item.word)?.level||'A1',answerLevel)===0),n,item=>{const answer=byWord(item.word);const wrong=item.wrong.map(byWord).filter((w):w is Word=>!!w);if(!answer||wrong.length!==3||wrong.some(w=>similarMeaning(answer.meaning_ar,w.meaning_ar)))return;return choose(answer,[answer.word,...wrong.map(w=>w.word)],item.sentence,15,answer.meaning_ar)},rank)
 if(mode==='odd'){const groups=semanticGroups.map(g=>g.map(byWord).filter((w):w is Word=>!!w)).filter(g=>g.length>=3);return questionsFrom(groups,n,group=>{const trio=shuffle(group).slice(0,3);const outside=shuffle(groups.filter(other=>other!==group&&!other.some(w=>group.some(g=>key(g.word)===key(w.word))))).flat().find(w=>!trio.some(t=>relatedWords(t.word,w.word)||similarMeaning(t.meaning_ar,w.meaning_ar)));if(!outside)return;return choose(outside,[outside.word,...trio.map(w=>w.word)],'أي كلمة لا تنتمي إلى المجموعة؟',10)})}
 if(mode==='listen'||mode==='wheel'){const candidates=pool.filter(w=>mode==='wheel'?/^[a-z]{5,6}$/i.test(w.word):/^[a-z]{3,12}$/i.test(w.word));return questionsFrom(candidates,n,w=>{const original=w.word.toLowerCase().split('');const letters=shuffle(original);if(letters.join('')===original.join('')&&new Set(letters).size>1){letters.push(letters.shift()!)}return {kind:'letters',prompt:mode==='listen'?'استمع ثم رتّب الحروف':'رتّب الحروف لتكوين الكلمة',word:w.word,meaning:w.meaning_ar,options:[],correct:0,letters,seconds:mode==='listen'?20:30,hint:mode==='wheel'?w.meaning_ar:undefined}},rank)}
 if(mode==='truefalse')return questionsFrom(pool,n,w=>{const correct=Math.random()<0.5;const alternative=correct?w:distractors(w,pool,1)[0];if(!alternative)return;return {kind:'truefalse',prompt:w.word+' = '+alternative.meaning_ar,options:['صح','خطأ'],correct:correct?0:1,word:w.word,meaning:w.meaning_ar,seconds:4}},rank)
 const make=(w:Word)=>{const wrong=distractors(w,pool);if(wrong.length!==3)return;const english=mode==='guess'?definitions[key(w.word)]:undefined;return choose(w,[w.word,...wrong.map(x=>x.word)],english||w.meaning_ar,mode==='duel'?10:15,english?w.meaning_ar:undefined)}
 if(mode==='guess'&&Object.keys(history).length){return questionsFrom(pool,n,make,(a,b)=>rank(a,b)||Number(concrete.has(key(b.word)))-Number(concrete.has(key(a.word))))}
 if(mode==='guess'){const visual=questionsFrom(pool.filter(w=>concrete.has(key(w.word))),Math.ceil(n*.7),make);const seen=new Set(visual.map(q=>key(q.word)));const remaining=questionsFrom(pool.filter(w=>!seen.has(key(w.word))),n-visual.length,make);return shuffle([...visual,...remaining])}
 return questionsFrom(pool,n,make,rank)
}

/** Rank actual exercises by the student's estimated level; fall back to the closest
 * available level only when the Oxford bank has too few questions. C2 uses C1 words. */
export function generateLevelQuestions(mode:GameMode,words:Word[],level:Level|null,count=10,history:GameHistory={}):GameQuestion[]{
 history=spacedGameHistory(history,count)
 if(!level)return generateQuestions(mode,words,count,history)
 const n=Math.min(100,Math.max(0,count));const lookup=new Map(words.map(w=>[key(w.word),w.level]))
 const exact=words.filter(w=>levelDistance(w.level,level)===0)
 if(mode==='odd'){
  // Keep the answer at the learner's level even when a nearby semantic group
  // supplies the three related nouns. The odd word is a distinct verb/adjective.
  const map=new Map<string,Word>();for(const w of words)if(!map.has(key(w.word)))map.set(key(w.word),w)
  const groups=semanticGroups.map(g=>g.map(x=>map.get(key(x))).filter((x):x is Word=>!!x)).filter(g=>g.length>=3).sort((a,b)=>a.reduce((v,w)=>v+levelDistance(w.level,level),0)/a.length-b.reduce((v,w)=>v+levelDistance(w.level,level),0)/b.length)
  const answers=shuffle(exact.filter(w=>lexical(w.word)&&/verb|adjective/.test(w.category||'')&&arabic(w.meaning_ar))).sort((a,b)=>compareHistory(history,a.word,b.word))
  const out:GameQuestion[]=[],used=new Set<string>()
  for(const group of shuffle(groups)){const trio=shuffle(group).slice(0,3);const outside=answers.find(w=>!used.has(key(w.word))&&!group.some(x=>relatedWords(x.word,w.word)||similarMeaning(x.meaning_ar,w.meaning_ar)));if(outside){used.add(key(outside.word));out.push(choose(outside,[outside.word,...trio.map(w=>w.word)],'أي كلمة لا تنتمي إلى المجموعة؟',10));if(out.length>=n)break}}
  if(out.length===n)return shuffle(out)
 }
 const preferred=mode==='context'?generateQuestions(mode,words,n,history,level):generateQuestions(mode,exact,n,history)
 if(preferred.length===n)return preferred
 const out=[...preferred],seen=new Set(out.map(q=>key(q.word)))
 const candidates=generateQuestions(mode,words,100,history).sort((a,b)=>levelDistance(lookup.get(key(a.word))||'A1',level)-levelDistance(lookup.get(key(b.word))||'A1',level))
 for(const q of candidates){if(out.length===n)break;if(!seen.has(key(q.word))){seen.add(key(q.word));out.push(q)}}
 return shuffle(out)
}
