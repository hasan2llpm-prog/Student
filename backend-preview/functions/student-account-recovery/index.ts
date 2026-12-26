const BASE=Deno.env.get('SUPABASE_URL')!,SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const origins=new Set(['https://localhost','http://localhost','https://student-b1v.pages.dev','https://student-staging.student-b1v.pages.dev']);
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const serviceHeaders={apikey:SERVICE,authorization:'Bearer '+SERVICE,'content-type':'application/json'};
async function rpc(name:string,args:unknown){const r=await fetch(BASE+'/rest/v1/rpc/'+name,{method:'POST',headers:serviceHeaders,body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('rpc');return r.json()}
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get('origin'),headers:Record<string,string>={'content-type':'application/json','cache-control':'no-store','vary':'Origin','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type, apikey, authorization, x-client-info'};
 if(origin&&origins.has(origin))headers['access-control-allow-origin']=origin;
 const result=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
 if(origin&&!origins.has(origin))return result(403,{error:'not_allowed'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return result(405,{error:'method_not_allowed'});
 if(Number(req.headers.get('content-length')||0)>4096)return result(400,{error:'invalid_input'});
 try{
  const reader=req.body?.getReader();if(!reader)return result(400,{error:'invalid_input'});const chunks:Uint8Array[]=[];let bytes=0;
  for(;;){const part=await reader.read();if(part.done)break;bytes+=part.value.length;if(bytes>4096){await reader.cancel();return result(400,{error:'invalid_input'})}chunks.push(part.value)}
  const input=new Uint8Array(bytes);let offset=0;for(const p of chunks){input.set(p,offset);offset+=p.length}
  const data=JSON.parse(new TextDecoder().decode(input));
  const username=typeof data.username==='string'?data.username.trim().replace(/^@/,'').toLowerCase():'',code=typeof data.code==='string'?data.code.replace(/[-\s]/g,'').toLowerCase():'',password=typeof data.password==='string'?data.password:'';
  const isEmail=username.length<=254&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(username);
  if((!isEmail&&!/^[a-z0-9_.]{1,64}$/.test(username))||! /^[0-9a-f]{32}$/.test(code)||password.length<8||password.length>128)return result(400,{error:'invalid_input'});
  const source=(req.headers.get('cf-connecting-ip')||req.headers.get('x-real-ip')||req.headers.get('x-forwarded-for')?.split(',').pop()||'unknown').trim().slice(0,128);
  const ipHash=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(SERVICE+':student-recovery:'+source)));
  // A fixed-length opaque identifier preserves both per-account and IP throttling for email recovery.
  const identityKey=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('student-recovery-identifier:'+username)));
  const decision=await rpc('student_username_login_prepare_v1',{p_username:identityKey,p_ip_hash:ipHash});
  if(!decision.allowed)return result(429,{error:'rate_limit'});
  const uid=await rpc('student_claim_recovery_code_v1',{p_username:username,p_code:code});
  if(typeof uid!=='string'||! /^[0-9a-f-]{36}$/i.test(uid))return result(401,{error:'invalid_code'});
  // A single-use verified claim grants one password reset, never a session or a password to administrators.
  const update=await fetch(BASE+'/auth/v1/admin/users/'+uid,{method:'PUT',headers:serviceHeaders,body:JSON.stringify({password}),signal:AbortSignal.timeout(15000)});
  if(!update.ok)return result(503,{error:'request_new_code'});
  return result(200,{ok:true});
 }catch{return result(503,{error:'temporarily_unavailable'})}
});