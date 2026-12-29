import {Track,type RemoteTrack,type RemoteTrackPublication,type RemoteParticipant,type Room} from 'livekit-client'

type Entry={track:RemoteTrack;el:HTMLAudioElement;node?:MediaStreamAudioSourceNode}
type Route='media'|'webAudio'
// Each remote publication owns exactly one element. Reconcile current publications
// as well as events: a subscription event can be missed during room reconnect.
export class RoomAudioReceiver{
 private entries=new Map<string,Entry>()
 private requested=new Map<string,number>()
 private context:AudioContext|null=null
 private gain:GainNode|null=null
 private mode:Route='media'
 private muted=false
 private closed=false
 private playing=new Set<string>()
 private failed=new Set<string>()
 private changing=false
 private samples=new Map<string,{track:RemoteTrack;bytes:number;stalled:number}>()
 private sampling=false
 constructor(private host:()=>HTMLElement|null,private blocked:(value:boolean)=>void,private stalled:()=>void=()=>{}){}
 get route(){return this.mode}
 private output(e:Entry){e.el.muted=this.muted||this.mode==='webAudio';e.el.volume=this.muted||this.mode==='webAudio'?0:1}
 private play(key:string,e:Entry,force=false){
  if(this.closed||this.muted||this.mode==='webAudio'||(!force&&!e.el.paused)||this.playing.has(key))return
  this.playing.add(key)
  try{void Promise.resolve(e.el.play()).then(()=>{if(!this.closed&&this.entries.get(key)===e){this.failed.delete(key);this.blocked(this.failed.size>0)}}).catch(err=>{if(!this.closed&&!this.muted&&this.entries.get(key)===e&&err?.name!=='AbortError'){this.failed.add(key);this.blocked(true)}}).finally(()=>this.playing.delete(key))}
  catch{this.playing.delete(key);if(!this.closed&&!this.muted)this.blocked(true)}
 }
 private connectNode(e:Entry){
  if(!this.context||!this.gain||e.node)return
  e.node=this.context.createMediaStreamSource(new MediaStream([e.track.mediaStreamTrack]));e.node.connect(this.gain)
 }
 attach(track:RemoteTrack,pub:RemoteTrackPublication){
  const host=this.host();if(this.closed||!host||track.kind!==Track.Kind.Audio)return
  const key=pub.trackSid||track.sid;if(!key)return
  const current=this.entries.get(key)
  if(current?.track===track&&current.el.parentElement===host){this.output(current);this.play(key,current);return}
  if(current)this.remove(key,current)
  const el=document.createElement('audio');el.autoplay=true;el.setAttribute('playsinline','');el.preload='auto';const e={track,el}
  this.entries.set(key,e);this.output(e);host.append(el)
  try{track.attach(el);this.output(e);if(this.mode==='webAudio')this.connectNode(e);else this.play(key,e,true)}
  catch{this.remove(key,e);if(!this.muted)this.blocked(true)}
 }
 private remove(key:string,e:Entry){
  e.node?.disconnect();try{e.track.detach(e.el)}catch{};e.el.remove();this.entries.delete(key);this.playing.delete(key);this.failed.delete(key)
 }
 detach(track:RemoteTrack){for(const [key,e] of this.entries)if(e.track===track)this.remove(key,e)}
 reconcile(voice:Room){
  if(this.closed)return
  const seen=new Set<string>(),now=Date.now()
  for(const p of voice.remoteParticipants.values() as Iterable<RemoteParticipant>){
   for(const pub of p.audioTrackPublications?.values()??[]){
    const key=pub.trackSid;seen.add(key)
    // Do not override a server-denied subscription. Retry missing desired audio
    // in bounded intervals, never unsubscribe a healthy stream.
    if(pub.permissionStatus==='not_allowed'){const old=this.entries.get(key);if(old)this.remove(key,old);continue}
    if(pub.track&&pub.isSubscribed){if(!pub.isEnabled)pub.setEnabled(true);this.attach(pub.track,pub)}
    else if(!pub.isMuted&&now-(this.requested.get(key)??0)>=5000){this.requested.set(key,now);pub.setSubscribed(true)}
   }
  }
  for(const [key,e] of this.entries)if(!seen.has(key))this.remove(key,e)
  for(const key of this.requested.keys())if(!seen.has(key))this.requested.delete(key)
  for(const key of this.samples.keys())if(!seen.has(key))this.samples.delete(key)
 }
 // Only actual inbound RTP counters during sustained remote speech can
 // trigger a transport repair. No recording, audio data or identity is sent.
 async checkInbound(voice:Room){
  if(this.closed||this.muted||this.sampling)return
  this.sampling=true
  try{
   const seen=new Set<string>()
   for(const p of voice.remoteParticipants.values() as Iterable<RemoteParticipant>){
    if(!p.isSpeaking)continue
    for(const pub of p.audioTrackPublications?.values()??[]){
     if(pub.isMuted||!pub.isSubscribed||!pub.track||pub.permissionStatus==='not_allowed')continue
     const track=pub.track,key=pub.trackSid;seen.add(key)
     let report:RTCStatsReport|undefined
     try{report=await track.getRTCStatsReport()}catch{continue}
     if(this.closed||this.muted)return
     if(!report||pub.track!==track)continue
     let bytes=0,known=false
     report.forEach(stat=>{if(stat.type==='inbound-rtp'&&(stat.kind==='audio'||stat.mediaType==='audio')&&Number.isFinite(stat.bytesReceived)){known=true;bytes+=stat.bytesReceived}})
     if(!known){this.samples.delete(key);continue}
     const previous=this.samples.get(key),stalled=previous?.track===track&&previous.bytes===bytes?previous.stalled+1:0
     this.samples.set(key,{track,bytes,stalled})
     if(stalled>=3){this.samples.clear();this.stalled();return}
    }
   }
   for(const key of this.samples.keys())if(!seen.has(key))this.samples.delete(key)
  }finally{this.sampling=false}
 }
 setMuted(value:boolean){this.muted=value;if(this.gain)this.gain.gain.value=value?0:1;for(const [key,e] of this.entries){this.output(e);if(!value)this.play(key,e,true)}}
 // LiveKit.startAudio unmutes SDK elements: restore the user's setting and
 // apply volume zero too, so an SDK reconnect cannot undo listening mute.
 afterStart(){if(this.mode==='webAudio'&&!this.muted&&this.context?.state==='suspended')void this.context.resume().catch(()=>{});for(const [key,e] of this.entries){this.output(e);this.play(key,e)}}
 async alternate(){
  if(this.closed||this.changing)return false
  this.changing=true
  if(this.mode==='webAudio'){this.resetContext();this.mode='media';this.afterStart();this.changing=false;return true}
  const C=globalThis.AudioContext;if(!C){this.changing=false;return false}
  try{
   const context=new C();this.context=context;this.gain=context.createGain();this.gain.gain.value=this.muted?0:1;this.gain.connect(context.destination)
   // Invoked directly by the explicit user gesture, before any network wait.
   await Promise.race([context.resume(),new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('audio_context_timeout')),2000))])
   if(this.closed||this.context!==context||context.state!=='running')throw Error('audio_context_unavailable')
   for(const e of this.entries.values())this.connectNode(e)
   this.mode='webAudio';for(const e of this.entries.values())this.output(e);this.blocked(false);return true
  }catch{this.resetContext();this.mode='media';this.afterStart();return false}finally{this.changing=false}
 }
 private resetContext(){for(const e of this.entries.values()){e.node?.disconnect();e.node=undefined}this.gain?.disconnect();this.gain=null;const context=this.context;this.context=null;if(context&&context.state!=='closed')void context.close().catch(()=>{})}
 close(){this.closed=true;this.resetContext();for(const [key,e] of this.entries)this.remove(key,e);this.requested.clear();this.samples.clear()}
}
