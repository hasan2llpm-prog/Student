import assert from 'node:assert/strict'
import ts from 'typescript'
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {JSDOM} from 'jsdom'
const dom=new JSDOM('<div id="audio"></div>'),tmp=new URL('.room-receiver-'+process.pid+'.mjs',import.meta.url)
const {window}=dom
Object.defineProperty(globalThis,'document',{value:window.document,configurable:true})
Object.defineProperty(globalThis,'MediaStream',{value:class {constructor(tracks){this.tracks=tracks}},configurable:true})
let plays=0,attaches=0,detaches=0,nodes=0,disconnects=0,closed=0,blocked=[],stalls=0
window.HTMLMediaElement.prototype.play=function(){plays++;return Promise.resolve()}
class Context{state='suspended';destination={};createGain(){return {gain:{value:1},connect(){},disconnect(){}}}createMediaStreamSource(){nodes++;return {connect(){},disconnect(){disconnects++}}}async resume(){this.state='running'}async close(){this.state='closed';closed++}}
Object.defineProperty(globalThis,'AudioContext',{value:Context,configurable:true})
try{
 writeFileSync(tmp,ts.transpileModule(readFileSync(new URL('../src/roomAudioReceiver.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText)
 const {RoomAudioReceiver}=await import(tmp.href),host=document.getElementById('audio')
 const receiver=new RoomAudioReceiver(()=>host,v=>blocked.push(v),()=>stalls++)
 let bytes=100,subscribes=0
 const track=()=>({kind:'audio',sid:'sid',mediaStreamTrack:{},attach(){attaches++},detach(){detaches++},async getRTCStatsReport(){return new Map([['rtp',{type:'inbound-rtp',kind:'audio',bytesReceived:bytes}]])}})
 const pub={trackSid:'sid',permissionStatus:'allowed',isSubscribed:false,isEnabled:true,isMuted:false,track:undefined,setSubscribed(v){assert(v);subscribes++},setEnabled(v){this.isEnabled=v}}
 const participant={isSpeaking:true,audioTrackPublications:new Map([['sid',pub]])},voice={remoteParticipants:new Map([['peer',participant]])}
 receiver.reconcile(voice);receiver.reconcile(voice);assert.equal(subscribes,1)
 pub.track=track();pub.isSubscribed=true;receiver.reconcile(voice);receiver.reconcile(voice)
 assert.equal(host.children.length,1);assert.equal(attaches,1)
 receiver.setMuted(true);host.firstChild.muted=false;receiver.afterStart();assert.equal(host.firstChild.volume,0);assert(host.firstChild.muted)
 receiver.setMuted(false);assert.equal(host.firstChild.volume,1)
 assert(await receiver.alternate());assert.equal(receiver.route,'webAudio');assert.equal(nodes,1);assert.equal(host.firstChild.volume,0)
 assert(await receiver.alternate());assert.equal(receiver.route,'media');assert.equal(closed,1);assert.equal(host.firstChild.volume,1)
 await receiver.checkInbound(voice);bytes+=200;await receiver.checkInbound(voice);assert.equal(stalls,0)
 for(let i=0;i<3;i++)await receiver.checkInbound(voice);assert.equal(stalls,1)
 participant.isSpeaking=false;for(let i=0;i<5;i++)await receiver.checkInbound(voice);assert.equal(stalls,1)
 pub.track=track();receiver.reconcile(voice);assert.equal(host.children.length,1);assert.equal(attaches,2);assert.equal(detaches,1)
 pub.permissionStatus='not_allowed';receiver.reconcile(voice);assert.equal(host.children.length,0)
 pub.permissionStatus='allowed';receiver.reconcile(voice);assert.equal(host.children.length,1)
 receiver.close();assert.equal(host.children.length,0);assert.equal(detaches,3);assert(disconnects>0);assert(plays>0)
 console.log('PASS: missed subscription recovery, deduplication, permission rejection, true mute, WebAudio output fallback, inbound RTP stall detection and cleanup (mocked media)')
}finally{unlinkSync(tmp);dom.window.close()}
