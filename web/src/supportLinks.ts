export type SupportLinkKind='telegram'|'whatsapp'
/** Accept only the real secure service origin and one safe account identifier. */
export function normalizeSupportLink(value:string,kind:SupportLinkKind):string{
 let s=value.trim();if(!s)return '';
 const host=kind==='telegram'?'t.me':'wa.me';
 if(s.toLowerCase().startsWith(host+'/'))s='https://'+s
 const pattern=kind==='telegram'?/^https:\/\/t\.me\/[a-z0-9_]{4,64}\/?$/i:/^https:\/\/wa\.me\/(?:[1-9][0-9]{6,14}|[a-z][a-z0-9_.]{2,34})\/?(?:\?s=t)?$/i
 if(!pattern.test(s))throw Error(kind==='telegram'?'invalid_support_telegram':'invalid_support_whatsapp')
 return s.replace(/^https:\/\/[^/]+\//i,'https://'+host+'/')
}
export function safeSupportLink(value:string|null|undefined,kind:SupportLinkKind){try{return normalizeSupportLink(value||'',kind)}catch{return ''}}
