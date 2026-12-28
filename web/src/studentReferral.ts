import {rpc} from './productionClient'
export function normalizeReferralCode(input:string){
 return input.normalize('NFKC').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).trim()
}
export const validReferralCode=(value:string)=>/^[1-9]([0-9]{0,4}|[0-9]{6,18})$/.test(value)
export type ReferralSummary={enabled:false}|{enabled:true;code:string;registered:number;completed:number;xp:number;standard_code:string;official_code?:string|null;official_kind?:'owner'|'staff'|null;premium_code?:string|null}
export const getReferralSummary=()=>rpc<ReferralSummary>('student_my_referral_v1')
export const referralSignupEnabled=()=>rpc<boolean>('student_referral_signup_enabled_v1')

export const validateReferralCode=(p_code:string)=>rpc<boolean>('student_referral_code_validate_v1',{p_code})
export type ShortReferralCode={code:string;price_iqd:number|null;state?:'available'|'archived'|'claimed';official_kind?:'owner'|'staff'|null;official_username?:string|null}
export const referralCatalog=()=>rpc<ShortReferralCode[]>('student_referral_catalog_v1')
export type ReferralAdminState={xp_bonus:number;codes:ShortReferralCode[]}
export const referralAdmin=()=>rpc<ReferralAdminState>('student_referral_admin_v1')
export const setReferralBonus=(p_xp:number)=>rpc('student_referral_admin_bonus_v1',{p_xp})
export const saveShortCode=(p_code:string,p_price:number|null)=>rpc('student_referral_admin_short_save_v1',{p_code,p_price})
export const archiveShortCode=(p_code:string)=>rpc('student_referral_admin_short_archive_v1',{p_code})
export const claimShortCode=(p_code:string)=>rpc('student_referral_admin_short_claim_v1',{p_code})
