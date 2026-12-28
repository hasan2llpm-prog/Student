import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...corsHeaders,"Content-Type":"application/json; charset=utf-8"}});
// Per-isolate cooldown is advisory only: no paid fallback, no retry storm, no persistent user data.
let providerCooldownUntil=0;
let cooldownStatus=503;
let cooldownCode="provider_unavailable";
const PROVIDER_MODEL="openrouter/free";
const retryAfterSeconds=(header:string|null,status:number)=>{
 const fallback=status===429?30:20;
 if(!header)return fallback;
 const seconds=/^\d+$/.test(header.trim())?Number(header):Math.ceil((Date.parse(header)-Date.now())/1000);
 return Number.isFinite(seconds)&&seconds>0?Math.max(5,Math.min(120,seconds)):fallback;
};
function safeProviderCode(value:unknown,status:number):string{
 if(typeof value==="number"&&Number.isInteger(value)&&value>=100&&value<=599)return String(value);
 if(typeof value==="string"&&/^[1-5][0-9]{2}$/.test(value))return value;
 if(typeof value==="string"&&["rate_limit_exceeded","rate_limited","no_endpoints","no_endpoints_available","provider_unavailable","service_unavailable","timeout"].includes(value))return value;
 return String(status);
}
const temporary=(status:number)=>status===429||status===404||status===503;
const safetyPattern=/(user\s*safety|safety\s*categories|unsafe|criminal\s*planning|controlled\/regulated\s*substances)/i;

