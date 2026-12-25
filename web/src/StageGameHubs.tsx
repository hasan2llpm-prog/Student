import {Image,Swords,Timer,Headphones,Grid2X2,RotateCw,CheckCircle2,Lock} from 'lucide-react'
import './stage-game-hubs.css'

const challenges=[
 {name:'تحدي التخمين الذكي',description:'صورة أو تعريف الكلمة',icon:Image,color:'#1976d2',tint:'#eaf4ff'},
 {name:'تحدي المفردات 1 ضد 1',description:'ضد صديق أو بوت',icon:Swords,color:'#7954c4',tint:'#f2edff'},
 {name:'سباق السياق والجمل',description:'إكمال الجملة بسرعة',icon:Timer,color:'#0c9476',tint:'#e7f8f2'},
 {name:'الاستماع والإملاء',description:'استمع ورتّب الحروف',icon:Headphones,color:'#d28a26',tint:'#fff4df'}
]
const entertainment=[
 {name:'الكلمة الدخيلة',description:'اكتشف الكلمة المختلفة',icon:Grid2X2,color:'#1976d2',tint:'#eaf4ff'},
 {name:'صائد الحروف',description:'كوّن الكلمات من الحروف',icon:RotateCw,color:'#7954c4',tint:'#f2edff'},
 {name:'صح أم خطأ',description:'اختبر معنى الكلمة',icon:CheckCircle2,color:'#0c9476',tint:'#e7f8f2'}
]
// Layout-only preview. No simulated scores, game engine, payments or rewards.
export default function StageGameHubs({kind}:{kind:'challenges'|'entertainment'}){
 const games=kind==='challenges'?challenges:entertainment
 return <section className="gh-page" dir="rtl">
  <div className="gh-title"><span>قريباً</span></div>
  <div className="gh-list">{games.map(g=><article className="gh-row" key={g.name}>
    <span className="gh-icon" style={{color:g.color,background:g.tint}}><g.icon size={25} strokeWidth={1.9}/></span>
    <div><strong>{g.name}</strong><small>{g.description}</small></div>
    <Lock className="gh-lock" size={16} aria-label="قريباً"/>
  </article>)}</div>
 </section>
}
