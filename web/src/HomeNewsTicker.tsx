import {useLayoutEffect,useRef,useState} from 'react'
import {Pause,Play} from 'lucide-react'
import './home-news-ticker.css'

// The editor stores one real headline per line; no empty or synthetic news.
export function homeNewsItems(text?:string,activity:readonly string[]=[]){
 const news=(text||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).slice(0,30)
 const wins=activity.slice(0,8),items:string[]=[]
 // Keep every configured headline and interleave recent wins. Never overwrite admin news.
 for(let i=0;i<Math.max(news.length,wins.length);i++){if(news[i])items.push(news[i]);if(wins[i])items.push(wins[i])}
 return items
}

export default function HomeNewsTicker({text,activity}:{text?:string;activity?:readonly string[]}){
 const items=homeNewsItems(text,activity),signature=items.join('\n'),group=useRef<HTMLDivElement>(null),[paused,setPaused]=useState(false),[seconds,setSeconds]=useState(25);
 useLayoutEffect(()=>{
   const el=group.current;if(!el)return;
   const size=()=>setSeconds(Math.max(12,el.scrollWidth/43));
   size();
   const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(size):null;
   observer?.observe(el);return()=>observer?.disconnect()
 },[signature]);
 if(!items.length)return null;
 const repeated=items.length===1?[...items,...items,...items]:items.length===2?[...items,...items]:items;
 return <aside className="home-news-ticker" aria-label="أخبار وتعليمات Student">
  <button type="button" className="home-news-pause" onClick={()=>setPaused(p=>!p)} aria-label={paused?'تشغيل شريط الأخبار':'إيقاف شريط الأخبار'}>{paused?<Play size={15}/>:<Pause size={15}/>}</button>
  <div className={'home-news-viewport'+(paused?' home-news-paused':'')} aria-label={items.join(' • ')} tabIndex={0}>
   <div className="home-news-track" style={{animationDuration:seconds+'s'}} aria-hidden="true">
    {[0,1].map(copy=><div className="home-news-group" key={copy} ref={copy===0?group:undefined}>
     {repeated.map((news,i)=><span className="home-news-item" key={i}><span dir="auto">{news}</span><img src="/student-auth-logo.png" alt="" draggable={false}/></span>)}
    </div>)}
   </div>
  </div>
 </aside>
}
