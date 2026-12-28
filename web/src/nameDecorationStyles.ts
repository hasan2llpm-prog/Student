// Cosmetic presentation only. No changes to stored identity, search terms, or username.
export const nameFonts={normal:'الخط العادي',bold:'نسخ عصري (Sans)',heavy:'كوفي',book:'نسخ كلاسيكي',decorative:'نستعليق',elongated:'حروف ممتدة',sparkles:'نجوم لامعة',heart:'قلوب رقيقة',leaves:'غصون أنيقة',quotes:'أقواس زخرفية',classic_bold:'كلاسيكي عريض',classic_italic:'كلاسيكي مائل',dots:'حبات لؤلؤ'} as const;
export type NameFont=keyof typeof nameFonts;
export const isNameFont=(font:unknown):font is NameFont=>typeof font==='string'&&Object.prototype.hasOwnProperty.call(nameFonts,font);
export const ornaments:Partial<Record<NameFont,readonly [string,string]>>={sparkles:['✦','✧'],heart:['♡','♡'],leaves:['❧','☙'],quotes:['«','»'],dots:['·','·']};
// Add up to three display-only kashidas between connecting Arabic characters.
// Never insert in lam-alif ligatures, inside Latin/number runs, or around combining marks.
const joinsAfter=/^[ئبتثجحخسشصضطظعغفقكلمنهيى]$/u, joinsBefore=/^[اآأإئبتثجحخدذرزسشصضطظعغفقكلمنهويىة]$/u;
export function elongatedName(name:string){const chars=Array.from(name);let count=0;return chars.map((c,i)=>{const next=chars[i+1];if(count<3&&next&&joinsAfter.test(c)&&joinsBefore.test(next)&&!(c==='ل'&&/^[اآأإ]$/u.test(next))){count++;return c+'ـ'}return c}).join('')}
