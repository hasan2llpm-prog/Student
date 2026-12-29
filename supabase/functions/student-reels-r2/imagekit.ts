// ImageKit adapter: no provider credentials are ever sent to the web application.
// ^ Upload V2 signs the complete form, unlike V1's token + expiry signature.
export type ImageKitConfig={endpoint:string;publicKey:string;privateKey:string};
export const MAX_VIDEO_BYTES=3*1024*1024, MAX_IMAGE_BYTES=512*1024, MAX_THUMB_BYTES=128*1024;
const utf8=new TextEncoder();
const pathPattern=/^student-media-v1\/(?:reels|posts)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:video\.mp4|thumb\.jpg|image\.(?:jpg|png|webp))$/;
const endpointPattern=/^https:\/\/ik\.imagekit\.io\/[A-Za-z0-9_]+$/;
export function validConfiguration(c:ImageKitConfig){return endpointPattern.test(c.endpoint)&&/^public_[A-Za-z0-9+/=]+$/.test(c.publicKey)&&/^private_[A-Za-z0-9+/=]+$/.test(c.privateKey)}
function checkedPath(p:string){if(!pathPattern.test(p))throw Error('invalid_media_path');return p}
function base64url(bytes:Uint8Array){return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
async function hmac(secret:string,value:string,hash:'SHA-1'|'SHA-256'){const k=await crypto.subtle.importKey('raw',utf8.encode(secret),{name:'HMAC',hash},false,['sign']);return new Uint8Array(await crypto.subtle.sign('HMAC',k,utf8.encode(value)))}
export async function signedRead(c:ImageKitConfig,path:string,now=Date.now(),seconds=300,original=false){
 if(!validConfiguration(c))throw Error('storage_unavailable');
 path=checkedPath(path);
 if(!Number.isInteger(seconds)||seconds<1||seconds>600)throw Error('invalid_expiry');
 const expires=Math.floor(now/1000)+seconds;
 const deliveryPath=original?'tr:orig-true/'+path:path;
 const sig=Array.from(await hmac(c.privateKey,deliveryPath+expires,'SHA-1'),b=>b.toString(16).padStart(2,'0')).join('');
 return c.endpoint+'/'+deliveryPath+'?ik-t='+expires+'&ik-s='+sig;
}
// A one-use V2 JWT must be issued only after the server's atomic reservation and rate checks.
export async function signedUpload(c:ImageKitConfig,path:string,mime:string,size:number,now=Date.now()){
 if(!validConfiguration(c))throw Error('storage_unavailable');
 path=checkedPath(path);
 const video=path.endsWith('/video.mp4'), thumb=path.endsWith('/thumb.jpg');
 const allowed=video?'video/mp4':path.endsWith('.png')?'image/png':path.endsWith('.webp')?'image/webp':'image/jpeg';
 const cap=video?MAX_VIDEO_BYTES:thumb?MAX_THUMB_BYTES:MAX_IMAGE_BYTES;
 if(mime!==allowed||!Number.isSafeInteger(size)||size<1||size>cap)throw Error('invalid_media');
 // Form values are server-selected, not taken from untrusted client input.
 // The size ceiling is also checked after upload via authenticated file details.
 const fields={fileName:path.split('/').at(-1)!,folder:'/'+path.slice(0,path.lastIndexOf('/')),useUniqueFileName:"false",overwriteFile:"false",isPrivateFile:"true",checks:`"file.size" <= ${size} AND "file.mime" IN ["${mime}"]`};
 const iat=Math.floor(now/1000),header={alg:'HS256',typ:'JWT',kid:c.publicKey},body={...fields,iat,exp:iat+120};
 const signing=base64url(utf8.encode(JSON.stringify(header)))+'.'+base64url(utf8.encode(JSON.stringify(body)));
 const token=signing+'.'+base64url(await hmac(c.privateKey,signing,'SHA-256'));
 return {url:'https://upload.imagekit.io/api/v2/files/upload',token,fields};
}
function auth(c:ImageKitConfig){if(!validConfiguration(c))throw Error('storage_unavailable');return {Authorization:'Basic '+btoa(c.privateKey+':')}}
export async function verifiedDetails(c:ImageKitConfig,fileId:string,path:string,expectedBytes:number,fetcher=fetch){
 path=checkedPath(path);
 if(!/^[0-9a-f]{24}$/i.test(fileId))throw Error('invalid_file');
 const r=await fetcher('https://api.imagekit.io/v1/files/'+encodeURIComponent(fileId)+'/details',{headers:auth(c),signal:AbortSignal.timeout(8000),redirect:'error'});
 if(!r.ok)throw Error('storage_unavailable');
 const d=await r.json();
 if(d.fileId!==fileId||d.filePath!=='/'+path||Number(d.size)!==expectedBytes||d.isPrivateFile!==true)throw Error('invalid_uploaded_media');
 return d;
}
// Never accept a URL provided by a client. Only fetch the short-lived server-generated path.
export async function verifiedBytes(c:ImageKitConfig,path:string,expected:number,fetcher=fetch){
 const cap=path.endsWith('.mp4')?MAX_VIDEO_BYTES:MAX_IMAGE_BYTES;
 if(!Number.isSafeInteger(expected)||expected<1||expected>cap)throw Error('invalid_media');
 const r=await fetcher(await signedRead(c,path,Date.now(),300,true),{redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok||!r.body)throw Error('storage_unavailable');
 const reader=r.body.getReader(),a=new Uint8Array(expected);let n=0;
 try{while(true){const x=await reader.read();if(x.done)break;if(n+x.value.length>expected)throw Error('invalid_uploaded_media');a.set(x.value,n);n+=x.value.length}
 if(n!==expected)throw Error('invalid_uploaded_media');return a}finally{await reader.cancel().catch(()=>{})}
}
export async function deleteVerified(c:ImageKitConfig,fileId:string,path:string,expected:number,fetcher=fetch){
 // A client-selected fileId is never allowed to delete another reservation's file.
 await verifiedDetails(c,fileId,path,expected,fetcher);
 const r=await fetcher('https://api.imagekit.io/v1/files/'+encodeURIComponent(fileId),{method:'DELETE',headers:auth(c),signal:AbortSignal.timeout(8000),redirect:'error'});
 if(!r.ok&&r.status!==404)throw Error('storage_unavailable');
 return true;
}
export async function listAssetFolder(c:ImageKitConfig,path:string,fetcher=fetch){
 checkedPath(path+'/video.mp4');
 const q=new URL('https://api.imagekit.io/v1/files');
 q.searchParams.set('path','/'+path);q.searchParams.set('type','file');q.searchParams.set('limit','20');
 const r=await fetcher(q,{headers:auth(c),signal:AbortSignal.timeout(10000),redirect:'error'});
 if(!r.ok)throw Error('storage_unavailable');
 const rows=await r.json();if(!Array.isArray(rows)||rows.length>=20)throw Error('storage_unavailable');
 const matching=rows.filter(x=>typeof x.filePath==='string'&&x.filePath.startsWith('/'+path+'/'));
 for(const row of matching){checkedPath(row.filePath.slice(1));if(!/^[0-9a-f]{24}$/i.test(row.fileId||''))throw Error('invalid_file')}
 return matching;
}
export async function eraseAssetFolder(c:ImageKitConfig,path:string,fetcher=fetch){
 for(const item of await listAssetFolder(c,path,fetcher)){
  const r=await fetcher('https://api.imagekit.io/v1/files/'+item.fileId,{method:'DELETE',headers:auth(c),signal:AbortSignal.timeout(8000),redirect:'error'});
  if(!r.ok&&r.status!==404)throw Error('storage_unavailable');
 }
 return true;
}

// The provider confirms original byte count and private path through verifiedDetails.
// Request the byte-preserving original for review; normal playback URLs are unchanged.
export async function verifiedThumbnail(c:ImageKitConfig,path:string,fetcher=fetch){
 if(!checkedPath(path).endsWith('/thumb.jpg'))throw Error('invalid_media');
 const r=await fetcher(await signedRead(c,path,Date.now(),300,true),{headers:{Accept:'image/jpeg'},redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok||!r.body||!(r.headers.get('content-type')||'').toLowerCase().startsWith('image/jpeg'))throw Error('invalid_uploaded_media');
 const reader=r.body.getReader(),a=new Uint8Array(MAX_THUMB_BYTES);let n=0;
 try{while(true){const x=await reader.read();if(x.done)break;if(n+x.value.length>MAX_THUMB_BYTES)throw Error('invalid_uploaded_media');a.set(x.value,n);n+=x.value.length}if(!n)throw Error('invalid_uploaded_media');return a.slice(0,n)}finally{await reader.cancel().catch(()=>{})}
}
