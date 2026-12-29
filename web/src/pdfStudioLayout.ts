import fontkit,{type Font,type Glyph} from './vendor/pdfstudio/fontkit.mjs'
import makeBidi from './vendor/pdfstudio/bidi.mjs'
import {A4,studioFonts,validateStudioDoc,type StudioDoc,type StudioFont,type StudioBlock,type StudioPaint,type StudioDirection,type StudioAlign,type StudioTextStyle} from './pdfStudioModel'

type Point=[number,number]
export type PathCommand=['M',number,number]|['L',number,number]|['C',number,number,number,number,number,number]|['Z']
export type Shape={kind:'shape';path:PathCommand[];paint?:StudioPaint;stroke?:StudioPaint;width?:number;dash?:number[];bounds:{x:number;y:number;w:number;h:number}}
export type DrawGlyph={font:'arabic'|'latin';glyph:Glyph;x:number;y:number;size:number}
export type DrawText={kind:'text';glyphs:DrawGlyph[];text:string;color:string;bold?:boolean;italic?:boolean}
export type Draw=Shape|DrawText
export type FontAsset={font:Font;bytes:Uint8Array}
export type StudioFontSet={arabic:FontAsset;latin:FontAsset}
export type Layout={doc:StudioDoc;pages:Draw[][];fonts:StudioFontSet}
type Shaped={width:number;glyphs:DrawGlyph[]}
const bidi=makeBidi(),K=.5522847498
const fonts=new Map<string,Promise<FontAsset>>()
function fontAsset(path:string){let loaded=fonts.get(path);if(!loaded){loaded=fetch(path,{cache:'force-cache'}).then(async r=>{if(!r.ok)throw Error('تعذر تحميل خط المستند المحلي.');const bytes=new Uint8Array(await r.arrayBuffer());return {bytes,font:fontkit.create(bytes)}});fonts.set(path,loaded);void loaded.catch(()=>fonts.delete(path))}return loaded}
export async function loadStudioFonts(font:StudioFont):Promise<StudioFontSet>{const [arabic,latin]=await Promise.all([fontAsset(studioFonts[font].path),fontAsset('/pdf-assets/standard_fonts/LiberationSans-Regular.ttf')]);return {arabic,latin}}
export function makeFontSet(arabic:Uint8Array,latin:Uint8Array):StudioFontSet{return {arabic:{bytes:arabic,font:fontkit.create(arabic)},latin:{bytes:latin,font:fontkit.create(latin)}}}
const solid=(from:string):StudioPaint=>({from,to:from,gradient:false})
const clean=(text:string)=>text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g,'')
const rtl=(text:string,dir:StudioDirection)=>dir==='rtl'||dir==='auto'&&(bidi.getEmbeddingLevels(text).paragraphs[0]?.level??1)%2===1
function selectedFont(ch:string,fonts:StudioFontSet):'arabic'|'latin'{const cp=ch.codePointAt(0)!;return /[\u0600-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/u.test(ch)||!fonts.latin.font.hasGlyphForCodePoint(cp)&&fonts.arabic.font.hasGlyphForCodePoint(cp)?'arabic':'latin'}
function shapeText(text:string,size:number,fonts:StudioFontSet,dir:StudioDirection):Shaped{
 if(!text)return {width:0,glyphs:[]}
 const embedding=bidi.getEmbeddingLevels(text,dir==='auto'?undefined:dir),mirrors=bidi.getMirroredCharactersMap(text,embedding),indices=Array.from({length:text.length},(_,i)=>i)
 for(const [start,end] of bidi.getReorderSegments(text,embedding)){for(let l=start,r=end;l<r;l++,r--){const tmp=indices[l];indices[l]=indices[r];indices[r]=tmp}}
 type Run={id:number;value:string;font:'arabic'|'latin';level:number}
 const runs:Run[]=[],owners:number[]=[]
 for(let i=0;i<text.length;){const cp=text.codePointAt(i)!,ch=String.fromCodePoint(cp),len=ch.length,level=embedding.levels[i]??0
  // Formatting controls affect bidi analysis but do not produce visible glyphs.
  if(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/u.test(ch)){for(let j=0;j<len;j++)owners[i+j]=-1;i+=len;continue}
  const font=selectedFont(ch,fonts),prev=runs[runs.length-1],value=mirrors.get(i)||ch
  const run=prev&&prev.level===level&&prev.font===font?prev:{id:runs.length,value:'',font,level}
  if(run!==prev)runs.push(run)
  run.value+=value;for(let j=0;j<len;j++)owners[i+j]=run.id;i+=len
 }
 const glyphs:DrawGlyph[]=[];let cursor=0;const added=new Set<number>()
 for(const index of indices){const owner=owners[index];if(owner===undefined||owner<0||added.has(owner))continue;added.add(owner);const run=runs[owner],font=fonts[run.font].font,scale=size/font.unitsPerEm
  const layout=font.layout(run.value,undefined,undefined,undefined,run.level%2?'rtl':'ltr')
  layout.glyphs.forEach((glyph,i)=>{const p=layout.positions[i];glyphs.push({font:run.font,glyph,x:cursor+p.xOffset*scale,y:-p.yOffset*scale,size});cursor+=p.xAdvance*scale})
 }
 return {width:cursor,glyphs}
}
function rounded(x:number,y:number,w:number,h:number,r=0):PathCommand[]{r=Math.max(0,Math.min(r,w/2,h/2));const a=x+w,b=y+h,k=r*K;return [['M',x+r,y],['L',a-r,y],['C',a-r+k,y,a,y+r-k,a,y+r],['L',a,b-r],['C',a,b-r+k,a-r+k,b,a-r,b],['L',x+r,b],['C',x+r-k,b,x,b-r+k,x,b-r],['L',x,y+r],['C',x,y+r-k,x+r-k,y,x+r,y],['Z']]}
function box(x:number,y:number,w:number,h:number,r:number,fill?:StudioPaint,edge?:StudioPaint,width=1,dash?:number[]):Shape{return {kind:'shape',path:rounded(x,y,w,h,r),paint:fill,stroke:edge,width,dash,bounds:{x,y,w,h}}}
function circle(x:number,y:number,r:number,fill?:StudioPaint,edge?:StudioPaint,width=1):Shape{return box(x-r,y-r,r*2,r*2,r,fill,edge,width)}
function path(points:PathCommand[],bounds:Shape['bounds'],paint?:StudioPaint,stroke?:StudioPaint,width=1):Shape{return {kind:'shape',path:points,bounds,paint,stroke,width}}
const curve=(x:number,y:number,X:number,Y:number,ink:StudioPaint):Shape=>{const mid=(y+Y)/2;return path([['M',x,y],['C',x,mid,X,mid,X,Y]],{x:Math.min(x,X),y:Math.min(y,Y),w:Math.max(1,Math.abs(x-X)),h:Math.max(1,Math.abs(Y-y))},undefined,ink,1.5)}
function arrow(x:number,y:number,ink:StudioPaint):Shape{return path([['M',x,y],['L',x-4,y-7],['L',x+4,y-7],['Z']],{x:x-4,y:y-7,w:8,h:7},ink)}
function icon(b:StudioBlock,x:number,y:number,s:number):Shape[]{
 const P=(a:number,c:number):Point=>[x+s*a/100,y+s*c/100],M=(a:number,c:number):PathCommand=>['M',...P(a,c)],L=(a:number,c:number):PathCommand=>['L',...P(a,c)],C=(a:number,c:number,d:number,e:number,f:number,g:number):PathCommand=>['C',...P(a,c),...P(d,e),...P(f,g)],bounds={x,y,w:s,h:s}
 switch(b.icon){case 'star':{const pts=Array.from({length:10},(_,i)=>{const r=i%2?22:45,ang=(i*36-90)*Math.PI/180;return P(50+r*Math.cos(ang),50+r*Math.sin(ang))});return [path([['M',...pts[0]],...pts.slice(1).map(p=>['L',...p] as PathCommand),['Z']],bounds,b.edge)]}
 case 'check':return [circle(x+s/2,y+s/2,s*.44,b.fill,b.edge,1),path([M(25,52),L(44,71),L(76,35)],bounds,undefined,b.edge,Math.max(3,s*.08))]
 case 'idea':return [path([M(32,65),C(32,54,15,49,16,31),C(17,5,83,5,84,31),C(85,49,68,54,68,65),L(32,65),['Z']],bounds,b.edge),box(x+s*.34,y+s*.71,s*.32,s*.08,2,b.edge),box(x+s*.39,y+s*.83,s*.22,s*.08,2,b.edge)]
 case 'heart':return [path([M(50,89),C(37,76,3,52,8,30),C(14,4,43,7,50,28),C(57,7,86,4,92,30),C(97,52,63,76,50,89),['Z']],bounds,b.edge)]
 default:return [path([M(9,16),C(27,9,39,14,50,23),C(61,14,73,9,91,16),L(91,78),C(72,72,60,76,50,86),C(40,76,28,72,9,78),['Z']],bounds,b.fill,b.edge,2),path([M(50,23),L(50,86),M(18,36),L(39,40),M(61,40),L(82,36)],bounds,undefined,b.edge,2)]
 }
}
const graphemes=(v:string)=>{const S=(Intl as typeof Intl&{Segmenter?:new(a?:string,b?:{granularity:string})=>{segment(v:string):Iterable<{segment:string}>}}).Segmenter;return S?Array.from(new S(undefined,{granularity:'grapheme'}).segment(v),x=>x.segment):Array.from(v)}
export function buildStudioLayout(input:StudioDoc,fonts:StudioFontSet):Layout{
 const doc=validateStudioDoc(input),W=A4.width,H=A4.height,m=doc.margin,contentW=W-m*2,top=m+(doc.header?28:10),bottom=H-m-(doc.footer||doc.numbers?28:10)
 const pages:Draw[][]=[];let page:Draw[]=[],y=top
 const shapedCache=new Map<string,Shaped>()
 function shape(text:string,size:number){const key=size+'\u0000'+text;let v=shapedCache.get(key);if(!v){v=shapeText(text,size,fonts,doc.direction);if(shapedCache.size<16000)shapedCache.set(key,v)}return v}
 function lines(text:string,size:number,width:number):string[]{const out:string[]=[]
  for(const p of clean(text).replace(/\r\n?/g,'\n').split('\n')){if(!p){out.push('');continue}let line=''
   for(const raw of p.trim().split(/\s+/u)){if(!raw)continue;const candidate=line?line+' '+raw:raw;if(shape(candidate,size).width<=width){line=candidate;continue}if(line){out.push(line);line=''}if(shape(raw,size).width<=width){line=raw;continue}
    for(const g of graphemes(raw)){if(line&&shape(line+g,size).width>width){out.push(line);line=g}else line+=g}
   }out.push(line)
  }return out
 }
 function textLine(text:string,x:number,t:number,width:number,size:number,color:string,align:StudioAlign='auto',style?:StudioTextStyle){if(!text)return;const sh=shape(text,size),start=align==='center'?x+(width-sh.width)/2:align==='right'||align==='auto'&&rtl(text,doc.direction)?x+width-sh.width:x
  const baseline=t+size*1.08
  if(style?.highlight)page.push(box(start,t+size*.14,Math.max(1,sh.width),size*1.16,0,solid(style.highlight)))
  page.push({kind:'text',text,glyphs:sh.glyphs.map(g=>({...g,x:g.x+start,y:g.y+baseline})),color,bold:style?.bold,italic:style?.italic})
  if(style?.underline&&sh.width>0)page.push(box(start,baseline+size*.12,sh.width,Math.max(.6,size*.045),0,solid(color)))
 }
 function lineHeight(size:number){return Math.max(size*doc.leading,size*1.55)}
 function pageBase(){page=[box(0,0,W,H,0,doc.background)];pages.push(page);if(pages.length>60)throw Error('المستند طويل جداً (60 صفحة). قسّمه إلى ملفات أصغر.');y=top
  const ink=solid(doc.borderColor),off=Math.max(12,m*.38)
  if(doc.border==='classic'||doc.border==='double'||doc.border==='dotted')page.push(box(off,off,W-2*off,H-2*off,0,undefined,ink,doc.border==='double'?1.5:.9,doc.border==='dotted'?[1,4]:undefined))
  if(doc.border==='double')page.push(box(off+5,off+5,W-2*off-10,H-2*off-10,0,undefined,ink,.6))
  if(doc.border==='geometric'){for(const [x,Y,sx,sy] of [[off,off,1,1],[W-off,off,-1,1],[off,H-off,1,-1],[W-off,H-off,-1,-1]]){page.push(path([['M',x,Y+sy*34],['L',x,Y],['L',x+sx*34,Y]],{x,y:Y,w:34,h:34},undefined,ink,2.4));page.push(path([['M',x+sx*7,Y+sy*18],['L',x+sx*7,Y+sy*7],['L',x+sx*18,Y+sy*7]],{x,y:Y,w:18,h:18},undefined,ink,1))}}
  if(doc.header){textLine(lines(doc.header,10,contentW)[0],m,m,contentW,10,doc.borderColor,'center');page.push(box(m,m+20,contentW,.6,0,ink))}
 }
 function ensure(h:number){if(h>bottom-top+1)throw Error('عنصر كبير جداً؛ خفّض حجمه أو قسّم محتواه.');if(y+h>bottom)pageBase()}
 function frame(x:number,t:number,w:number,h:number,b:StudioBlock,r:number){if(b.shadow)page.push(box(x+2,t+3,w,h,r,solid('#d7e0e8')));page.push(box(x,t,w,h,r,b.fill,b.edge,1.1))}
 function drawParagraph(text:string,size:number,color:string,style?:StudioTextStyle){for(const line of lines(text,size,contentW)){ensure(lineHeight(size));textLine(line,m,y,contentW,size,color,style?.align,style);y+=lineHeight(size)}y+=8}
 function drawBox(b:StudioBlock,size:number){const p=12,inside=contentW-p*2
  const title=b.title?lines(b.title,Math.min(30,size+3),inside).map(v=>({v,sz:Math.min(30,size+3)})):[]
  const body=b.text?lines(b.text,size,inside).map(v=>({v,sz:size})):[],all=[...title,...body]
  if(!all.length)all.push({v:'',sz:size})
  for(let i=0;i<all.length;){if(bottom-y<lineHeight(all[i].sz)+p*2)pageBase();let h=p*2,j=i
   while(j<all.length&&h+lineHeight(all[j].sz)<=bottom-y-4){h+=lineHeight(all[j].sz);j++}
   if(j===i){ensure(h+lineHeight(all[i].sz)+5);h+=lineHeight(all[i].sz);j++}
   frame(m,y,contentW,h,b,b.shape==='rectangle'?0:b.radius);let t=y+p
   for(const l of all.slice(i,j)){textLine(l.v,m+p,t,inside,l.sz,b.color,b.style.align,b.style);t+=lineHeight(l.sz)}
   y+=h+12;i=j
  }
 }
 function drawShape(b:StudioBlock,size:number){if(b.shape!=='circle'){drawBox(b,size);return}
  const diameter=Math.min(contentW,210),all=lines([b.title,b.text].filter(Boolean).join('\n'),size,diameter*.73),h=all.length*lineHeight(size)
  // For long label content, preserve all text in a card rather than clip inside a circle.
  if(h>diameter*.64){drawBox({...b,shape:'card'},size);return}
  ensure(diameter+14);const x=(W-diameter)/2;if(b.shadow)page.push(circle(W/2+2,y+diameter/2+3,diameter/2,solid('#d7e0e8')));page.push(circle(W/2,y+diameter/2,diameter/2,b.fill,b.edge,1.1))
  all.forEach((v,i)=>textLine(v,x+diameter*.135,y+(diameter-h)/2+i*lineHeight(size),diameter*.73,size,b.color,'center',b.style));y+=diameter+12
 }
 function drawIcon(b:StudioBlock,size:number){const dim=52;ensure(dim+10);const x=rtl(b.title||b.text,doc.direction)?W-m-dim:m;page.push(...icon(b,x,y,dim));y+=dim+6;if(b.title)drawParagraph(b.title,size+2,b.color,b.style);if(b.text)drawParagraph(b.text,size,b.color,b.style)}
 function drawMap(b:StudioBlock,size:number){const fs=Math.max(10,Math.min(size,22)),children=b.text.split(/\r?\n/u).map(s=>s.trim()).filter(Boolean)
  const gap=36,pad=10,flow=b.layout==='flow',cw=flow?contentW*.78:(contentW-gap)/2,cx=flow?(W-cw)/2:m
  const rootW=contentW*.74,rootX=(W-rootW)/2,rootLines=lines(b.title||'الفكرة الرئيسية',fs+1,rootW-2*pad),rootH=pad*2+rootLines.length*lineHeight(fs+1)
  if(rootH>bottom-top-60){drawBox({...b,shape:'card'},size);return}
  function drawNode(x:number,t:number,w:number,nodeLines:string[],nodeSize:number,h:number){frame(x,t,w,h,b,b.radius);nodeLines.forEach((v,i)=>textLine(v,x+pad,t+pad+i*lineHeight(nodeSize),w-2*pad,nodeSize,b.color,'center',b.style))}
  const nodes=children.map(c=>{const l=lines(c,fs,cw-2*pad);return {lines:l,h:pad*2+l.length*lineHeight(fs)}})
  if(nodes.some(n=>n.h>bottom-top-rootH-45)){drawBox({...b,shape:'card'},size);return}
  ensure(rootH+(nodes.length?Math.max(nodes[0].h,nodes[1]?.h||0)+28:0));drawNode(rootX,y,rootW,rootLines,fs+1,rootH);let rootBottom=y+rootH;y=rootBottom+26
  for(let i=0;i<nodes.length;){const take=flow?1:Math.min(2,nodes.length-i),chunk=nodes.slice(i,i+take),h=Math.max(...chunk.map(n=>n.h))
   if(y+h+5>bottom){pageBase();drawNode(rootX,y,rootW,rootLines,fs+1,rootH);rootBottom=y+rootH;y=rootBottom+26}
   const spine=W/2
   if(flow||chunk.length===1){const x=flow?cx:(W-cw)/2
    page.push(curve(spine,rootBottom,spine,y,b.edge),arrow(spine,y,b.edge));drawNode(x,y,cw,chunk[0].lines,fs,h);rootBottom=y+h
   }else{
    const middle=y+h/2
    page.push(path([['M',spine,rootBottom],['L',spine,middle]],{x:spine,y:rootBottom,w:1,h:Math.max(1,middle-rootBottom)},undefined,b.edge,1.5))
    chunk.forEach((n,j)=>{const x=m+j*(cw+gap),target=j===0?x+cw:x,sign=j===0?-1:1
     page.push(path([['M',spine,middle],['L',target,middle]],{x:Math.min(spine,target),y:middle,w:Math.abs(spine-target),h:1},undefined,b.edge,1.5),
      path([['M',target,middle],['L',target-sign*7,middle-4],['L',target-sign*7,middle+4],['Z']],{x:Math.min(target,target-sign*7),y:middle-4,w:7,h:8},b.edge))
     drawNode(x,y,cw,n.lines,fs,h)
    });rootBottom=middle
   }y+=h+24;i+=take
  }y+=8
 }
 pageBase()
 if(doc.title.trim())drawParagraph(doc.title.trim(),Math.min(36,doc.size+8),doc.color)
 for(const block of doc.blocks){const size=block.size>=9?block.size:doc.size
  if(!block.title.trim()&&!block.text.trim()&&block.kind==='text')continue
  if(block.kind==='text'){if(block.title)drawParagraph(block.title,Math.min(34,size+3),block.color,block.style);if(block.text)drawParagraph(block.text,size,block.color,block.style)}
  else if(block.kind==='box')drawBox(block,size)
  else if(block.kind==='shape')drawShape(block,size)
  else if(block.kind==='icon')drawIcon(block,size)
  else drawMap(block,size)
 }
 pages.forEach((p,i)=>{page=p;if(doc.footer||doc.numbers){const f=[doc.footer,doc.numbers?'صفحة '+(i+1)+' / '+pages.length:''].filter(Boolean).join('  •  ');page.push(box(m,H-m-22,contentW,.6,0,solid(doc.borderColor)));textLine(lines(f,10,contentW)[0],m,H-m-16,contentW,10,doc.borderColor,'center')}})
 return {doc,pages,fonts}
}
