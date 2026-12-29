// LiveKit ParticipantInfo.ACTIVE = 2, TrackSource.MICROPHONE = 2.
// TrackSource is passed explicitly from the server SDK to avoid numeric source assumptions.
export type InviteParticipant={identity:string;state?:number;permission?:{canPublish?:boolean};tracks?:{source:number;muted:boolean}[]};
export function inviteMicrophones(participants:InviteParticipant[],ownerIdentity:string,microphoneSource:number,validIdentity:(s:string)=>boolean){
 const active=participants.filter(p=>p.state===2&&validIdentity(p.identity));
 if(!active.some(p=>p.identity===ownerIdentity))return null;
 const mics=[...new Set(active.filter(p=>p.permission?.canPublish===true&&p.tracks?.some(t=>t.source===microphoneSource&&t.muted===false)).map(p=>p.identity))];
 return mics.length>=3?mics.slice(0,25):null;
}

