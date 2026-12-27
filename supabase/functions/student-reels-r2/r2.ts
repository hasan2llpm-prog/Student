// All R2 credentials remain on this trusted server. No public staging objects.
export type R2Config={account:string;access:string;secret:string;bucket:string}
const utf8=new TextEncoder(),hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const encode=(s:string)=>encodeURIComponent(s).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase());
const sha=async(s:string)=>hex(await crypto.subtle.digest("SHA-256",utf8.encode(s)));
async function hmac(k:BufferSource,s:string){return crypto.subtle.sign("HMAC",await crypto.subtle.importKey("raw",k,{name:"HMAC",hash:"SHA-256"},false,["sign"]),utf8.encode(s))}
export async function presign(c:R2Config,method:"GET"|"PUT"|"DELETE"|"HEAD",key:string,expires:number,length?:number,mime?:string,now=new Date()){
  if(!/^[a-f0-9]{32}$/i.test(c.account)||!c.access||!c.secret||!/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.bucket)||(!key&&method!=="HEAD")||!Number.isInteger(expires)||expires<1||expires>600)throw Error("storage_unavailable");
  if(method==="PUT"&&(!Number.isSafeInteger(length)||length!<1||!mime))throw Error("storage_invalid_size");
  const host=c.account+".r2.cloudflarestorage.com",path="/"+encode(c.bucket)+(key?"/"+key.split("/").map(encode).join("/"):"");
  const stamp=now.toISOString().replace(/[:-]|\.\d{3}/g,""),day=stamp.slice(0,8),scope=day+"/auto/s3/aws4_request";
  const headers:Record<string,string>={host};
  if(method==="PUT"){headers["content-length"]=String(length);headers["content-type"]=mime!}
  const names=Object.keys(headers).sort();
  const params:Record<string,string>={"X-Amz-Algorithm":"AWS4-HMAC-SHA256","X-Amz-Credential":c.access+"/"+scope,"X-Amz-Date":stamp,"X-Amz-Expires":String(expires),"X-Amz-SignedHeaders":names.join(";")};
  const query=Object.keys(params).map(k=>[encode(k),encode(params[k])]).sort((a,b)=>a[0]<b[0]?-1:1).map(([k,v])=>k+"="+v).join("&");
  const canonical=[method,path,query,names.map(n=>n+":"+headers[n]+"\n").join(""),names.join(";"),"UNSIGNED-PAYLOAD"].join("\n");
  const kd=await hmac(utf8.encode("AWS4"+c.secret),day),kr=await hmac(kd,"auto"),ks=await hmac(kr,"s3"),sign=await hmac(ks,"aws4_request");
  const signature=hex(await hmac(sign,["AWS4-HMAC-SHA256",stamp,scope,await sha(canonical)].join("\n")));
  return "https://"+host+path+"?"+query+"&X-Amz-Signature="+signature
}
export async function readBounded(c:R2Config,key:string,size:number,mime:string){
  const response=await fetch(await presign(c,"GET",key,60),{signal:AbortSignal.timeout(20000),redirect:"error"});
  if(!response.ok||Number(response.headers.get("content-length"))!==size||response.headers.get("content-type")?.split(";")[0]!==mime||!response.body){await response.body?.cancel();throw Error("upload_incomplete")}
  const bytes=new Uint8Array(size),reader=response.body.getReader();let offset=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(offset+value.length>size)throw Error("upload_invalid");bytes.set(value,offset);offset+=value.length}if(offset!==size)throw Error("upload_incomplete");return bytes}finally{await reader.cancel().catch(()=>{})}
}
export async function putVerified(c:R2Config,key:string,bytes:Uint8Array,mime:string){
  const r=await fetch(await presign(c,"PUT",key,60,bytes.byteLength,mime),{method:"PUT",headers:{"Content-Type":mime},body:new Uint8Array(bytes).buffer,signal:AbortSignal.timeout(20000),redirect:"error"});if(!r.ok)throw Error("storage_unavailable");await r.body?.cancel()
}
export async function erase(c:R2Config,key:string){const r=await fetch(await presign(c,"DELETE",key,60),{method:"DELETE",signal:AbortSignal.timeout(10000),redirect:"error"});await r.body?.cancel();if(!r.ok&&r.status!==404)throw Error("storage_unavailable")}
