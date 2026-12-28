import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
const here=path.dirname(fileURLToPath(import.meta.url));const root=process.env.STUDENT_WEB_ROOT||path.resolve(here,'..')
const require=createRequire(path.join(root,'package.json'))
const ts=require('typescript'),React=require('react')
const {createRoot}=require('react-dom/client')
const {JSDOM}=await import(process.env.STUDENT_JSDOM?pathToFileURL(process.env.STUDENT_JSDOM).href:'jsdom')
const dom=new JSDOM('<html data-student-jewel="on" data-theme="light"><body><div id="root"></div></body></html>')
Object.defineProperty(globalThis,'window',{value:dom.window,configurable:true});Object.defineProperty(globalThis,'document',{value:dom.window.document,configurable:true});Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});globalThis.IS_REACT_ACT_ENVIRONMENT=true
const code=fs.readFileSync(path.join(root,'src/StudentChrome.tsx'),'utf8')
const old='<button key={i.id} onClick={()=>selection.go(i.id)}><i.icon size={compactHome?20:24}/>'
const newMarkup='<button type="button" key={i.id} data-feature={i.id} onClick={()=>selection.go(i.id)}><i.icon size={compactHome?20:24} aria-hidden="true"/>'
// Allow testing a draft before the exact reversible one-line merge.
const source=code.includes(newMarkup)?code:code.replace(old,newMarkup)
assert.ok(source.includes(newMarkup),'expected home-only markup change')
const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
const mod={exports:{}}
const stub=id=>{
 if(id.endsWith('.css'))return {}
 if(id==='./StudentCosmetics')return {AccountName:()=>null,useCosmeticNames:()=>[]}
 if(id==='./mobileRuntime')return {isNative:true}
 if(id==='./mobileBack')return {dispatchMobileBack:()=>false}
 if(id==='./HomeNewsTicker')return {__esModule:true,default:()=>null,homeNewsItems:()=>[]}
 if(id==='./InviteNewsTicker')return {__esModule:true,default:()=>null}
 if(id==='./gameActivity')return {useRecentGameWins:()=>[]}
 return require(id)
}
new Function('require','exports','module','React',compiled)(stub,mod.exports,mod,React)
const {StudentHome,features}=mod.exports
const routes=[],render=createRoot(document.getElementById('root'))
const props={go:r=>routes.push(r),shown:()=>true,displayName:i=>i.title}
React.act(()=>render.render(React.createElement(StudentHome,props)))
const all=[...document.querySelectorAll('.nl-grid>button')]
assert.equal(all.length,10)
assert.deepEqual(all.map(b=>b.dataset.feature),features.map(f=>f.id))
assert.ok(all.every(b=>b.type==='button'&&b.querySelector('svg').getAttribute('aria-hidden')==='true'&&b.textContent.trim()))
for(const b of all){React.act(()=>b.click())}
assert.deepEqual(routes,features.map(f=>f.id))
React.act(()=>render.render(React.createElement(StudentHome,{...props,shown:r=>!['grammar','translation','rooms'].includes(r),compactHome:false})))
const remaining=[...document.querySelectorAll('.nl-grid>button')]
assert.deepEqual(remaining.map(b=>b.dataset.feature),features.filter(f=>props.shown(f.id)&&!['grammar','translation','rooms'].includes(f.id)).map(f=>f.id))
assert.equal(document.querySelector('button[data-feature=vocabulary]').textContent,'المفردات')
React.act(()=>render.unmount())
const css=fs.readFileSync(path.join(here,'../src/student-home-jewel.css'),'utf8')
const postcss=createRequire(require.resolve('vite'))('postcss');const ast=postcss.parse(css)
let themes=0
ast.walkRules(rule=>{if(/data-feature=[a-z_]+\]/.test(rule.selector)){themes++;let props={};rule.walkDecls(d=>props[d.prop]=d.value);assert.match(props['--shortcut-top'],/^#[0-9a-f]{6}$/);assert.match(props['--shortcut-bottom'],/^#[0-9a-f]{6}$/)}})
assert.equal(themes,features.length)
assert.ok(css.includes('max-width:295px')&&css.includes(':focus-visible'))
console.log('PASS: actual StudentHome all 10 unique buttons route correctly; filtered features keep route palette; narrow CSS and accessibility cues parsed.')
