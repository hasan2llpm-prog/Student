import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const tmp=new URL('.room-audio-transport-'+process.pid+'.mjs',import.meta.url)
try{
 const code=ts.transpileModule(readFileSync(new URL('../src/roomAudioTransport.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
 writeFileSync(tmp,code)
 const {voiceConnectionOptions,nextVoicePath,ensureRoomMicPermission,actualRoomMic,terminalVoiceDisconnect}=await import(tmp.href),{Track,DisconnectReason}=await import('livekit-client')
 assert.equal(voiceConnectionOptions('auto').rtcConfig.iceTransportPolicy,'all');assert.equal(voiceConnectionOptions(nextVoicePath('auto')).rtcConfig.iceTransportPolicy,'relay')
 assert.equal(nextVoicePath('relay'),'auto');assert.equal(voiceConnectionOptions('relay').rtcConfig.iceServers,undefined)
 assert(terminalVoiceDisconnect(DisconnectReason.PARTICIPANT_REMOVED));assert(terminalVoiceDisconnect(DisconnectReason.DUPLICATE_IDENTITY))
 let pub;const voice={localParticipant:{permissions:{canPublish:false},isMicrophoneEnabled:false,getTrackPublication:(s)=>{assert.equal(s,Track.Source.Microphone);return pub}}}
 let calls=0;await ensureRoomMicPermission(voice,async()=>{calls++;if(calls===1)return {applied:false,can_publish:true};setTimeout(()=>voice.localParticipant.permissions.canPublish=true,40);return {applied:true,can_publish:true}},()=>true)
 assert.equal(calls,2);assert.equal(actualRoomMic(voice),false)
 voice.localParticipant.isMicrophoneEnabled=true;pub={isMuted:false,track:{mediaStreamTrack:{readyState:'live',enabled:true}}};assert(actualRoomMic(voice))
 pub.track.mediaStreamTrack.readyState='ended';assert(!actualRoomMic(voice));pub.track.mediaStreamTrack.readyState='live';pub.isMuted=true;assert(!actualRoomMic(voice))
 voice.localParticipant.permissions.canPublish=false
 await assert.rejects(ensureRoomMicPermission(voice,async()=>({applied:true,can_publish:false}),()=>true),/voice_seat_required/)
 await assert.rejects(ensureRoomMicPermission(voice,async()=>({applied:true,can_publish:true}),()=>false),/voice_cancelled/)
 // Actual deployed server helper source with mocked provider; not_found must be
 // a failure for a current seat sync but remains a successful no-op for an absent moderated peer.
 const common=readFileSync(new URL('../../supabase/functions/student-interactive-room-voice/common.ts',import.meta.url),'utf8')
 const fn=common.slice(common.indexOf('export function permission('),common.indexOf('export async function issueToken('))+common.slice(common.indexOf('function isMissing('),common.indexOf('export async function remove('))+common.slice(common.indexOf('export async function syncPermission('))
 const compiled=ts.transpileModule(fn,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
 const edge=await import('data:text/javascript;base64,'+Buffer.from('const TrackSource={MICROPHONE:2};'+compiled).toString('base64'))
 const missing={getParticipant:async()=>{throw {code:'not_found'}}}
 assert.equal(await edge.syncPermission(missing,'room','id',true,true),false)
 assert.equal(await edge.syncPermission(missing,'room','id',true,false),true)
 let updated=0;const service={getParticipant:async()=>({permission:edge.permission(false)}),updateParticipant:async(_r,_id,p)=>{assert.equal(p.permission.canPublish,true);assert.deepEqual(p.permission.canPublishSources,[2]);updated++}}
 assert.equal(await edge.syncPermission(service,'room','id',true,true),true);assert.equal(updated,1)
 console.log('PASS: primary/relay options, permission acknowledgement retry, live publication vs ended/muted track, terminal disconnect, strict provider seat-sync')
}finally{unlinkSync(tmp)}
