const URL_BASE=Deno.env.get('SUPABASE_URL')!;
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON=Deno.env.get('SUPABASE_ANON_KEY')!;
const allowedOrigins=new Set(['https://localhost','http://localhost','https://student-b1v.pages.dev','https://student-staging.student-b1v.pages.dev']);
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get('origin'),headers:Record<string,string>={'content-type':'application/json','cache-control':'no-store','vary':'Origin','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type, apikey, authorization, x-client-info'};
 if(origin&&allowedOrigins.has(origin))headers['access-control-allow-origin']=origin;
 const out=(status:number,value:unknown)=>new Response(JSON.stringify(value),{status,headers});
 if(origin&&!allowedOrigins.has(origin))return out(403,{error:'not_allowed'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return out(405,{error:'method_not_allowed'});
 if(Number(req.headers.get('content-length')||0)>4096)return out(400,{error:'invalid_credentials'});
 try {
   const reader=req.body?.getReader();if(!reader)return out(400,{error:'invalid_credentials'});
   const chunks:Uint8Array[]=[];let size=0;for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>4096){await reader.cancel();return out(400,{error:'invalid_credentials'});}chunks.push(next.value)}
   const input=new Uint8Array(size);let o=0;for(const chunk of chunks){input.set(chunk,o);o+=chunk.length}
   const body=JSON.parse(new TextDecoder().decode(input));
   const username=typeof body.username==='string'?body.username.trim().replace(/^@/,'').toLowerCase():'';
   const password=typeof body.password==='string'?body.password:'';
   if(!/^[a-z0-9_.]{1,64}$/.test(username)||!password||password.length>1024)return out(400,{error:'invalid_credentials'});
   // Keep source IP out of the database; Supabase's own auth throttling also applies.
   const source=(req.headers.get('cf-connecting-ip')||req.headers.get('x-real-ip')||req.headers.get('x-forwarded-for')?.split(',').pop()||'unknown').trim().slice(0,128);
   const ipHash=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(SERVICE+':student-login:'+source)));
   const lookup=await fetch(URL_BASE+'/rest/v1/rpc/student_username_login_prepare_v1',{method:'POST',headers:{apikey:SERVICE,authorization:'Bearer '+SERVICE,'content-type':'application/json'},body:JSON.stringify({p_username:username,p_ip_hash:ipHash}),signal:AbortSignal.timeout(10000)});
   if(!lookup.ok)return out(503,{error:'temporarily_unavailable'});
   const decision=await lookup.json();
   if(!decision.allowed)return out(429,{error:'rate_limit'});
   // Never return the email lookup to the client. Authenticate using the original Auth service.
   const email=typeof decision.email==='string'?decision.email:'no-account-'+(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(username)).then(hex)).slice(0,24)+'@example.invalid';
   const result=await fetch(URL_BASE+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:ANON,'content-type':'application/json'},body:JSON.stringify({email,password}),signal:AbortSignal.timeout(12000)});
   if(result.status===429)return out(429,{error:'rate_limit'});
   if(!result.ok||!decision.email)return out(401,{error:'invalid_credentials'});
   const session=await result.json();
   if(typeof session.access_token!=='string'||typeof session.refresh_token!=='string')return out(401,{error:'invalid_credentials'});
   return out(200,{access_token:session.access_token,refresh_token:session.refresh_token});
 }catch{return out(503,{error:'temporarily_unavailable'})}
});
