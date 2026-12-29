import {rpc} from './productionClient'
export type GradeMode='student'|'teacher'
export type GradeRow={id:string;label:string;section:string;grades:Record<string,number>;version:number;updated_at?:string}
export type GradeResult={ok?:boolean;error?:string;pin_enabled?:boolean;modes?:GradeMode[];token?:string;rows?:GradeRow[];row?:GradeRow;retry_after?:number;maxima?:Record<string,number>}
export type GradeArgs={p_token?:string|null;p_pin?:string|null;p_new_pin?:string|null;p_mode?:GradeMode;p_row?:GradeRow|{id:string;version:number}|Record<string,number>}
export const gradeAction=(action:string,args:GradeArgs={})=>rpc<GradeResult>('student_private_grades_v1',{p_action:action,...args})
export const gradeError=(code:unknown)=>{
 const s=String((code as {message?:string})?.message||code||'')
 if(s.includes('wrong_pin'))return 'رمز الأمان غير صحيح.'
 if(s.includes('rate_limited'))return 'محاولات كثيرة. انتظر 5 دقائق ثم أعد المحاولة.'
 if(s.includes('invalid_pin'))return 'الرمز يجب أن يتكون من 6 إلى 12 رقماً.'
 if(s.includes('max_below_existing'))return 'الدرجة الكاملة أقل من درجة محفوظة. عدّل الدرجة المحفوظة أولاً.'
 if(s.includes('conflict'))return 'تغيّر السجل في جهاز آخر. أعد تحميله قبل التعديل.'
 if(s.includes('grades_limit'))return 'بلغت الحد الأقصى للسجل.'
 if(s.includes('grades_invalid'))return 'تحقق من الاسم والدرجات والغياب.'
 if(s.includes('locked'))return 'انتهت مدة فتح القفل. أدخل الرمز مرة أخرى.'
 if(s.includes('session_required'))return 'أعد تسجيل الدخول لتفعيل قفل الأمان.'
 if(s.includes('grades_disabled'))return 'قسم درجاتي غير متاح حالياً.'
 return 'تعذر إكمال العملية. تحقق من الاتصال وحاول مجدداً.'
}
