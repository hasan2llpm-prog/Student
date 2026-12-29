import {Track,DisconnectReason,AudioPresets,type Room,type RoomConnectOptions} from 'livekit-client'

export type VoicePath='auto'|'relay'
export const roomAudioCapture={echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}
export const roomAudioPublish={audioPreset:AudioPresets.speech,dtx:true,red:false}
export function nextVoicePath(path:VoicePath):VoicePath{return path==='auto'?'relay':'auto'}
// Server-provided ICE servers remain intact; alternate path requests TURN relay,
// while the primary path negotiates UDP/TCP/TURN normally.
export function voiceConnectionOptions(path:VoicePath):RoomConnectOptions{return {autoSubscribe:true,maxRetries:0,websocketTimeout:8000,peerConnectionTimeout:10000,rtcConfig:{iceTransportPolicy:path==='relay'?'relay':'all'}}}
export function terminalVoiceDisconnect(reason?:DisconnectReason){return reason===DisconnectReason.CLIENT_INITIATED||reason===DisconnectReason.DUPLICATE_IDENTITY||reason===DisconnectReason.PARTICIPANT_REMOVED||reason===DisconnectReason.ROOM_DELETED}
export function actualRoomMic(voice:Room):boolean{
 const p=voice.localParticipant.getTrackPublication(Track.Source.Microphone),track=p?.track?.mediaStreamTrack
 return !!(voice.localParticipant.isMicrophoneEnabled&&p&&!p.isMuted&&track&&track.readyState==='live'&&track.enabled)
}
export const waitVoice=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
type SeatSync={applied:boolean;can_publish:boolean}
export async function ensureRoomMicPermission(voice:Room,sync:()=>Promise<SeatSync>,valid:()=>boolean){
 const isPermitted=()=>voice.localParticipant.permissions?.canPublish===true
 if(!valid())throw Error('voice_cancelled')
 if(isPermitted())return
 // Permissions are delivered asynchronously from the SFU; an HTTP response
 // does not prove the publisher has permission. Retry only a bounded number.
 for(let i=0;i<2;i++){
  if(!valid())throw Error('voice_cancelled')
  let result:SeatSync
  try{result=await sync()}catch(e){if(!valid())throw Error('voice_cancelled');if(i===1)throw e;await waitVoice(300);continue}
  if(!valid())throw Error('voice_cancelled')
  if(result.can_publish===false)throw Error('voice_seat_required')
  if(!result.applied){await waitVoice(300);continue}
  for(let t=0;t<20;t++){if(!valid())throw Error('voice_cancelled');if(isPermitted())return;await waitVoice(100)}
 }
 throw Error('voice_permission_sync')
}
