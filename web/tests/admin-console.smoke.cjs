/* Isolated browser contract test. All backend requests are intercepted; no real data or production writes. */
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const project='https://mlcbixsyizsuxxfjwrym.supabase.co'
const local='http://127.0.0.1:4175'
const uid='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002'
const id='00000000-0000-4000-8000-000000000003'
const now=new Date().toISOString(); const proofPath=other+'/'+id+'/'+uid+'.jpg'; const tinyImage=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==','base64')
const user={id:uid,aud:'authenticated',role:'authenticated',email:'synthetic@example.invalid',created_at:now,app_metadata:{provider:'email'},user_metadata:{}}
const token=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:uid,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated',aud:'authenticated'})).toString('base64url')+'.synthetic'
const session={access_token:token,refresh_token:'synthetic-test-only',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,user}
const feature={feature_key:'chats',name:'المحادثات',description:'اختبار',availability:'ACTIVE',custom_message:'',launch_at:null,updated_at:now}
const rows={
 users:[{id:other,username:'synthetic',full_name:'حساب اختباري',role:'student',governorate:'بغداد',is_verified:false,banned:false,balance:12,legacy_balance:12,wallet_mismatch:false,created_at:now,identity_locked_until:now}],
 products:[{id,name:'منتج اختباري',description:'وصف',product_type:'physical',price_money:100,price_diamonds:0,allow_money:true,allow_diamonds:false,stock:2,sort_order:0,is_active:true}],
 packages:[{id,title:'باقة اختبار',diamonds:100,user_price_iqd:1000,agent_price_iqd:900,sort_order:0,is_active:true}],
 tasks:[{id,title:'مهمة اختبار',description:'وصف',reward_diamonds:10,repeat_kind:'daily',verification_type:'system',condition_type:'english_vocabulary',target_count:3,starts_at:null,ends_at:null,sort_order:0,is_active:true}],
 recharge:[{id,user_id:other,full_name:'طلب اختبار',diamonds:100,amount_iqd:1000,payment_reference:'TEST REF',status:'pending',created_at:now,proof_path:proofPath}],
 reports:[{id,kind:'post',target_id:id,reason:'بلاغ اختبار',status:'open',created_at:now,content_excerpt:'محتوى اختبار'}],
 errors:[{id,code:'TEST_CODE',component:'synthetic',app_version:'0.0.1',created_at:now}],
 audit:[{id,admin_id:uid,action:'synthetic_action',target_type:'user',target_id:other,details:{synthetic:true},created_at:now}]
}
async function waitForCall(calls,predicate){for(let n=0;n<80;n++){if(calls.some(predicate))return;await new Promise(r=>setTimeout(r,50))}assert(calls.some(predicate),'Expected RPC call missing')}
async function context(browser,{admin=true,width=1440,height=900}={}){
 const ctx=await browser.newContext({viewport:{width,height}});const calls=[]
 await ctx.addInitScript(({session,key})=>{localStorage.setItem(key,JSON.stringify(session))},{session,key:'sb-mlcbixsyizsuxxfjwrym-auth-token'})
 await ctx.route('**/*',async route=>{
  const url=new URL(route.request().url())
  if(url.origin===local){await route.continue();return}
  if(url.origin!==project){await route.abort();return}
  const method=route.request().method();const headers={'access-control-allow-origin':local,'access-control-allow-headers':'*','access-control-allow-methods':'POST,GET,PATCH,DELETE,OPTIONS','content-type':'application/json'}
  if(method==='OPTIONS'){await route.fulfill({status:200,headers,body:''});return}
  const f=url.pathname.split('/').pop()
  let args={};try{args=route.request().postDataJSON()||{}}catch{}
  calls.push({f,args})
  let response
  if(url.pathname==='/auth/v1/user')response=user
  else if(url.pathname.startsWith('/storage/v1/object/store-media/')&&method==='POST'){calls.push({f:'catalog_upload',path:url.pathname});response={Key:url.pathname.replace('/storage/v1/object/',''),Id:id}}
  else if(url.pathname.startsWith('/storage/v1/object/sign/student-recharge-proof-v1/')&&method==='POST'){calls.push({f:'proof_sign',args});response={signedURL:'/object/sign/student-recharge-proof-v1/'+proofPath+'?token=synthetic'}}
  else if(url.pathname.startsWith('/storage/v1/object/sign/student-recharge-proof-v1/')&&method==='GET'){await route.fulfill({status:200,headers:{...headers,'content-type':'image/png'},body:tinyImage});return}
  else if(f==='student_is_dashboard_admin_v1')response=admin
  else if(f==='student_beta_feature_snapshot_v1')response={server_now:now,controls:[feature,{...feature,feature_key:'rooms',name:'غرف الصوت'}]}
  else if(f==='student_admin_dashboard_v1')response=rows[args.p_section]||[]
  else if(f==='student_admin_cleanup_retired_v1')response={matched:3,deleted:args.p_confirm?3:0}
  else if(f.startsWith('student_admin_'))response={ok:true}
  else if(url.pathname==='/auth/v1/logout')response={}
  else throw Error('Unexpected external route:'+url.pathname)
  await route.fulfill({status:200,headers,body:JSON.stringify(response)})
 })
 if(ctx.routeWebSocket) await ctx.routeWebSocket('**/*',socket=>socket.close())
 return {ctx,calls}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']})
 try{
  const denied=await context(browser,{admin:false});const pd=await denied.ctx.newPage();await pd.goto(local+'/#admin');await pd.getByText('هذه اللوحة متاحة للمسؤولين فقط.').waitFor();assert.equal(denied.calls.filter(x=>x.f.includes('dashboard_v1')).length,0);await denied.ctx.close()
  const {ctx,calls}=await context(browser);const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(local+'/#admin');await page.getByRole('heading',{name:'المحادثات',exact:true}).waitFor();if(process.env.SCREENSHOT_DIR)await page.screenshot({path:process.env.SCREENSHOT_DIR+'/admin-desktop.png',fullPage:true});assert.equal(await page.getByText('غرف الصوت',{exact:true}).count(),0)
  await page.getByRole('button',{name:'تعديل الميزة'}).click();await page.getByLabel('الاسم الظاهر').fill('محادثات محدثة');await page.getByLabel('الحالة',{exact:true}).selectOption('COMING_SOON');await page.getByLabel('رسالة عند الفتح').fill('قريباً');await page.getByRole('button',{name:'حفظ',exact:true}).click()
  await page.waitForFunction(()=>!document.querySelector('dialog[open]'))
  const save=calls.find(x=>x.f==='student_admin_feature_save_v2');assert(save);assert.equal(save.args.p_feature_key,'chats');assert.equal(save.args.p_expected_updated_at,now);assert.equal(save.args.p_availability,'COMING_SOON')
  await page.getByRole('button',{name:'المستخدمون',exact:true}).click();await page.getByRole('heading',{name:'حساب اختباري',exact:true}).waitFor();await page.getByLabel('نوع الحساب').selectOption('student');await page.getByLabel('المحافظة').selectOption('بغداد');await page.getByRole('heading',{name:'حساب اختباري',exact:true}).waitFor()
  await waitForCall(calls,x=>x.f==='student_admin_dashboard_v1'&&x.args.p_role==='student'&&x.args.p_governorate==='بغداد')
  await page.getByRole('button',{name:'تعديل الألماس',exact:true}).click();await page.getByLabel('التغيير بالألماس').fill('-3');await page.getByLabel('سبب العملية').fill('اختبار معزول');await page.getByRole('button',{name:'حفظ',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert(calls.some(x=>x.f==='student_admin_user_action_v1'&&x.args.p_delta===-3&&x.args.p_action==='adjust'&&/^[a-f0-9-]{36}$/.test(x.args.p_operation)))
  await page.getByRole('button',{name:'المنتجات',exact:true}).click();await page.getByRole('heading',{name:'منتج اختباري'}).waitFor();await page.getByRole('button',{name:'إضافة منتج'}).click();await page.getByLabel('اسم المنتج').fill('إضافة معزولة');await page.getByLabel('أو ارفع صورة (5 MB كحد أقصى)').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:tinyImage});await page.getByRole('button',{name:'حفظ',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert(calls.some(x=>x.f==='student_admin_catalog_save_v1'&&x.args.p_kind==='product'&&x.args.p_id===null&&x.args.p_data.name==='إضافة معزولة'&&String(x.args.p_data.image_url).includes('/storage/v1/object/public/store-media/admin-catalog/')));assert(calls.some(x=>x.f==='catalog_upload'&&x.path.includes('/admin-catalog/'+uid+'/')))
  for(const [label,heading] of [['باقات الألماس','باقة اختبار'],['المهام','مهمة اختبار'],['طلبات الشحن','طلب اختبار'],['البلاغات','منشور'],['الأخطاء','TEST_CODE'],['سجل الإدارة','synthetic_action']]){await page.getByRole('button',{name:label,exact:true}).click();await page.getByRole('heading',{name:heading,exact:true}).waitFor()}
  await page.getByRole('button',{name:'طلبات الشحن',exact:true}).click();await page.getByRole('heading',{name:'طلب اختبار',exact:true}).waitFor();await page.getByRole('button',{name:'عرض الإيصال الخاص'}).click();await page.getByRole('img',{name:'إيصال التحويل الخاص'}).waitFor();assert(calls.some(x=>x.f==='proof_sign'&&x.args.expiresIn===60));await page.getByRole('button',{name:'موافقة بعد التحقق'}).click();await page.getByRole('button',{name:'تأكيد قبول الشحن'}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert(calls.some(x=>x.f==='student_admin_review_recharge_v1'&&x.args.p_request_id===id&&x.args.p_approve===true));
  await page.getByRole('button',{name:'البلاغات',exact:true}).click();await page.getByRole('heading',{name:'منشور',exact:true}).waitFor();await page.getByRole('button',{name:'إزالة المحتوى'}).click();await page.getByLabel('السبب',{exact:true}).fill('اختبار معزول');await page.getByRole('button',{name:'حفظ',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert(calls.some(x=>x.f==='student_admin_moderate_v1'&&x.args.p_action==='remove'&&x.args.p_report_id===id));
  await page.getByRole('button',{name:'تنظيف الإشعارات',exact:true}).click();await page.getByRole('button',{name:'معاينة ما سيُنظَّف'}).click();await page.getByRole('heading',{name:'نتيجة المعاينة'}).waitFor();await page.getByRole('button',{name:'متابعة التنظيف'}).click();await page.getByRole('button',{name:'تأكيد التنظيف'}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert(calls.some(x=>x.f==='student_admin_cleanup_retired_v1'&&x.args.p_confirm===false));assert(calls.some(x=>x.f==='student_admin_cleanup_retired_v1'&&x.args.p_confirm===true))
  await page.getByRole('button',{name:'التنبيهات',exact:true}).click();await page.getByRole('button',{name:'إنشاء تنبيه عام'}).click();await page.getByLabel('العنوان',{exact:true}).fill('اختبار');await page.getByLabel('النص',{exact:true}).fill('رسالة معزولة');await page.getByRole('button',{name:'إرسال التنبيه',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog[open]'));assert(calls.some(x=>x.f==='student_admin_send_notice_v1'&&x.args.p_user===null))
  await page.getByRole('button',{name:'تبديل الوضع'}).click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
  assert.deepEqual(errors,[]);await ctx.close()
  const mobile=await context(browser,{width:390,height:844});const pm=await mobile.ctx.newPage();await pm.goto(local+'/#admin');await pm.getByRole('heading',{name:'المحادثات',exact:true}).waitFor();const size=await pm.evaluate(()=>({doc:document.documentElement.scrollWidth,win:window.innerWidth}));assert(size.doc<=size.win+1,'Mobile horizontal overflow '+JSON.stringify(size));if(process.env.SCREENSHOT_DIR)await pm.screenshot({path:process.env.SCREENSHOT_DIR+'/admin-mobile.png',fullPage:true});await pm.getByRole('button',{name:'تعديل الميزة'}).click();assert(await pm.getByRole('dialog').isVisible());await pm.getByRole('button',{name:'إلغاء',exact:true}).click();await pm.getByLabel('قسم الإدارة',{exact:true}).selectOption('users');await pm.getByRole('heading',{name:'حساب اختباري',exact:true}).waitFor();await mobile.ctx.close()
  console.log('PASS: permission denial, isolated role gate, feature edit with concurrency, room exclusion, server user filters, wallet UUID, real catalog payload, all data tabs, private signed proof, catalog image upload, recharge approval, moderation, preview/confirm cleanup, notice, dark mode, mobile no overflow; no production traffic.')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

