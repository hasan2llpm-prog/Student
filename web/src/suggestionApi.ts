import {rpc} from './productionClient'
export const suggestionCategories=[['issue','حل مشكلة'],['feature','إضافة ميزة'],['section','إضافة قسم'],['other','اقتراح آخر']] as const
export type SuggestionCategory=typeof suggestionCategories[number][0]
export type Suggestion={id:string;category:SuggestionCategory;body:string;created_at:string;reply:string|null;replied_at:string|null}
export type AdminSuggestion=Suggestion&{user_id:string;username:string|null;full_name:string|null}
export type SuggestionInbox={rows:AdminSuggestion[];pending_count:number}
export const listMine=(offset:number)=>rpc<Suggestion[]>('student_suggestion_mine_v1',{p_offset:offset})
export const submitSuggestion=(request:string,category:SuggestionCategory,body:string)=>rpc<string>('student_suggestion_submit_v1',{p_request:request,p_category:category,p_body:body})
export const listInbox=(status:'pending'|'replied',offset:number)=>rpc<SuggestionInbox>('student_suggestion_admin_inbox_v1',{p_status:status,p_offset:offset})
export const replySuggestion=(id:string,reply:string)=>rpc<boolean>('student_suggestion_admin_reply_v1',{p_id:id,p_reply:reply})
export const categoryLabel=(c:SuggestionCategory)=>suggestionCategories.find(([v])=>v===c)?.[1]||'اقتراح'
export function suggestionError(e:unknown){
 const m=String((e as {message?:string})?.message||e||'')
 if(m.includes('suggestion_rate_limit'))return 'يمكن إرسال 5 اقتراحات كل 24 ساعة. حاول لاحقاً.'
 if(m.includes('suggestion_disabled'))return 'إرسال الاقتراحات متوقف مؤقتاً.'
 if(m.includes('suggestion_auth_required')||m.includes('admin_required')||m.includes('permission denied'))return 'لا تملك صلاحية تنفيذ العملية.'
 if(m.includes('suggestion_invalid'))return 'تحقق من نوع الاقتراح وطول النص.'
 if(m.includes('suggestion_already_replied'))return 'تم الرد على هذا الاقتراح بالفعل. حدّث القائمة.'
 return 'تعذر إكمال العملية. تحقق من الاتصال وحاول مجدداً.'
}
