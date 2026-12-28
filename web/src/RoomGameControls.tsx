import {useEffect,useState} from 'react'
import {createPortal} from 'react-dom'
import {Gamepad2,Headphones,Mic,MicOff,X} from 'lucide-react'
import StageGameHubs from './StageGameHubs'
import {actualState,type PreviewFlag} from './previewAdminApi'
import type {Level} from './placementQuestions'
import type {MatchRow} from './previewGamesApi'
import {registerMobileBack} from './mobileBack'
import './room-games.css'

export type RoomGamesConfig={flags:PreviewFlag[];now:number;speechEnabled:boolean;levelPreference:Level|null;initialMatch?:MatchRow|null;onInitialMatchOpened?:()=>void}
type Kind='challenges'|'entertainment'
const groups:readonly {kind:Kind;flag:string;label:string;modes:string[]}[]=[
 {kind:'challenges',flag:'game_hub',label:'ساحة التحديات',modes:['guess','duel','context','listen']},
 {kind:'entertainment',flag:'entertainment',label:'التسلية التعليمية',modes:['odd','wheel','truefalse','listen_guess']}
]
function available(config:RoomGamesConfig){const active=(key:string)=>actualState(config.flags.find(f=>f.feature_key===key),config.now)==='active';return active('room_games')?groups.filter(g=>active(g.flag)&&g.modes.some(m=>active('game_'+m))):[]}

/** This portal is a sibling overlay, not a navigation destination. The room's
 * audio playback elements, LiveKit instance, presence, chat and heartbeat stay
 * mounted. Existing games and backend checks remain authoritative. */
export default function RoomGameControls({config,uid,notice,connected,mic,micDisabled,onMic}:{config:RoomGamesConfig;uid:string;notice:(s:string)=>void;connected:boolean;mic:boolean;micDisabled:boolean;onMic:()=>void}){
 const choices=available(config),[kind,setKind]=useState<Kind|null>(null)
 const match=config.initialMatch
 const currentKind=kind&&choices.some(g=>g.kind===kind)?kind:null
 useEffect(()=>{
  if(!match)return
  const group=choices.find(g=>g.modes.includes(match.mode))
  if(group&&actualState(config.flags.find(f=>f.feature_key==='game_'+match.mode),config.now)==='active')setKind(group.kind)
  else config.onInitialMatchOpened?.()
 },[match?.id,config.flags,config.now])
 useEffect(()=>{if(kind&&!currentKind)setKind(null)},[kind,currentKind])
 useEffect(()=>{if(!currentKind)return;return registerMobileBack(()=>{setKind(null);return true},95)},[currentKind])
 if(!choices.length)return null
 return <><button type="button" className="vr-room-games-open" onClick={()=>setKind(choices[0].kind)} aria-label="ألعاب الغرفة"><Gamepad2 size={17}/> الألعاب</button>
 {currentKind&&createPortal(<section className="vr-games-sheet" dir="rtl" role="dialog" aria-modal="true" aria-label="ألعاب الغرفة"><header className="vr-games-head"><button type="button" aria-label="العودة إلى الغرفة" onClick={()=>setKind(null)}><X size={22}/></button><div><strong>ألعاب الغرفة</strong><small role="status"><Headphones size={14}/> {connected?'الصوت متصل':'جاري اتصال الصوت'}</small></div><button type="button" className="vr-games-mic" disabled={micDisabled} aria-label={mic?'كتم ميكروفون الغرفة':'فتح ميكروفون الغرفة'} aria-pressed={mic} onClick={onMic}>{mic?<Mic size={21}/>:<MicOff size={21}/>}</button></header><div className="vr-games-tabs" role="group" aria-label="نوع الألعاب">{choices.map(g=><button type="button" key={g.kind} aria-pressed={g.kind===currentKind} onClick={()=>setKind(g.kind)}>{g.label}</button>)}</div><div className="vr-games-body"><StageGameHubs key={currentKind} kind={currentKind} productionMode me={uid} notice={notice} flags={config.flags} now={config.now} speechEnabled={config.speechEnabled} levelPreference={config.levelPreference} initialMatch={match&&choices.find(g=>g.kind===currentKind)?.modes.includes(match.mode)?match:null} onInitialMatchOpened={config.onInitialMatchOpened} backPriority={105}/></div></section>,document.body)}
 </>
}
