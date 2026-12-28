import {normalizeReferralCode,validReferralCode} from './studentReferral'
const LINK='https://hasan2llpm-prog.github.io/Student/invite.html'
const STORAGE='student-pending-invite-v1',MAX_AGE=7*24*60*60*1000
export const INVITE_EVENT='student-invite-code'
export function inviteShareUrl(raw:string){const code=normalizeReferralCode(raw);if(!validReferralCode(code))throw Error('invalid referral');return LINK+'#ref='+encodeURIComponent(code)}
export function pendingInviteCode(){try{const value=JSON.parse(localStorage.getItem(STORAGE)||'null');if(typeof value?.code==='string'&&validReferralCode(value.code)&&Number.isFinite(value.at)&&Date.now()>=value.at&&Date.now()-value.at<MAX_AGE)return value.code;localStorage.removeItem(STORAGE)}catch{}return ''}
export function receiveInviteLink(raw:string){let url:URL;try{url=new URL(raw)}catch{return false}if(url.protocol!=='student:'||url.hostname!=='reset-password'||url.searchParams.get('flow')!=='referral')return false
 const code=normalizeReferralCode(url.searchParams.get('code')||'');if(!validReferralCode(code))return true
 try{localStorage.setItem(STORAGE,JSON.stringify({at:Date.now(),code}));window.dispatchEvent(new Event(INVITE_EVENT))}catch{}
 return true
}
export function clearPendingInvite(){try{localStorage.removeItem(STORAGE)}catch{}}
export async function copyInviteUrl(url:string){try{await navigator.clipboard.writeText(url);return true}catch{}
 const el=document.createElement('textarea');el.value=url;el.readOnly=true;el.style.position='fixed';el.style.opacity='0';document.body.appendChild(el);el.select();try{return document.execCommand('copy')}catch{return false}finally{el.remove()}
}
