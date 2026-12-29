import {A4,type StudioPaint} from './pdfStudioModel'
import type {Layout,Shape,DrawText,FontAsset} from './pdfStudioLayout'
const n=(v:number)=>Number(v.toFixed(4)).toString()
const hexColor=(v:string)=>/^#[0-9a-f]{6}$/i.test(v)?v:'#20354d'
const color=(v:string)=>[1,3,5].map(i=>n(parseInt(hexColor(v).slice(i,i+2),16)/255)).join(' ')
const xml=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!))
const svgPath=(path:Shape['path'])=>path.map(a=>a[0]+a.slice(1).map(v=>n(v as number)).join(' ')).join('')
/** Same authored geometry and shaped glyph outlines as the PDF; no remote resources. */
export function renderStudioSvg(layout:Layout,pageIndex:number):string{
 let seq=0;const defs:string[]=[],body:string[]=[]
 function paint(p:StudioPaint|undefined){if(!p)return 'none';if(!p.gradient)return hexColor(p.from);const id='p'+seq++;defs.push('<linearGradient id="'+id+'" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0" stop-color="'+hexColor(p.from)+'"/><stop offset="1" stop-color="'+hexColor(p.to)+'"/></linearGradient>');return 'url(#'+id+')'}
 for(const d of layout.pages[pageIndex]??[]){if(d.kind==='shape'){body.push('<path d="'+svgPath(d.path)+'" fill="'+paint(d.paint)+'" stroke="'+paint(d.stroke)+'" stroke-width="'+n(d.width||1)+'" stroke-linecap="round" stroke-linejoin="round"'+(d.dash?' stroke-dasharray="'+d.dash.map(n).join(' ')+'"':'')+'/>')}
 else{body.push('<g fill="'+hexColor(d.color)+'" aria-label="'+xml(d.text)+'"><title>'+xml(d.text)+'</title>'+d.glyphs.map(g=>{const font=layout.fonts[g.font].font;return '<path d="'+g.glyph.path.toSVG()+'" transform="translate('+n(g.x)+' '+n(g.y)+') '+(d.italic?'skewX(-11) ':'')+'scale('+n(g.size/font.unitsPerEm)+' '+n(-g.size/font.unitsPerEm)+')"'+(d.bold?' stroke="'+hexColor(d.color)+'" stroke-width="'+n(font.unitsPerEm*.027)+'" stroke-linejoin="round"':'')+'/>'}).join('')+'</g>')}
 }
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+A4.width+'" height="'+A4.height+'" viewBox="0 0 '+A4.width+' '+A4.height+'"><defs>'+defs.join('')+'</defs>'+body.join('')+'</svg>'
}
export function svgStudioUrl(layout:Layout,index:number){return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(renderStudioSvg(layout,index))}
const enc=new TextEncoder()
const utf16=(s:string,bom=false)=>{let out=bom?'FEFF':'';for(let i=0;i<s.length;i++)out+=s.charCodeAt(i).toString(16).padStart(4,'0');return out.toUpperCase()}
const cidHex=(v:number)=>v.toString(16).padStart(4,'0').toUpperCase()
class Writer{
 objects:(Uint8Array|null)[]=[null]
 reserve(){this.objects.push(null);return this.objects.length-1}
 set(id:number,data:string|Uint8Array){this.objects[id]=typeof data==='string'?enc.encode(data):data;return id}
 add(data:string|Uint8Array){return this.set(this.reserve(),data)}
 stream(data:string|Uint8Array,extra=''){const b=typeof data==='string'?enc.encode(data):data,a=enc.encode('<< /Length '+b.length+' '+extra+' >>\nstream\n'),z=enc.encode('\nendstream'),v=new Uint8Array(a.length+b.length+z.length);v.set(a);v.set(b,a.length);v.set(z,a.length+b.length);return this.add(v)}
 finish(root:number,info:number){const parts:Uint8Array[]=[],offsets:number[]=[0];let total=0;const append=(v:string|Uint8Array)=>{const b=typeof v==='string'?enc.encode(v):v;parts.push(b);total+=b.length}
  append('%PDF-1.7\n%Student vector PDF\n')
  for(let i=1;i<this.objects.length;i++){const data=this.objects[i];if(!data)throw Error('incomplete_pdf');offsets.push(total);append(i+' 0 obj\n');append(data);append('\nendobj\n')}
  const xref=total;append('xref\n0 '+this.objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+this.objects.length+' /Root '+root+' 0 R /Info '+info+' 0 R >>\nstartxref\n'+xref+'\n%%EOF\n')
  const result=new Uint8Array(total);let i=0;for(const p of parts){result.set(p,i);i+=p.length}return result
 }
}
type CID={cid:number;gid:number;width:number;unicode:string}
function embedFont(w:Writer,asset:FontAsset,entries:CID[],fallbackName:string){
 const font=asset.font,name=(font.postscriptName||fallbackName).replace(/[^A-Za-z0-9_-]/g,'')||fallbackName,scale=1000/font.unitsPerEm
 const data=w.stream(asset.bytes,'/Length1 '+asset.bytes.length),bbox=font.bbox
 const desc=w.add('<< /Type /FontDescriptor /FontName /'+name+' /Flags 4 /FontBBox ['+[bbox.minX,bbox.minY,bbox.maxX,bbox.maxY].map(x=>n(x*scale)).join(' ')+'] /ItalicAngle 0 /Ascent '+n(font.ascent*scale)+' /Descent '+n(font.descent*scale)+' /CapHeight '+n(font.ascent*scale)+' /StemV 80 /FontFile2 '+data+' 0 R >>')
 const mapping=new Uint8Array((entries.length+1)*2);for(const e of entries){mapping[2*e.cid]=(e.gid>>8)&255;mapping[2*e.cid+1]=e.gid&255}
 const cidMap=w.stream(mapping),widths=entries.map(e=>n(e.width*scale)).join(' ')
 const child=w.add('<< /Type /Font /Subtype /CIDFontType2 /BaseFont /'+name+' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor '+desc+' 0 R /CIDToGIDMap '+cidMap+' 0 R /DW 1000 /W [1 ['+widths+']] >>')
 const uni:string[]=['/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /StudentUnicode def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n']
 for(let i=0;i<entries.length;i+=100){const chunk=entries.slice(i,i+100);uni.push(chunk.length+' beginbfchar\n'+chunk.map(e=>'<'+cidHex(e.cid)+'> <'+(e.unicode||'0020')+'>').join('\n')+'\nendbfchar\n')}
 uni.push('endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend')
 const toUnicode=w.stream(uni.join(''))
 return w.add('<< /Type /Font /Subtype /Type0 /BaseFont /'+name+' /Encoding /Identity-H /DescendantFonts ['+child+' 0 R] /ToUnicode '+toUnicode+' 0 R >>')
}
function pdfPath(path:Shape['path']){const Y=(v:number)=>n(A4.height-v);return path.map(p=>p[0]==='Z'?'h':p[0]==='M'||p[0]==='L'?n(p[1])+' '+Y(p[2])+' '+(p[0]==='M'?'m':'l'):n(p[1])+' '+Y(p[2])+' '+n(p[3])+' '+Y(p[4])+' '+n(p[5])+' '+Y(p[6])+' c').join('\n')}
/** No screenshot, raster image, print service, server or CDN: embedded TrueType glyphs + vector commands. */
export function renderStudioPdf(layout:Layout):Uint8Array{
 const w=new Writer(),root=w.reserve(),pagesRef=w.reserve(),keys={arabic:new Map<string,CID>(),latin:new Map<string,CID>()}
 function glyphCid(g:DrawText['glyphs'][number]){const unicode=utf16(String.fromCodePoint(...(g.glyph.codePoints.length?g.glyph.codePoints:[32]))),key=g.glyph.id+':'+unicode,map=keys[g.font];let v=map.get(key);if(!v){v={cid:map.size+1,gid:g.glyph.id,width:g.glyph.advanceWidth,unicode};map.set(key,v)}return v.cid}
 for(const page of layout.pages)for(const draw of page)if(draw.kind==='text')for(const g of draw.glyphs)glyphCid(g)
 const fontRefs={arabic:keys.arabic.size?embedFont(w,layout.fonts.arabic,[...keys.arabic.values()],'StudentArabic'):0,latin:keys.latin.size?embedFont(w,layout.fonts.latin,[...keys.latin.values()],'StudentLatin'):0}
 const pageIds:number[]=[]
 for(const page of layout.pages){
  const commands:string[]=[],patterns:string[]=[],patternCache=new Map<string,string>()
  function paintCommand(p:StudioPaint,stroke:boolean,d:Shape){if(!p.gradient)return color(p.from)+(stroke?' RG':' rg');const {x,y,w:width,h}=d.bounds,key=[p.from,p.to,x,y,width,h].join('|');let name=patternCache.get(key);if(!name){name='P'+patterns.length;const shade=w.add('<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords ['+n(x)+' '+n(A4.height-y)+' '+n(x+Math.max(1,width))+' '+n(A4.height-y-Math.max(1,h))+'] /Function << /FunctionType 2 /Domain [0 1] /C0 ['+color(p.from)+'] /C1 ['+color(p.to)+'] /N 1 >> /Extend [true true] >>');const pattern=w.add('<< /Type /Pattern /PatternType 2 /Shading '+shade+' 0 R >>');patterns.push('/'+name+' '+pattern+' 0 R');patternCache.set(key,name)}return '/Pattern '+(stroke?'CS':'cs')+' /'+name+' '+(stroke?'SCN':'scn')}
  for(const d of page){if(d.kind==='shape'){
    const a=['q','1 J 1 j'];if(d.paint)a.push(paintCommand(d.paint,false,d));if(d.stroke){a.push(paintCommand(d.stroke,true,d),n(d.width||1)+' w');if(d.dash)a.push('['+d.dash.map(n).join(' ')+'] 0 d')}
    a.push(pdfPath(d.path),d.paint&&d.stroke?'B':d.paint?'f':d.stroke?'S':'n','Q');commands.push(a.join('\n'))
   }else if(d.glyphs.length){
    const a=['q','/Span << /ActualText <'+utf16(d.text,true)+'> >> BDC',color(d.color)+' rg',...(d.bold?[color(d.color)+' RG','1 j',n(d.glyphs[0].size*.027)+' w']:[]),'BT',d.bold?'2 Tr':'0 Tr']
    let prev='';for(const g of d.glyphs){const selected=(g.font==='arabic'?'FA':'FL')+' '+n(g.size);if(prev!==selected){a.push('/'+selected+' Tf');prev=selected}a.push('1 0 '+(d.italic?'0.194':'0')+' 1 '+n(g.x)+' '+n(A4.height-g.y)+' Tm <'+cidHex(glyphCid(g))+'> Tj')}
    a.push('ET','EMC','Q');commands.push(a.join('\n'))
   }
  }
  const content=w.stream(commands.join('\n')),fontResources=[fontRefs.arabic?'/FA '+fontRefs.arabic+' 0 R':'',fontRefs.latin?'/FL '+fontRefs.latin+' 0 R':''].join(' '),resources='<< /Font << '+fontResources+' >> /Pattern << '+patterns.join(' ')+' >> >>'
  const id=w.add('<< /Type /Page /Parent '+pagesRef+' 0 R /MediaBox [0 0 '+A4.width+' '+A4.height+'] /Resources '+resources+' /Contents '+content+' 0 R >>');pageIds.push(id)
 }
 w.set(root,'<< /Type /Catalog /Pages '+pagesRef+' 0 R /Lang (ar) >>');w.set(pagesRef,'<< /Type /Pages /Kids ['+pageIds.map(id=>id+' 0 R').join(' ')+'] /Count '+pageIds.length+' >>')
 const info=w.add('<< /Title <'+utf16(layout.doc.title,true)+'> /Creator (Student PDF Studio) /Producer (Student Vector PDF Engine) >>')
 return w.finish(root,info)
}
