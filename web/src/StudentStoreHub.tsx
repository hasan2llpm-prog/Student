import {useEffect,useState} from 'react'
import {ArrowRight,Wallet,Sparkles,Ticket,ShoppingBag,FileText,Package,ReceiptText} from 'lucide-react'
import StageMarket,{type MarketTab} from './StageMarket'
import {CosmeticsStore} from './StudentCosmetics'
import ReferralStore from './ReferralStore'
import {GiftTreasury} from './RoomGifts'
import {registerMobileBack} from './mobileBack'
import './student-store-hub.css'

type Page='home'|'points'|'cosmetics'|'codes'|'physical'|'digital'|'mine'|'orders'
type Props={uid:string;admin:boolean;notice:(s:string)=>void;onMessage:(id:string)=>Promise<void>|void;pointsEnabled:boolean;cosmeticsEnabled:boolean;codesEnabled:boolean}
const tiles=[
 {key:'points',title:'خزنة النقاط',icon:Wallet,tone:'gold'},
 {key:'cosmetics',title:'متجر الزينة',icon:Sparkles,tone:'violet'},
 {key:'codes',title:'الرموز المميزة',icon:Ticket,tone:'blue'},
 {key:'physical',title:'سلع المستخدمين',icon:ShoppingBag,tone:'green'},
 {key:'digital',title:'المنتجات الرقمية',icon:FileText,tone:'pink'},
 {key:'mine',title:'سلعي',icon:Package,tone:'orange'},
 {key:'orders',title:'طلباتي',icon:ReceiptText,tone:'teal'},
] as const
export default function StudentStoreHub({uid,admin,notice,onMessage,pointsEnabled,cosmeticsEnabled,codesEnabled}:Props){
 const [page,setPage]=useState<Page>('home')
 const enabled=(key:Page)=>key==='points'?pointsEnabled:key==='cosmetics'?cosmeticsEnabled:key==='codes'?codesEnabled:true
 useEffect(()=>{if(!enabled(page))setPage('home')},[page,pointsEnabled,cosmeticsEnabled,codesEnabled])
 useEffect(()=>registerMobileBack(()=>{if(page==='home')return false;setPage('home');return true},35),[page])
 const current=enabled(page)?page:'home'
 const categories=<div className="student-store-categories" aria-label="أقسام المتجر">{tiles.filter(t=>enabled(t.key)).map(t=><button type="button" key={t.key} className={'student-store-tile '+t.tone} onClick={()=>setPage(t.key)}><span><t.icon size={24} strokeWidth={1.8}/></span><strong>{t.title}</strong></button>)}</div>
 return <section className="student-store-hub" dir="rtl">
 {current!=='home'&&<header className="student-store-head"><button type="button" aria-label="رجوع للمتجر" onClick={()=>setPage('home')}><ArrowRight size={21}/></button><strong>{tiles.find(t=>t.key===current)?.title}</strong></header>}
 {current==='points'?<GiftTreasury notice={notice} expanded/>:current==='cosmetics'?<CosmeticsStore notice={notice}/>:current==='codes'?<ReferralStore owner={admin} notice={notice}/>:<StageMarket key={current} productionMode me={uid} admin={admin} people={[]} notice={notice} onMessage={onMessage} initialTab={current==='home'?'all':current as MarketTab} hubLayout hubHeader={current==='home'?<>{categories}<h3 className="student-store-list-title">أحدث السلع</h3></>:undefined}/>}
 </section>
}
