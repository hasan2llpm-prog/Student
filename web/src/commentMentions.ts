export type MentionToken={start:number;end:number;query:string}
/** Only a token beside the live caret is replaced. Skip emails and embedded @. */
export function mentionAt(text:string,caret:number):MentionToken|null{
 const end=Math.max(0,Math.min(caret,text.length)),before=text.slice(0,end)
 const match=before.match(/(?:^|[^\p{L}\p{N}\p{M}_.@])@([\p{L}\p{N}\p{M}_.]{0,64})$/u)
 if(!match)return null
 const query=match[1],tail=text.slice(end).match(/^[\p{L}\p{N}\p{M}_.]*/u)?.[0]??''
 return {start:end-query.length-1,end:end+tail.length,query}
}
export function replaceMention(text:string,token:MentionToken,username:string){
 if(!/^[A-Za-z0-9_.]{1,64}$/.test(username))return null
 const piece='@'+username+' ',value=text.slice(0,token.start)+piece+text.slice(token.end).replace(/^ /,'')
 return {value,caret:token.start+piece.length}
}
export function commentParts(text:string){const pattern=/(^|[^\p{L}\p{N}\p{M}_.@])(@[A-Za-z0-9_.]{1,64})(?![A-Za-z0-9_.])/gu;const parts:{text:string;mention:boolean}[]=[];let at=0;for(const m of text.matchAll(pattern)){const start=m.index!+m[1].length;if(start>at)parts.push({text:text.slice(at,start),mention:false});parts.push({text:m[2],mention:true});at=start+m[2].length}if(at<text.length)parts.push({text:text.slice(at),mention:false});return parts}
