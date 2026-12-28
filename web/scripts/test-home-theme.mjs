import ts from 'typescript'
import vm from 'node:vm'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const read=name=>fs.readFileSync(new URL('../'+name,import.meta.url),'utf8')
const startup=read('index.html').match(/<script>([\s\S]*?)<\/script>/)?.[1]
assert.ok(startup)
// Execute the real first-paint script and theme-related exported functions.
// Avoid making auth/production network calls in this deterministic UI test.
const api=read('src/originalSettingsApi.ts')
let code=ts.transpileModule(api.slice(api.indexOf('export type ThemeMode'),api.indexOf('export type Privacy')),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
function freshPage(storage,dark=true,storageDenied=false){
  const handlers=new Map(),mediaListeners=[]
  const media={matches:dark,addEventListener:(event,fn)=>{assert.equal(event,'change');mediaListeners.push(fn)}}
  const localStorage={
    getItem:key=>{if(storageDenied)throw Error('Storage denied');return storage.get(key)??null},
    setItem:(key,val)=>{if(storageDenied)throw Error('Storage denied');storage.set(key,val)}
  }
  const document={documentElement:{dataset:{},style:{}}}
  const window={matchMedia:query=>{assert.equal(query,'(prefers-color-scheme: dark)');return media},addEventListener:(event,fn)=>handlers.set(event,fn)}
  const ctx=vm.createContext({localStorage,document,window,exports:{}})
  vm.runInContext(startup,ctx)
  const first=document.documentElement.dataset.theme
  vm.runInContext(code,ctx)
  ctx.exports.applyStoredTheme()
  assert.equal(document.documentElement.dataset.theme,first,'first paint and mounted app must agree')
  assert.equal(document.documentElement.style.colorScheme,first)
  return {first,theme:()=>document.documentElement.dataset.theme,api:ctx.exports,mediaChange:value=>{media.matches=value;mediaListeners.forEach(fn=>fn())},crossTabChange:()=>handlers.get('storage')({key:'student-interface-theme-v2'})}
}
for(const old of ['dark','light','system',null]){
  const storage=new Map(old?[['student-interface-theme-v1',old]]:[])
  const page=freshPage(storage,true)
  assert.equal(page.first,'light','everyone gets the new light default')
  assert.equal(page.api.getStoredTheme(),'light')
  page.api.setStoredTheme('dark')
  assert.equal(page.theme(),'dark')
  assert.equal(freshPage(storage).first,'dark','explicit dark persists across relaunch')
  page.api.setStoredTheme('light')
  assert.equal(freshPage(storage).first,'light')
  page.api.setStoredTheme('system')
  assert.equal(page.theme(),'dark')
  page.mediaChange(false)
  assert.equal(page.theme(),'light')
  storage.set('student-interface-theme-v2','dark')
  page.crossTabChange()
  assert.equal(page.theme(),'dark')
}
assert.equal(freshPage(new Map([['student-interface-theme-v2','broken']])).first,'light')
const denied=freshPage(new Map(),true,true)
assert.equal(denied.first,'light')
denied.api.setStoredTheme('dark')
assert.equal(denied.theme(),'dark','theme can still be changed when persistent storage fails')
// Parse the actual CSS through the build tool's parser to catch invalid syntax.
const require=createRequire(import.meta.url)
const postcss=createRequire(require.resolve('vite'))('postcss')
const check=(file,selectorKey,prop,val)=>{
  const ast=postcss.parse(read('src/'+file));let found=false
  ast.walkRules(rule=>{if(rule.selector===selectorKey)rule.walkDecls(prop,d=>{if(d.value===val)found=true})})
  assert.ok(found,file+' '+selectorKey+' '+prop+': '+val)
}
check('student-home.css',':is(.nl-home,.nl-home-basic) .nl-grid button','min-height','76px')
check('student-home.css','.nl-home-basic .nl-grid button','min-height','88px')
check('home-suggestions.css','.home-suggestion-card','width','calc((100% - 12px)/3)')
check('home-suggestions.css','.home-suggestion-avatar','height','42px')
check('home-news-ticker.css','.nl-bottom>.home-news-ticker','height','36px')
check('home-news-ticker.css','.nl-has-news .nl-main','padding-bottom','calc(135px + max(0px,var(--mobile-safe-bottom)))')
check('home-news-ticker.css','.keyboard-open .nl-has-news .nl-main','padding-bottom','10px')
console.log('PASS: OTA light default, saved choices, first paint, cross-tab update, system preference, storage failures, scoped CSS and ticker spacing')
