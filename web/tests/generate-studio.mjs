import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import ts from 'typescript'
const source=path.resolve('src'),temp=path.resolve('tests/generated');fs.rmSync(temp,{recursive:true,force:true});fs.mkdirSync(temp,{recursive:true});fs.symlinkSync(path.join(source,'vendor'),path.join(temp,'vendor'),'dir')
for(const f of ['pdfStudioModel','pdfStudioLayout','pdfStudioRender']){
 let s=fs.readFileSync(path.join(source,f+'.ts'),'utf8')
 s=s.replace(/from '\.\/(pdfStudio\w+)'/g,"from './$1.mjs'")
 const code=ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;fs.writeFileSync(path.join(temp,f+'.mjs'),code)
}
const {makeStudioDoc,makeStudioBlock}=await import('./generated/pdfStudioModel.mjs')
const {buildStudioLayout,makeFontSet}=await import('./generated/pdfStudioLayout.mjs')
const {renderStudioPdf,renderStudioSvg}=await import('./generated/pdfStudioRender.mjs')
const latin=fs.readFileSync(fs.existsSync('public/pdf-assets/standard_fonts/LiberationSans-Regular.ttf')?'public/pdf-assets/standard_fonts/LiberationSans-Regular.ttf':'../../student-apk301-integrated/web/public/pdf-assets/standard_fonts/LiberationSans-Regular.ttf')
const Arabic=['NotoNaskhArabic','NotoSansArabic','NotoKufiArabic']
for(const family of Arabic){
 const fonts=makeFontSet(new Uint8Array(fs.readFileSync('public/pdf-studio/'+family+'-Regular.ttf')),new Uint8Array(latin))
 const d=makeStudioDoc();d.title='السلام عليكم — English 2026';d.header='مَدْرَسَةُ Student';d.footer='مستند محلي';d.background={from:'#ffffff',to:'#e2f3f9',gradient:true};d.border='double'
 const b=makeStudioBlock('text');b.title='اللغة العربية / English';b.text=('هذا نص عربي متصل ومشكول. English words (123) — اختبار القراءة.\n').repeat(45)
 const box=makeStudioBlock('box');box.style={bold:true,italic:true,underline:true,highlight:'#fff2a8',align:'right'};box.title='صندوق متدرج';box.text='تجربة تلوين الحواف والخطوط.'
 const m=makeStudioBlock('mind');m.title='مهارات اللغة';m.text='قراءة نصوص ومقالات\nالكتابة الإبداعية English\nالمحادثة والاستماع\nالقواعد والمفردات\nاختبار يومي'
 const ico=makeStudioBlock('icon');ico.icon='star';ico.title='نجمة النجاح'
 const circle=makeStudioBlock('shape');circle.shape='circle';circle.title='نجاح'
 d.blocks=[box,m,ico,circle,b];const l=buildStudioLayout(d,fonts)
 assert.ok(l.pages.length>=2)
 const raw=renderStudioPdf(l);const name=family.replace('Noto','').toLowerCase();fs.writeFileSync(temp+'/'+name+'.pdf',raw);fs.writeFileSync(temp+'/'+name+'.svg',renderStudioSvg(l,0))
 assert.ok(Buffer.from(raw).includes(Buffer.from('/Subtype /CIDFontType2')));assert.ok(!Buffer.from(raw).includes(Buffer.from('/Subtype /Image')));assert.ok(Buffer.from(raw).includes(Buffer.from('/ShadingType 2')));assert.ok(Buffer.from(raw).includes(Buffer.from('2 Tr')));assert.ok(Buffer.from(raw).includes(Buffer.from('1 0 0.194 1')));const svg=renderStudioSvg(l,0);assert(svg.includes('skewX(-11)')&&svg.includes('#fff2a8'))
 const text=l.pages.flat().filter(x=>x.kind==='text'&&x.text.includes('السلام'))[0]
 assert.ok(text.glyphs.some(g=>g.glyph.id!==0&&g.font==='arabic'))
 console.log(name,l.pages.length,raw.length,'bytes',text.glyphs.map(g=>g.glyph.id).join(','))
}
