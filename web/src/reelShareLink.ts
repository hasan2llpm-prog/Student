/** Only canonical Student links identify a reel. Never propagate a media URL or a signing token. */
const UUID='[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}'
const valid=new RegExp('^'+UUID+'$','i')
const canonical=new RegExp('(?:^|\\s)https:\\/\\/student-b1v\\.pages\\.dev\\/\\?reel=('+UUID+')(?=$|\\s)','i')
export const reelShareUrl=(id:string)=>{if(!valid.test(id))throw Error('Invalid reel');return 'https://student-b1v.pages.dev/?reel='+id.toLowerCase()}
export const reelShareText=(id:string)=>'ريلز Student\n'+reelShareUrl(id)
export function sharedReelId(body:string|null|undefined){return body?.match(canonical)?.[1]?.toLowerCase()??null}
export function isReelShareOnly(body:string|null|undefined){const id=sharedReelId(body);if(!id||!body)return false;const value=body.trim().toLowerCase();return value===reelShareUrl(id).toLowerCase()||value===reelShareText(id).toLowerCase()}
export function signedReelThumbnail(s:string){try{const u=new URL(s);return u.protocol==='https:'&&u.hostname==='ik.imagekit.io'&&!u.username&&!u.password&&!u.port?s:''}catch{return ''}}
