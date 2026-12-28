// Bounded ISO BMFF validation. Reject fragmented/encrypted/external media and unsupported codecs.
type Box={name:string;start:number;end:number}
const bad=()=>{throw Error("invalid_media")};
export function inspectMP4(bytes:Uint8Array){
 if(bytes.length<32||bytes.length>20*1024*1024)bad();
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const u16=(p:number)=>v.getUint16(p),u32=(p:number)=>v.getUint32(p),u64=(p:number)=>{const n=Number(v.getBigUint64(p));if(!Number.isSafeInteger(n))bad();return n};
 const s=(p:number)=>String.fromCharCode(...bytes.subarray(p,p+4));
 const boxes=(start:number,end:number):Box[]=>{const a:Box[]=[];while(start<end){if(end-start<8||a.length>=4096)bad();let n=u32(start),header=8;if(n===1){if(end-start<16)bad();n=u64(start+8);header=16}else if(n===0)n=end-start;if(n<header||start+n>end)bad();a.push({name:s(start+4),start:start+header,end:start+n});start+=n}return a};
 const children=(b:Box)=>boxes(b.start,b.end);
 const one=(a:Box[],n:string)=>{const x=a.filter(b=>b.name===n);if(x.length!==1)bad();return x[0]};
 const ensure=(b:Box,n:number)=>{if(b.end-b.start<n)bad()};
 const dur=(b:Box)=>{ensure(b,20);const ver=bytes[b.start];if(ver!==0&&ver!==1)bad();ensure(b,ver?32:20);const scale=u32(b.start+(ver?20:12)),duration=ver?u64(b.start+24):u32(b.start+16);if(!scale||!duration||duration/scale>60)bad();return {scale,duration:duration/scale}};
 const outer=boxes(0,bytes.length);one(outer,"ftyp");if(outer.some(x=>x.name==="moof"))bad();const moov=children(one(outer,"moov"));if(moov.some(x=>x.name==="mvex"))bad();const movie=dur(one(moov,"mvhd"));let video:{width:number;height:number;duration:number}|null=null;
 const traks=moov.filter(x=>x.name==="trak");if(traks.length<1||traks.length>2)bad();
 for(const t of traks){
  const tr=children(t),tk=one(tr,"tkhd"),md=children(one(tr,"mdia")),mt=dur(one(md,"mdhd"));const h=one(md,"hdlr");ensure(h,12);const kind=s(h.start+8);if(!["vide","soun"].includes(kind))bad();
  const minf=children(one(md,"minf")),dinf=children(one(minf,"dinf")),dref=one(dinf,"dref");ensure(dref,8);const refs=boxes(dref.start+8,dref.end);if(u32(dref.start+4)!==1||refs.length!==1||refs[0].name!=="url "||refs[0].end-refs[0].start<4||(u32(refs[0].start)&1)!==1)bad();
  const table=children(one(minf,"stbl")),stsd=one(table,"stsd");ensure(stsd,8);const entries=boxes(stsd.start+8,stsd.end);if(u32(stsd.start+4)!==1||entries.length!==1)bad();
  const sample=entries[0];if(sample.end-sample.start<8||u16(sample.start+6)!==1)bad();
  if(kind==="soun"&&sample.name!=="mp4a")bad();
  const stts=one(table,"stts");ensure(stts,8);const cnt=u32(stts.start+4);if(cnt>50000||stts.end-stts.start!==8+8*cnt)bad();
  let total=0,frames=0;for(let i=0;i<cnt;i++){const n=u32(stts.start+8+i*8),delta=u32(stts.start+12+i*8);if(!n||!delta)bad();total+=n*delta;frames+=n;if(!Number.isSafeInteger(total)||total/mt.scale>60)bad()}
  // Edit lists and encoder padding can make declared and decode durations differ.
  // Both durations are independently bounded to 60 seconds above; never rely on equality.
  if(!frames||frames>1e6)bad();
  if(kind==="vide"){
   if(video||sample.name!=="avc1"||sample.end-sample.start<78)bad();const width=u16(sample.start+24),height=u16(sample.start+26);
   if(!width||!height||Math.max(width,height)>1280||Math.min(width,height)>720||frames/mt.duration>61)bad();
   ensure(tk,84);const matrix=tk.end-44,a=v.getInt32(matrix),b=v.getInt32(matrix+4),c=v.getInt32(matrix+12),d=v.getInt32(matrix+16);if(!((Math.abs(a)===65536&&Math.abs(d)===65536&&b===0&&c===0)||(a===0&&d===0&&Math.abs(b)===65536&&Math.abs(c)===65536)))bad();const tw=u32(tk.end-8)/65536,th=u32(tk.end-4)/65536;if(!tw||!th||Math.max(tw,th)>1280||Math.min(tw,th)>720)bad();
   const avcc=one(boxes(sample.start+78,sample.end),"avcC");ensure(avcc,8);if(bytes[avcc.start]!==1)bad();const nsps=bytes[avcc.start+5]&31;if(nsps<1||nsps>4)bad();
   let p=avcc.start+6;for(let i=0;i<nsps;i++){if(p+2>avcc.end)bad();const len=u16(p);p+=2;if(!len||p+len>avcc.end||len>2048)bad();const actual=spsSize(bytes.subarray(p,p+len));if(actual.width!==width||actual.height!==height)bad();p+=len}
   // Inspect every AVC length-prefixed sample for in-band SPS changes as well as the track's declared SPS.
   const lengthBytes=(bytes[avcc.start+4]&3)+1;if(lengthBytes===3)bad();
   const sz=one(table,"stsz"),sc=one(table,"stsc");ensure(sz,12);ensure(sc,8);
   const constant=u32(sz.start+4),sampleCount=u32(sz.start+8),scCount=u32(sc.start+4);
   if(sampleCount!==frames||sampleCount>3660||scCount<1||scCount>sampleCount||sz.end-sz.start!==(constant?12:12+sampleCount*4)||sc.end-sc.start!==8+scCount*12)bad();
   const offsets=table.filter(x=>x.name==="stco"||x.name==="co64");if(offsets.length!==1)bad();const of=offsets[0],step=of.name==="co64"?8:4;ensure(of,8);
   const chunkCount=u32(of.start+4);if(chunkCount<1||chunkCount>sampleCount||of.end-of.start!==8+step*chunkCount)bad();
   const entriesSc=[];for(let i=0;i<scCount;i++){const first=u32(sc.start+8+i*12),samples=u32(sc.start+12+i*12),desc=u32(sc.start+16+i*12);if(!samples||desc!==1||first<1||first>chunkCount||(i>0&&first<=entriesSc[i-1].first))bad();entriesSc.push({first,samples})}if(entriesSc[0].first!==1)bad();
   const mdats=outer.filter(x=>x.name==="mdat");let index=0,layout=0,nals=0;
   for(let j=1;j<=chunkCount;j++){while(layout+1<entriesSc.length&&entriesSc[layout+1].first===j)layout++;let off=step===8?u64(of.start+8+(j-1)*step):u32(of.start+8+(j-1)*step);
    for(let k=0;k<entriesSc[layout].samples;k++){if(index>=sampleCount)bad();const size=constant||u32(sz.start+12+index*4),end=off+size;index++;if(!size||!mdats.some(x=>off>=x.start&&end<=x.end))bad();while(off<end){if(off+lengthBytes>end||++nals>50000)bad();let len=0;for(let i=0;i<lengthBytes;i++)len=len*256+bytes[off++];if(!len||off+len>end)bad();if((bytes[off]&31)===7){if(len>2048)bad();const check=spsSize(bytes.subarray(off,off+len));if(check.width!==width||check.height!==height)bad()}off+=len}
    }
   }if(index!==sampleCount)bad();
   video={width,height,duration:Math.max(movie.duration,mt.duration,total/mt.scale)}
  }
 }
 if(!video||!outer.some(x=>x.name==="mdat"&&x.end>x.start))bad();
 return video!
}
function spsSize(nal:Uint8Array){
 if((nal[0]&31)!==7)bad();const a:number[]=[];for(let i=1;i<nal.length;i++){if(i>=3&&nal[i]===3&&nal[i-1]===0&&nal[i-2]===0)continue;a.push(nal[i])}
 let pos=0;const b=(n=1)=>{if(n>32||pos+n>a.length*8)bad();let x=0;while(n--)x=x*2+((a[pos>>3]>>(7-(pos++&7)))&1);return x};const ue=()=>{let z=0;while(b()===0){if(++z>24)bad()}return 2**z-1+b(z)};const se=()=>{const n=ue();return n&1?(n+1)/2:-n/2};
 const profile=b(8);b(8);b(8);ue();let chroma=1,separate=0;
 if([100,110,122,244,44,83,86,118,128,138,139,134,135].includes(profile)){chroma=ue();if(chroma>3)bad();if(chroma===3)separate=b();if(ue()>6||ue()>6)bad();b();if(b()){for(let i=0;i<(chroma!==3?8:12);i++){if(b()){let last=8,next=8;for(let j=0;j<(i<6?16:64);j++){if(next!==0)next=(last+se()+256)%256;last=next===0?last:next}}}}}
 ue();const order=ue();if(order===0)ue();else if(order===1){b();se();se();const n=ue();if(n>255)bad();for(let i=0;i<n;i++)se()}else if(order>2)bad();ue();b();const wm=ue()+1,hm=ue()+1,frame=b();if(!frame)b();b();let left=0,right=0,top=0,bottom=0;if(b()){left=ue();right=ue();top=ue();bottom=ue()}const sub=separate?0:chroma,cx=sub===0||sub===3?1:2,cy=(sub===1?2:1)*(2-frame);
 const width=wm*16-(left+right)*cx,height=hm*16*(2-frame)-(top+bottom)*cy;
 if(width<1||height<1||Math.max(width,height)>1280||Math.min(width,height)>720)bad();return {width,height}
}
export function inspectJPEG(a:Uint8Array){
 if(a.length<20||a.length>512*1024||a[0]!==255||a[1]!==216||a[a.length-2]!==255||a[a.length-1]!==217)bad();
 let p=2;while(p<a.length-2){if(a[p++]!==255)bad();while(a[p]===255)p++;const m=a[p++];if(m===218||m===217)bad();if(p+2>a.length)bad();const len=a[p]*256+a[p+1];if(len<2||p+len>a.length)bad();if([192,193,194].includes(m)){if(len<8)bad();const h=a[p+3]*256+a[p+4],w=a[p+5]*256+a[p+6];if(!h||!w||Math.max(h,w)>1280||Math.min(h,w)>720)bad();return {width:w,height:h}}p+=len}
 bad()
}
