// Provision a small batch only on an explicitly authorized server request.
// This function never publishes posts, follows users, or sends notifications.
import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import {makeBotAvatar} from './avatar.mjs';
const respond=(payload:unknown,status=200)=>new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
Deno.serve(async request=>{
 if(request.method!=='POST')return respond({error:'method_not_allowed'},405);
 const token=request.headers.get('X-Student-Bot-Provision')||'';
 if(!/^[0-9a-f]{64}$/.test(token))return respond({error:'not_authorized'},403);
 const url=Deno.env.get('SUPABASE_URL')||'',serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
 if(url!=='https://mlcbixsyizsuxxfjwrym.supabase.co'||!serviceKey)return respond({error:'configuration_missing'},503);
 let data;try{data=await request.json()}catch{return respond({error:'invalid_request'},400)}
 const slots=data?.slots;
 if(!Array.isArray(slots)||slots.length<1||slots.length>5||new Set(slots).size!==slots.length||slots.some(n=>!Number.isInteger(n)||n<1||n>50))return respond({error:'invalid_slots'},400);
 const db=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
 // Only a service-role call may verify a single-use-window, hash-only credential.
 const authorized=await db.rpc('student_education_bot_verify_provision_v1',{p_token:token});
 if(authorized.error||authorized.data!==true)return respond({error:'not_authorized'},403);
 const result=[];
 for(const slot of slots){
  try{
   const existing=await db.rpc('student_education_bot_provision_info_v1',{p_slot:slot});
   if(existing.error)throw new Error('lookup');
   if(existing.data.ready){result.push({slot,ready:true});continue}
   let id=existing.data.id as string|null;
   if(!id){
    const email='student-bot-'+String(slot).padStart(2,'0')+'@studentbot.invalid';
    // Password never stored, logged, returned or re-used; SMS/email recovery is
    // impossible with the reserved .invalid domain. No invitation is sent.
    const rand=crypto.getRandomValues(new Uint8Array(32)),password=Array.from(rand,n=>n.toString(16).padStart(2,'0')).join('')+'Aa1!';
    const created=await db.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{student_bot_slot:String(slot)},user_metadata:{full_name:'بوت تعليمي • قيد الإعداد'}});
    if(created.error||!created.data.user?.id)throw new Error('create');
    id=created.data.user.id;
   }
   const avatarKey=id+'/educational-bot.svg';
   const avatarBlob=new Blob([makeBotAvatar(slot)],{type:'image/svg+xml'});
   const photo=await db.storage.from('avatars').upload(avatarKey,avatarBlob,{contentType:'image/svg+xml',upsert:true});
   if(photo.error)throw new Error('avatar');
   const avatar=db.storage.from('avatars').getPublicUrl(avatarKey).data.publicUrl;
   const finalized=await db.rpc('student_education_bot_finalize_v1',{p_slot:slot,p_user:id,p_avatar:avatar});
   if(finalized.error||finalized.data!==true)throw new Error('finalize');
   result.push({slot,ready:true});
  }catch{result.push({slot,ready:false})} // no secrets, email addresses or auth IDs
 }
 return respond({slots:result},result.every(r=>r.ready)?200:207);
});
