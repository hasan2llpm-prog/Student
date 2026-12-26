type AppActivity={seen_at:string|null;online_until?:string|null}
// Unlike typing, app-wide connectivity is the server lease, not the last
// conversation tick. Expired / disconnected cached leases never say online.
export function appPresenceSubtitle(peer:AppActivity|null|undefined,now:number,offline=false):string{
 if(!offline&&peer?.online_until&&Date.parse(peer.online_until)>now)return 'متصل الآن';
 const seen=peer?.seen_at?Date.parse(peer.seen_at):NaN;
 if(!Number.isFinite(seen)||seen>now+60_000)return 'محادثة خاصة';
 const date=new Date(seen),today=new Date(now),yesterday=new Date(now);yesterday.setDate(today.getDate()-1);
 const hour=date.toLocaleTimeString('ar-IQ',{hour:'2-digit',minute:'2-digit'});
 if(date.toDateString()===today.toDateString())return 'آخر ظهور اليوم '+hour;
 if(date.toDateString()===yesterday.toDateString())return 'آخر ظهور أمس '+hour;
 return 'آخر ظهور '+date.toLocaleDateString('ar-IQ',{day:'numeric',month:'short',year:'numeric'})+' '+hour;
}
