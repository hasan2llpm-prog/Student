import assert from 'node:assert/strict';
import {TokenVerifier, TrackSource} from 'npm:livekit-server-sdk@2.18.0';
import {context, issueToken, permission, permissionMatches, remove, close, syncPermission, roomName} from '../supabase/functions/student-interactive-room-voice/common.ts';
const user="11111111-1111-1111-1111-111111111111",room=roomName("22222222-2222-2222-2222-222222222222"),identity=user+":33333333-3333-3333-3333-333333333333";
const base={room_name:room,audio_identity:identity,expires_at:new Date(Date.now()+30000).toISOString(),display_name:"طالب",room_role:"member",can_publish:true};
const cfg={key:"test-key",secret:"test-secret-only-for-local-test",url:"wss://example.invalid",service:null} as any;
for(const can_publish of [false,true]){
 const ctx=context({...base,can_publish},room,user);
 const token=await issueToken(cfg,ctx,user), decoded=await new TokenVerifier(cfg.key,cfg.secret).verify(token);
 assert.equal(decoded.sub,identity);assert.equal(decoded.video?.room,room);assert.equal(decoded.video?.canPublish,can_publish);assert.equal(decoded.video?.canPublishData,false);
 assert.deepEqual(decoded.video?.canPublishSources,['microphone']);assert.equal(decoded.video?.roomAdmin,undefined);assert.equal(decoded.video?.canUpdateOwnMetadata,false);
 assert.ok(Number(decoded.exp)-Math.floor(Date.now()/1000)<=30);
}
assert.throws(()=>context({...base,audio_identity:"wrong"},room,user));
assert.throws(()=>context({...base,room_name:"wrong"},room,user));
await assert.rejects(()=>issueToken(cfg,{...base,expires_at:new Date(0).toISOString()},user));
const calls:string[]=[];
const fake={getParticipant:async()=>({permission:{...permission(true),canPublishSources:[TrackSource.CAMERA]}}),updateParticipant:async(_r:string,_i:string,opts:any)=>{assert.equal(opts.permission.canPublish,false);assert.deepEqual(opts.permission.canPublishSources,[TrackSource.MICROPHONE]);calls.push("update")},removeParticipant:async()=>{calls.push("remove")},deleteRoom:async()=>{calls.push("close")}} as any;
await syncPermission(fake,room,identity,false);await remove(fake,room,identity);await close(fake,room);
assert.deepEqual(calls,["update","remove","close"]);
assert.equal(permissionMatches({permission:permission(true)} as any,true),true);
assert.equal(permissionMatches({permission:permission(true)} as any,false),false);
await remove({removeParticipant:async()=>{throw {status:404}}} as any,room,identity);
await assert.rejects(()=>remove({removeParticipant:async()=>{throw {status:503}}} as any,room,identity));
console.log("Voice SDK tests passed: real signed JWT and listen-only/microphone-only grants, room identity, expiry, provider revoke/close and error handling.");
