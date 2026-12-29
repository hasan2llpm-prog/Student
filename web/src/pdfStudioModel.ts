export type StudioFont='naskh'|'sans'|'kufi'
export type StudioDirection='auto'|'rtl'|'ltr'
export type StudioBorder='classic'|'double'|'dotted'|'geometric'|'none'
export type StudioIcon='book'|'star'|'check'|'idea'|'heart'
export type StudioAlign='auto'|'right'|'center'|'left'
export type StudioTextStyle={bold:boolean;italic:boolean;underline:boolean;highlight:string|null;align:StudioAlign}
export type StudioBlockKind='text'|'box'|'shape'|'icon'|'mind'
export type StudioPaint={from:string;to:string;gradient:boolean}
export type StudioBlock={id:string;kind:StudioBlockKind;title:string;text:string;size:number;color:string;style:StudioTextStyle;fill:StudioPaint;edge:StudioPaint;radius:number;shadow:boolean;shape:'rectangle'|'circle'|'card';icon:StudioIcon;layout:'mind'|'flow'}
export type StudioDoc={title:string;header:string;footer:string;font:StudioFont;direction:StudioDirection;size:number;leading:number;color:string;background:StudioPaint;border:StudioBorder;borderColor:string;margin:number;numbers:boolean;blocks:StudioBlock[]}
export const A4={width:595.28,height:841.89}
export const studioFonts:Record<StudioFont,{name:string;path:string}>={
 naskh:{name:'النسخ - Noto Naskh',path:'/pdf-studio/NotoNaskhArabic-Regular.ttf'},
 sans:{name:'العصري - Noto Sans',path:'/pdf-studio/NotoSansArabic-Regular.ttf'},
 kufi:{name:'الكوفي - Noto Kufi',path:'/pdf-studio/NotoKufiArabic-Regular.ttf'}
}
const hex=(x:unknown,fallback:string)=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)?x.toLowerCase():fallback
const num=(x:unknown,min:number,max:number,def:number)=>typeof x==='number'&&Number.isFinite(x)?Math.max(min,Math.min(max,x)):def
const str=(x:unknown,max:number)=>typeof x==='string'?x.slice(0,max):''
const pick=<T extends string>(value:unknown,items:readonly T[],fallback:T):T=>items.includes(value as T)?value as T:fallback
const paint=(x:unknown,fallback:StudioPaint):StudioPaint=>{const p=Object(x) as Partial<StudioPaint>;return {from:hex(p.from,fallback.from),to:hex(p.to,fallback.to),gradient:typeof p.gradient==='boolean'?p.gradient:fallback.gradient}}
const uid=()=>globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)+Date.now()
export const defaultPaint={from:'#e6f3f8',to:'#fff3e0',gradient:true}
export const defaultTextStyle:StudioTextStyle={bold:false,italic:false,underline:false,highlight:null,align:'auto'}
export function makeStudioBlock(kind:StudioBlockKind):StudioBlock{return {id:uid(),kind,title:kind==='mind'?'الفكرة الرئيسية':'',text:kind==='mind'?'الفرع الأول\nالفرع الثاني\nالفرع الثالث':'',size:0,color:'#20354d',style:{...defaultTextStyle},fill:{...defaultPaint},edge:{from:'#176b87',to:'#b97638',gradient:true},radius:12,shadow:true,shape:'card',icon:'book',layout:'mind'}}
export function makeStudioDoc():StudioDoc{return {title:'',header:'',footer:'',font:'naskh',direction:'auto',size:14,leading:1.65,color:'#20354d',background:{from:'#ffffff',to:'#edf5fb',gradient:false},border:'none',borderColor:'#356b87',margin:36,numbers:false,blocks:[makeStudioBlock('text')]}}
export function validateStudioDoc(value:unknown):StudioDoc{
 const d=Object(value) as Partial<StudioDoc>,base=makeStudioDoc(),seen=new Set<string>()
 return {title:str(d.title,80),header:str(d.header,100),footer:str(d.footer,100),font:pick(d.font,['naskh','sans','kufi'],'naskh'),direction:pick(d.direction,['auto','rtl','ltr'],'auto'),size:num(d.size,9,32,14),leading:num(d.leading,1.55,2.3,1.65),color:hex(d.color,base.color),background:paint(d.background,base.background),border:pick(d.border,['classic','double','dotted','geometric','none'],'classic'),borderColor:hex(d.borderColor,base.borderColor),margin:num(d.margin,24,64,36),numbers:d.numbers!==false,blocks:(Array.isArray(d.blocks)?d.blocks:base.blocks).slice(0,30).map(raw=>{const b=Object(raw) as Partial<StudioBlock>,kind=pick(b.kind,['text','box','shape','icon','mind'],'text'),def=makeStudioBlock(kind);let id=typeof b.id==='string'&&/^[\w-]{1,80}$/.test(b.id)?b.id:uid();if(seen.has(id))id=uid();seen.add(id);return {id,kind,title:str(b.title,180),text:str(b.text,kind==='mind'?2500:12000),size:num(b.size,0,32,0),color:hex(b.color,def.color),style:{bold:!!b.style?.bold,italic:!!b.style?.italic,underline:!!b.style?.underline,highlight:b.style?.highlight?hex(b.style.highlight,'#fff2a8'):null,align:pick(b.style?.align,['auto','right','center','left'],'auto')},fill:paint(b.fill,def.fill),edge:paint(b.edge,def.edge),radius:num(b.radius,0,30,12),shadow:!!b.shadow,shape:pick(b.shape,['rectangle','circle','card'],'card'),icon:pick(b.icon,['book','star','check','idea','heart'],'book'),layout:pick(b.layout,['mind','flow'],'mind')}})}
}
export const isStudioDoc=(value:unknown):value is StudioDoc=>!!value&&typeof value==='object'&&Array.isArray((value as StudioDoc).blocks)
export function displayFileName(title:string){return (title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').slice(0,75)||'Student-document')+'.pdf'}