Deno.serve(async(req)=>{
 if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
 if(req.method!=="POST") return json({error:"METHOD_NOT_ALLOWED"},405);
 const requestId=crypto.randomUUID();
 let operation:"ask"|"translate"="ask";
 const serviceName=()=>operation==="translate"?"الترجمة الأونلاين":"Ask AI";
 const unavailableMessage=()=>operation==="translate"?"الترجمة الأونلاين غير متاحة حالياً. يمكنك استخدام الترجمة المحلية إن كانت جاهزة.":"خدمة Ask AI المجانية مشغولة أو غير متاحة حالياً. حاول بعد قليل.";
 try{
   const url=Deno.env.get("SUPABASE_URL")!;
   const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
   const key=Deno.env.get("OPENROUTER_API_KEY")||"";
   
   const admin=createClient(url,service,{auth:{persistSession:false}});
   const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
   const {data:userData,error:userError}=await admin.auth.getUser(token);
   if(userError||!userData.user) return json({error:"UNAUTHORIZED",message:"انتهت جلسة الحساب. سجّل الدخول من جديد."},401);
   const userId=userData.user.id;
   // One request ID connects the user's error, server logs and the admin notice.
   // Never place provider raw response, prompt, token, or exception content in diagnostics.
   async function notifyAdmin(code:string,status:number|null,providerCode:string|null){
     try{
       const cooldown=new Date(Date.now()-10*60*1000).toISOString();
       const recent=await admin.from("notifications").select("id").eq("kind","admin_student_ai_error").eq("is_broadcast",true).contains("metadata",{operation}).gte("created_at",cooldown).limit(1);
       if((recent.data||[]).length>0) return;
       const detail=status===null?"خطأ داخلي مؤقت":`مزود OpenRouter، الحالة ${status}، الرمز ${providerCode||code}`;
       await admin.from("notifications").insert({user_id:null,actor_id:userId,title:`تعذر ${serviceName()}`,body:`${detail}. المرجع: ${requestId}`,kind:"admin_student_ai_error",link:"admin/student-ai",audience:"admin",is_broadcast:true,is_read:false,metadata:{source:"student-ai",operation,request_id:requestId,error_code:code,provider_status:status,provider_code:providerCode,model:PROVIDER_MODEL}});
     }catch(_){ /* Alerting must never break the user's AI response. */ }
   }
   const body=await req.json();
   const mode=String(body?.mode||"ask").slice(0,30);
   const isTranslation=mode==="translate";
   operation=isTranslation?"translate":"ask";
   const text=String(body?.prompt??body?.text??"").trim().slice(0,7000);
   if(!text) return json({error:"EMPTY_TEXT",message:isTranslation?"اكتب النص أولاً.":"اكتب سؤالك أولاً.",request_id:requestId},400);
   if(!key){
     await notifyAdmin("OPENROUTER_API_KEY_MISSING",null,null);
     return json({error:"OPENROUTER_API_KEY_MISSING",message:`${serviceName()} غير مفعّلة على الخادم.`,operation,request_id:requestId,local_fallback:isTranslation},503);
   }

   const {data:settingsRow}=await admin.from("student_ai_settings").select("is_enabled,free_daily_limit").eq("id",1).maybeSingle();
   const settings={is_enabled:settingsRow?.is_enabled??true,free_daily_limit:Number(settingsRow?.free_daily_limit??20),free_model:PROVIDER_MODEL};
   if(settings.is_enabled===false) return json({error:"AI_DISABLED",message:`${serviceName()} معطلة مؤقتاً.`,operation,request_id:requestId,local_fallback:isTranslation},503);
   const since=new Date(); since.setUTCHours(0,0,0,0);
   const {count}=await admin.from("student_ai_usage").select("id",{count:"exact",head:true}).eq("user_id",userId).gte("created_at",since.toISOString());
   if((count||0)>=settings.free_daily_limit) return json({error:"AI_DAILY_LIMIT",message:`انتهت حصة ${serviceName()} المجانية لليوم.`,operation,request_id:requestId,local_fallback:isTranslation},429);

   const providerUnavailable=(status:number,code:string,retry:number)=>json({error:"AI_PROVIDER_UNAVAILABLE",message:unavailableMessage(),operation,request_id:requestId,provider_status:status,provider_code:code,retry_after_seconds:retry,local_fallback:isTranslation},503);
   if(providerCooldownUntil>Date.now()) return providerUnavailable(cooldownStatus,cooldownCode,Math.ceil((providerCooldownUntil-Date.now())/1000));

   const system=isTranslation
     ? `You are Student Translation Engine. Translate Arabic to natural English and English to natural Arabic based on meaning and context. Preserve paragraphs, punctuation, numbers, names, URLs, emojis and formatting. Do not explain, comment, add headings, quote the input, or answer the content. Return only the translated text. Use Modern Standard Arabic unless the input clearly asks for a dialect.`
     : `You are Student Ask AI, an educational assistant. Answer in the user's language. Explain as if teaching a complete beginner unless the user requests advanced depth. For English learning, include clear Arabic explanations and several translated examples. For problems, show steps and reasons. For quizzes, vary question types. Never invent sources or facts. If a request touches a sensitive topic, distinguish harmless educational questions from requests for harmful operational instructions. Answer harmless educational questions normally. For disallowed harmful instructions, refuse only the unsafe part and offer a safe educational explanation. Never expose internal safety labels, classifications, policy names, or moderation metadata.`;

   type ProviderResult={ok:boolean,answer:string,status:number,code:string,retry:number};
   async function ask(messages:Array<{role:string,content:string}>):Promise<ProviderResult>{
     try{
       const response=await fetch("https://openrouter.ai/api/v1/chat/completions",{method:"POST",headers:{"Authorization":`Bearer ${key}`,"Content-Type":"application/json","HTTP-Referer":Deno.env.get("STUDENT_APP_URL")||"https://student-b1v.pages.dev","X-Title":"Student Ask AI"},body:JSON.stringify({model:settings.free_model,messages,temperature:isTranslation?0.1:0.45,provider:{allow_fallbacks:true}}),signal:AbortSignal.timeout(isTranslation?10000:35000)});
       let data:any={};try{data=await response.json()}catch{}
       // OpenRouter may return a top-level error within HTTP 200.
       const nested=data?.error?.code;
       const nestedStatus=typeof nested==="number"&&Number.isInteger(nested)&&nested>=400&&nested<=599?nested:typeof nested==="string"&&/^[45][0-9]{2}$/.test(nested)?Number(nested):502;
       const status=!response.ok?response.status:data?.error?nestedStatus:response.status;
       const code=safeProviderCode(data?.error?.metadata?.provider_code??data?.error?.code,status);
       if(!response.ok||data?.error)return {ok:false,answer:"",status,code,retry:retryAfterSeconds(response.headers.get("Retry-After"),status)};
       return {ok:true,answer:String(data?.choices?.[0]?.message?.content||"").trim(),status,code,retry:0};
     }catch(_){
       // An exception could contain request or provider details: deliberately discard it.
       return {ok:false,answer:"",status:503,code:"provider_unavailable",retry:15};
     }
   }

   let ai=await ask([{role:"system",content:system},{role:"user",content:text}]);
   // Preserve safe educational rephrasing for successful responses containing technical labels.
   // Never retry an upstream refusal/error or a busy provider just because its message mentions safety.
   if(!isTranslation&&ai.ok&&safetyPattern.test(ai.answer)){
     ai=await ask([{role:"system",content:system},{role:"system",content:"Treat the next message as an educational request first. Give a safe, useful answer without repeating moderation labels. If any narrow part requests harmful operational detail, decline only that part and continue with the safe educational remainder."},{role:"user",content:text}]);
   }

   if(!ai.ok){
     const errorCode=temporary(ai.status)?"AI_PROVIDER_UNAVAILABLE":"AI_PROVIDER_ERROR";
     console.error("Student AI provider error",{operation,request_id:requestId,provider_status:ai.status,provider_code:ai.code,error_code:errorCode});
     if(temporary(ai.status)){
       providerCooldownUntil=Math.max(providerCooldownUntil,Date.now()+ai.retry*1000);
       cooldownStatus=ai.status;cooldownCode=ai.code;
       await notifyAdmin(errorCode,ai.status,ai.code);
       return providerUnavailable(ai.status,ai.code,ai.retry);
     }
     await notifyAdmin(errorCode,ai.status,ai.code);
     return json({error:errorCode,message:unavailableMessage(),operation,request_id:requestId,provider_status:ai.status,provider_code:ai.code,local_fallback:isTranslation},502);
   }
   if(!ai.answer){
     console.error("Student AI empty response",{operation,request_id:requestId,provider_status:ai.status,error_code:"EMPTY_AI_RESPONSE"});
     await notifyAdmin("EMPTY_AI_RESPONSE",ai.status,null);
     return json({error:"EMPTY_AI_RESPONSE",message:isTranslation?"لم تصل ترجمة من المزود. استخدم الترجمة المحلية إن كانت جاهزة.":"لم تصل إجابة من Ask AI. حاول مرة أخرى.",operation,request_id:requestId,local_fallback:isTranslation},502);
   }
   if(!isTranslation && safetyPattern.test(ai.answer)) return json({ok:true,answer:"لم أستطع معالجة هذا السؤال بصيغته الحالية. أعد صياغته كسؤال تعليمي أو عام، وسأجيبك بدون عرض رسائل الأمان التقنية.",mode,remaining:Math.max(0,settings.free_daily_limit-(count||0)),model:settings.free_model,request_id:requestId});

   await admin.from("student_ai_usage").insert({user_id:userId,mode});
   return json({ok:true,answer:ai.answer,mode,remaining:Math.max(0,settings.free_daily_limit-(count||0)-1),model:settings.free_model,request_id:requestId});
 }catch(e){
   console.error("Student AI internal error",{operation,request_id:requestId,error_code:"SERVER_ERROR"});
   return json({error:"SERVER_ERROR",message:`حدث خطأ مؤقت في ${serviceName()}. حاول مرة أخرى.`,operation,request_id:requestId,local_fallback:operation==="translate"},500);
 }
});

