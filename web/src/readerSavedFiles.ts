/** Device-only account library. No network client, URLs, user secrets or document text. */
export const readerFileLimit=20
export const readerFileSizeLimit=20*1024*1024
export const readerTotalLimit=80*1024*1024
const database='student-reader-files-v1'
const storeName='files'
export type ReaderSavedFile={id:string;name:string;type:string;size:number;lastModified:number;savedAt:number}
type StoredFile=ReaderSavedFile&{owner:string;blob:Blob}
export const readerLibraryAccount=(uid:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uid)
export const readerSupportedFile=(file:File)=>/\.(pdf|docx|txt|pptx|jpe?g|png|webp)$/i.test(file.name)
function req<T>(r:IDBRequest<T>){return new Promise<T>((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error??Error('storage_failed'))})}
function db(){return new Promise<IDBDatabase>((resolve,reject)=>{const request=indexedDB.open(database,1)
 request.onupgradeneeded=()=>{const d=request.result;if(!d.objectStoreNames.contains(storeName)){const s=d.createObjectStore(storeName,{keyPath:['owner','id']});s.createIndex('owner','owner',{unique:false})}}
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error??Error('storage_failed'));request.onblocked=()=>reject(Error('storage_blocked'))
})}
function requireOwner(uid:string){if(!readerLibraryAccount(uid))throw Error('account_required');return uid.toLowerCase()}
async function transaction<T>(mode:IDBTransactionMode,action:(s:IDBObjectStore)=>Promise<T>){
 const d=await db(),tx=d.transaction(storeName,mode)
 const done=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error??Error('storage_failed'));tx.onabort=()=>reject(tx.error??Error('storage_aborted'))})
 // Attach immediately; abort and failure can arrive before an individual request completes.
 void done.catch(()=>{})
 try{const result=await action(tx.objectStore(storeName));await done;return result}
 catch(e){try{tx.abort()}catch{}await done.catch(()=>{});throw e}finally{d.close()}
}
function meta(r:StoredFile):ReaderSavedFile{return {id:r.id,name:r.name,type:r.type,size:r.size,lastModified:r.lastModified,savedAt:r.savedAt}}
async function fileIdentity(file:File){
 try{const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());return 'sha256:'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')}
 catch{return 'meta:'+JSON.stringify([file.name,file.size,file.lastModified])}
}
function fileError(file:File){
 if(!readerSupportedFile(file)||file.name.length>240)return 'invalid_file'
 if(!file.size||file.size>readerFileSizeLimit)return 'file_size'
 return ''
}
export function listReaderFiles(uid:string):Promise<ReaderSavedFile[]>{
 const owner=requireOwner(uid)
 return transaction('readonly',async s=>(await req(s.index('owner').getAll(owner)) as StoredFile[])
  .map(meta).sort((a,b)=>b.savedAt-a.savedAt||a.id.localeCompare(b.id)))
}
export async function saveReaderFile(uid:string,file:File):Promise<{item:ReaderSavedFile;existing:boolean}>{
 const owner=requireOwner(uid),bad=fileError(file);if(bad)throw Error(bad)
 const id=await fileIdentity(file)
 // Single write transaction reflects concurrent app tabs and cannot exceed bounds.
 return transaction('readwrite',async s=>{
  const already=await req(s.get([owner,id])) as StoredFile|undefined
  if(already)return {item:meta(already),existing:true}
  const files=await req(s.index('owner').getAll(owner)) as StoredFile[]
  if(files.length>=readerFileLimit)throw Error('count_limit')
  if(files.reduce((size,r)=>size+r.size,0)+file.size>readerTotalLimit)throw Error('total_limit')
  const row:StoredFile={owner,id,name:file.name,type:file.type,size:file.size,lastModified:file.lastModified,savedAt:Date.now(),blob:file.slice()}
  await req(s.add(row));return {item:meta(row),existing:false}
 })
}
export function openReaderFile(uid:string,id:string):Promise<File>{
 const owner=requireOwner(uid)
 return transaction('readonly',async s=>{
  const row=await req(s.get([owner,id])) as StoredFile|undefined
  if(!row||!(row.blob instanceof Blob)||row.blob.size!==row.size)throw Error('file_missing')
  return new File([row.blob],row.name,{type:row.type,lastModified:row.lastModified})
 })
}
export async function deleteReaderFile(uid:string,id:string):Promise<void>{
 const owner=requireOwner(uid)
 await transaction('readwrite',async s=>{await req(s.delete([owner,id]))})
}
export function readerFileSize(bytes:number){return bytes>=1024*1024?`${(bytes/(1024*1024)).toFixed(1)} MB`:`${Math.max(1,Math.ceil(bytes/1024))} KB`}
export function readerStorageError(e:unknown){
 const message=e instanceof Error?e.message:String(e)
 if(message==='count_limit')return 'وصلت إلى 20 ملفاً محفوظاً. احذف ملفاً أولاً.'
 if(message==='total_limit')return 'وصلت إلى حد المكتبة (80 ميغابايت). احذف ملفاً أولاً.'
 if(message==='account_required')return 'سجل الدخول لاستخدام مكتبة ملفاتك الخاصة.'
 if(message==='invalid_file')return 'صيغة الملف أو اسمه غير مدعوم.'
 if(message==='file_size')return 'الملف يجب ألا يتجاوز 20 ميغابايت.'
 if(message==='file_missing')return 'الملف لم يعد محفوظاً على هذا الجهاز.'
 return 'تعذر الوصول إلى تخزين الجهاز. جرّب مجدداً وتحقق من المساحة المتاحة.'
}
