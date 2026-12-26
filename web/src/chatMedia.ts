// Storage accepts a finite allowlist. Mobile pickers often return a blank or
// generic MIME, so normalize by a known extension without admitting executables.
const extensions:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',mp4:'video/mp4',webm:'video/webm',m4a:'audio/mp4',mp3:'audio/mpeg',ogg:'audio/ogg',oga:'audio/ogg',pdf:'application/pdf',txt:'text/plain',doc:'application/msword',ppt:'application/vnd.ms-powerpoint',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'}
const known=new Set([...Object.values(extensions),'audio/webm'])
export const CHAT_MEDIA_LIMIT=20*1024*1024
export const CHAT_MEDIA_ACCEPT='image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,audio/mp4,audio/mpeg,audio/ogg,audio/webm,.jpg,.jpeg,.png,.webp,.gif,.mp4,.webm,.m4a,.mp3,.ogg'
export const CHAT_FILES_ACCEPT='.pdf,.txt,.doc,.docx,.ppt,.pptx'
export function normalizeChatMedia(file:File){
 if(!file.size||file.size>CHAT_MEDIA_LIMIT)throw Error('حجم المرفق يجب أن يكون بين 1 بايت و20 MB.')
 const supplied=file.type.split(';')[0].toLowerCase(),ext=file.name.split('.').at(-1)?.toLowerCase()||''
 const mime=known.has(supplied)?supplied:(!supplied||supplied==='application/octet-stream'||supplied==='audio/x-m4a'||supplied==='audio/m4a')?extensions[ext]:''
 if(!mime)throw Error('نوع المرفق غير مدعوم. اختر صورة أو فيديو أو صوت أو PDF أو Word أو PowerPoint أو TXT.')
 const kind=mime.startsWith('image/')?'image':mime.startsWith('video/')?'video':mime.startsWith('audio/')?'audio':'file'
 return {file:file.type===mime?file:new File([file],file.name,{type:mime,lastModified:file.lastModified}),mime,kind}
}
