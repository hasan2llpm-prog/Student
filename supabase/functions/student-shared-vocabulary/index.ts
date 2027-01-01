import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

// The public response and stored row never contain a user ID, personal source text,
// provider debug information, or the client's own translation.
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(status:string,code=200)=>new Response(JSON.stringify({status}),{status:code,headers:{...CORS,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
export function eligibleToken(value:unknown):string|null{
 if(typeof value!=="string")return null;
 const token=value.trim();
 return /^[a-z]{2,40}$/.test(token)?token:null;
}
export function dictionaryMeaning(value:unknown):string|null{
 if(typeof value!=="string")return null;
 const meaning=value.trim().replace(/ +/g," ");
 if(meaning.length<2||meaning.length>120||meaning.split(" ").length>10||!/[ء-ي]/u.test(meaning)||!/^[ء-يً-ٰٟ ،؛.()/-]+$/u.test(meaning))return null;
 return meaning;
}
async function readWord(req:Request):Promise<string|null>{
 if(Number(req.headers.get("content-length")||0)>256||!req.body)return null;
 const reader=req.body.getReader();const decoder=new TextDecoder("utf-8",{fatal:true});let size=0,body="";
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256){await reader.cancel();return null}body+=decoder.decode(value,{stream:true})}
 const parsed=JSON.parse(body+decoder.decode());
 if(!parsed||Object.keys(parsed).length!==1)return null;
 return eligibleToken(parsed.word);
 }catch{return null}finally{reader.releaseLock()}
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:CORS});
 if(req.method!=="POST")return json("method_not_allowed",405);
 const token=(req.headers.get("Authorization")||"").match(/^Bearer\s+(\S+)$/i)?.[1];
 if(!token)return json("unauthorized",401);
 const word=await readWord(req);if(!word)return json("not_eligible",400);
 const uidDeadline=AbortSignal.timeout(8500),signal=AbortSignal.any([uidDeadline,req.signal]);
 try{
  const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),apiKey=Deno.env.get("SUPABASE_ANON_KEY")||Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if(!url||!service||!apiKey)return json("unavailable",503);
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:init?.signal?AbortSignal.any([signal,init.signal]):signal})}});
  const {data:identity,error:authError}=await admin.auth.getUser(token);
  if(authError||!identity?.user?.id)return json("unauthorized",401);
  const user=identity.user.id;
  const {data:reservation,error:reserveError}=await admin.rpc("student_shared_vocab_reserve_v1",{p_user:user,p_word:word});
  if(reserveError||typeof reservation!=="string")return json("unavailable",503);
  if(reservation!=="reserved")return json(reservation);
  // Independent translation of only the dictionary token; do not trust arbitrary
  // Arabic text supplied by a browser. Reuse the existing free quota/flag handling.
  let meaning:string|null=null;
  for(const [name,engine] of [["student-translate-gemini","Gemini"],["student-translate","MyMemory"]]){
   if(signal.aborted)break;
   try{
    const response=await fetch(url+"/functions/v1/"+name,{method:"POST",headers:{apikey:apiKey,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({text:word,source:"en",target:"ar"}),cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(3000)])});
    if(!response.ok)continue;
    const p=await response.json();
    if(p?.ok!==true||p.engine!==engine)continue;
    meaning=dictionaryMeaning(p.answer);if(meaning)break;
   }catch{/* free provider unavailable; try the existing fallback */}
  }
  if(!meaning||signal.aborted)return json("unavailable",503);
  const {data:result,error:publicationError}=await admin.rpc("student_shared_vocab_publish_v1",{p_user:user,p_word:word,p_meaning_ar:meaning});
  if(publicationError||typeof result!=="string")return json("unavailable",503);
  return json(result);
 }catch{return json("unavailable",503)}
});
