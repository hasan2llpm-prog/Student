import {createContext,useContext,type ReactNode} from 'react'
import * as lab from './stageChatApi'
import * as original from './productionChatApi'
import {staging} from './stagingClient'
import {production,imageUrl} from './productionClient'
type Backend={api:typeof lab & {clearMine?:(thread:string)=>Promise<unknown>};client:typeof staging;originalMode:boolean;avatar:(path:string)=>Promise<string>;channels:{cleared:string;activity:string;options:string;reactions:string}}
const labBackend:Backend={api:lab,client:staging,originalMode:false,avatar:async path=>(await staging.storage.from('student-lab-avatars').createSignedUrl(path,600)).data?.signedUrl??'',channels:{cleared:'lab_chat_cleared',activity:'lab_chat_activity',options:'lab_chat_options',reactions:'lab_chat_reactions'}}
const originalBackend:Backend={api:original,client:production,originalMode:true,avatar:async path=>imageUrl(path)||(/^[0-9a-f-]{36}\/[a-zA-Z0-9_.-]+$/.test(path)?production.storage.from('avatars').getPublicUrl(path).data.publicUrl:''),channels:{cleared:'student_preview_chat_cleared',activity:'student_preview_chat_presence',options:'student_preview_chat_options',reactions:'student_message_reactions'}}
const Context=createContext<Backend>(labBackend)
export const useChatBackend=()=>useContext(Context)
export function ChatBackendProvider({children,originalMode=false}:{children:ReactNode;originalMode?:boolean}){return <Context.Provider value={originalMode?originalBackend:labBackend}>{children}</Context.Provider>}

export function originalChatError(e:unknown){const m=String((e as Error)?.message||e).toLowerCase();if(/[؀-ۿ]/.test(m))return String((e as Error)?.message||e);if(m.includes("blocked")||m.includes("member_unavailable"))return "لا يمكن التواصل مع هذا الحساب.";if(m.includes("owner_only")||m.includes("admin_only")||m.includes("protected_member")||m.includes("permission")||m.includes("denied"))return "لا تملك الصلاحية لتنفيذ هذا الإجراء.";if(m.includes("invalid_group")||m.includes("invalid_avatar"))return "تحقق من بيانات المجموعة أو القناة.";if(m.includes("network")||m.includes("fetch"))return "تحقق من اتصال الإنترنت.";if(m.includes("invalid_file"))return "نوع الملف أو حجمه غير مدعوم.";return "تعذرت العملية، حاول مرة أخرى."}
