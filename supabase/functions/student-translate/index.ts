import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...CORS,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const fail=(error:string,message:string,status:number)=>json({error,message,local_fallback:true},status);
const unavailable=()=>fail("TRANSLATION_PROVIDER_UNAVAILABLE","الترجمة الأونلاين غير متاحة الآن. استخدم الترجمة المحلية إن كانت جاهزة.",503);
const quota=()=>fail("TRANSLATION_QUOTA","انتهت الحصة المجانية المشتركة للترجمة اليوم. استخدم الترجمة المحلية.",429);
const rate=()=>fail("TRANSLATION_RATE_LIMIT","خدمة الترجمة المجانية مشغولة حالياً. استخدم الترجمة المحلية أو حاول لاحقاً.",429);
const tooLong=()=>fail("TRANSLATION_TOO_LONG","قسّم النص إلى مقاطع قصيرة لا تتجاوز 500 بايت، وفقرة واحدة لكل طلب.",413);
const unauthorized=()=>fail("UNAUTHORIZED","سجّل الدخول لاستخدام الترجمة الأونلاين.",401);
// Advisory per-isolate cooldown protects the free endpoint from repeated known failures.
let cooldownUntil=0;
let cooldownKind:"quota"|"rate"="rate";

function decodeEntities(text:string):string {
 const named:Record<string,string>={amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\u00a0"};
 return text.replace(/&(#(?:x[0-9a-f]{1,6}|[0-9]{1,7})|amp|lt|gt|quot|apos|nbsp);/gi,(match,value)=>{
  const key=value.toLowerCase();
  if(key[0]!=="#")return named[key]??match;
  const cp=key.startsWith("#x")?parseInt(key.slice(2),16):parseInt(key.slice(1),10);
  if(!Number.isInteger(cp)||cp<=0||cp>0x10ffff||(cp>=0xd800&&cp<=0xdfff))return match;
  return String.fromCodePoint(cp);
 }); // Plain text only. Never evaluate or render as HTML.
}
function providerQuota(data:any):boolean{
 if(data?.quotaFinished===true||data?.quotaFinished===1||data?.quotaFinished==="true"||data?.quotaFinished==="1")return true;
 const warning=[typeof data?.responseDetails==="string"?data.responseDetails:"",typeof data?.responseData?.translatedText==="string"?data.responseData.translatedText:"",typeof data?.warning==="string"?data.warning:""].join(" ");
 return /YOU USED ALL AVAILABLE FREE TRANSLATIONS|DAILY (?:QUOTA|LIMIT)|QUOTA (?:EXCEEDED|FINISHED)|FREE TRANSLATION LIMIT/i.test(warning);
}
async function readSmallJson(req:Request):Promise<unknown>{
 if(Number(req.headers.get("content-length")||0)>4096||!req.body)throw Error("invalid_body");
 const reader=req.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
 let size=0,body="";
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;
   if(size>4096){await reader.cancel();throw Error("invalid_body");}
   body+=decoder.decode(value,{stream:true});
  }
  return JSON.parse(body+decoder.decode());
 }finally{reader.releaseLock();}
}
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:CORS});
 if(req.method!=="POST")return fail("METHOD_NOT_ALLOWED","طريقة الطلب غير متاحة.",405);
 const authHeader=req.headers.get("Authorization")||"";
 const token=authHeader.match(/^Bearer\s+(\S+)$/i)?.[1];
 if(!token)return unauthorized();
 // Whole request deadline, including auth, quota reservation, and upstream fetch.
 const deadline=AbortSignal.timeout(1900);
 const signal=AbortSignal.any([deadline,req.signal]);
 try{
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!service)return unavailable();
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input:RequestInfo|URL,init?:RequestInit)=>fetch(input,{...init,signal:init?.signal?AbortSignal.any([signal,init.signal]):signal})}});
  const {data:identity,error:authError}=await admin.auth.getUser(token);
  if(authError||!identity?.user?.id)return unauthorized();
  let body:any;
  try{body=await readSmallJson(req);}catch(_){return fail("TRANSLATION_INVALID_TEXT","أدخل نصاً صالحاً للترجمة.",400);}
  if(!body||typeof body.text!=="string"||!body.text.trim())return fail("TRANSLATION_INVALID_TEXT","أدخل نصاً صالحاً للترجمة.",400);
  const {source,target}=body;
  if(!((source==="ar"&&target==="en")||(source==="en"&&target==="ar")))return fail("TRANSLATION_INVALID_LANGUAGE","الترجمة متاحة بين العربية والإنجليزية فقط.",400);
  const text=body.text.trim(),bytes=new TextEncoder().encode(text).byteLength;
  // Provider terms allow one paragraph per request, not a whole document.
  if(bytes<1||bytes>500||/[\r\n\u2028\u2029]/.test(text))return tooLong();
  if(cooldownUntil>Date.now())return cooldownKind==="quota"?quota():rate();
  if(signal.aborted)return unavailable();
  const {data:reservation,error:reserveError}=await admin.rpc("student_translation_reserve_v1",{p_user:identity.user.id,p_chars:Array.from(text).length});
  if(reserveError||!reservation)return unavailable();
  if(!reservation.allowed){
   if(reservation.reason==="quota")return quota();
   if(reservation.reason==="unauthorized")return unauthorized();
   if(reservation.reason==="invalid_size")return tooLong();
   return unavailable();
  }
  if(typeof reservation.de!=="string"||!reservation.de||signal.aborted)return unavailable();
  // The contact email and text leave the server only to the requested free provider.
  // Do not log URLs, raw responses, auth values, prompts, or plaintext.
  const params=new URLSearchParams({q:text,langpair:source+"|"+target,de:reservation.de});
  const response=await fetch("https://api.mymemory.translated.net/get?"+params.toString(),{method:"GET",headers:{Accept:"application/json"},cache:"no-store",redirect:"error",signal});
  let data:any;
  try{data=await response.json();}catch(_){if(response.status===429){cooldownKind="rate";cooldownUntil=Date.now()+30000;return rate();}return unavailable();}
  if(providerQuota(data)){cooldownKind="quota";cooldownUntil=Date.now()+60000;return quota();}
  const apiStatus=typeof data?.responseStatus==="number"?data.responseStatus:typeof data?.responseStatus==="string"&&/^\d{3}$/.test(data.responseStatus)?Number(data.responseStatus):0;
  if(response.status===429||apiStatus===429){cooldownKind="rate";cooldownUntil=Date.now()+30000;return rate();}
  if(!response.ok||apiStatus!==200||data?.warning===true||(typeof data?.warning==="string"&&data.warning.trim()))return unavailable();
  const raw=data?.responseData?.translatedText;
  if([data?.responseDetails,raw].some(v=>typeof v==="string"&&/^\s*MYMEMORY WARNING\b/i.test(v)))return unavailable();
  if(typeof raw!=="string"||!raw.trim()||raw.length>10000)return unavailable();
  const answer=decodeEntities(raw).trim();
  if(!answer)return unavailable();
  return json({ok:true,answer,engine:"MyMemory"});
 }catch(_){return unavailable();} // Never dump exception content (it can contain the URL).
});
