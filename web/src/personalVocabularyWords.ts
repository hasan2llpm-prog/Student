/** Only a single plain word is eligible; never save sentences, emails, links or identifiers. */
export function personalWord(value:string){const text=value.trim();return /^[a-z]{2,40}$/.test(text)?text:null}
export function personalMeaning(value:string){const text=value.trim().replace(/\s+/gu,' ');return text.length>=2&&text.length<=120&&text.split(' ').length<=10&&/[\p{Script=Arabic}]/u.test(text)&&/^[\p{Script=Arabic}\p{M} ،؛،.()/-]+$/u.test(text)?text:null}
/** Dictionary includes slash-separated variants in some rows. Fail closed without all 5000. */
export function outsideOxford(word:string,rows:{word:string}[]){return rows.length===5000&&!rows.some(r=>r.word.split(' / ').some(v=>v.trim().toLowerCase()===word))}
