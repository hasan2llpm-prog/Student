import type { StudentStoreProduct, StudentStoreTask, StudentWalletSummary } from './studentData'

export type LabProduct = StudentStoreProduct & { frameKey?: string; frameDurationDays?: number }
type Order = { id: string; name: string; status: 'مكتمل'|'قيد المراجعة'; payment: 'ألماس'|'دفع مالي'; date: string }
type Transaction = { id: string; description: string; amount: number; balance: number; date: string }
type Frame = { id: string; name: string; frameKey: string; active: boolean }
type Background = { id: string; name: string; diamonds: number; owned: boolean }
type Agency = { status: 'قيد المراجعة'; name: string; province: string }
const products: LabProduct[] = [
  {
    "id": "lab-product-1",
    "name": "اسم مستخدم ثلاثي",
    "description": "اسم مستخدم مميز من ثلاثة أحرف",
    "productType": "username3",
    "priceMoney": 0,
    "currency": "IQD",
    "priceDiamonds": 33000,
    "allowMoney": false,
    "allowDiamonds": true,
    "imageUrl": null
  },
  {
    "id": "lab-product-2",
    "name": "اطار النار الزرقاء",
    "description": "",
    "productType": "frame",
    "priceMoney": 0,
    "currency": "IQD",
    "priceDiamonds": 50000,
    "allowMoney": false,
    "allowDiamonds": true,
    "imageUrl": null,
    "frameKey": "blue-fire"
  },
  {
    "id": "lab-product-3",
    "name": "اطار ملكي",
    "description": "",
    "productType": "frame",
    "priceMoney": 0,
    "currency": "IQD",
    "priceDiamonds": 50000,
    "allowMoney": false,
    "allowDiamonds": true,
    "imageUrl": null,
    "frameKey": "royal"
  },
  {
    "id": "lab-product-4",
    "name": "اطار الجمر",
    "description": "",
    "productType": "frame",
    "priceMoney": 0,
    "currency": "IQD",
    "priceDiamonds": 50000,
    "allowMoney": false,
    "allowDiamonds": true,
    "imageUrl": null,
    "frameKey": "ember"
  },
  {
    "id": "lab-product-5",
    "name": "علامة التوثيق الدائمية",
    "description": "فعّل علامة التوثيق الرسمية لحسابك. اللون يتحدد تلقائياً حسب نوع الحساب.",
    "productType": "verification",
    "priceMoney": 5000,
    "currency": "IQD",
    "priceDiamonds": 25000,
    "allowMoney": true,
    "allowDiamonds": true,
    "imageUrl": null
  }
]
const tasks: StudentStoreTask[] = [
  {
    "id": "lab-task-1",
    "title": "زيارة المتجر اليومية",
    "description": "افتح المتجر واستلم مكافأتك اليومية.",
    "rewardDiamonds": 5,
    "repeatKind": "daily",
    "verificationType": "daily_visit"
  }
]
const packages = [
  {
    "id": "lab-pack-1",
    "title": "باقة 5,000 ألماسة",
    "diamonds": 5000,
    "price": 1000
  },
  {
    "id": "lab-pack-2",
    "title": "باقة 25,000 ألماسة",
    "diamonds": 25000,
    "price": 5000
  },
  {
    "id": "lab-pack-3",
    "title": "باقة 50,000 ألماسة",
    "diamonds": 50000,
    "price": 10000
  }
]
const backgrounds: Background[] = []
const wallet:StudentWalletSummary={diamonds:100000,availableBalance:0,heldBalance:0,totalSpent:0}
const orders:Order[]=[]
const transactions:Transaction[]=[]
const frames:Frame[]=[]
const claimed = new Set<string>()
const purchased = new Set<string>()
let agency:Agency|null=null
let username=''
const stamp=()=>new Date().toISOString()
const uid=()=>crypto.randomUUID()
function record(description:string,amount:number) {
 wallet.diamonds+=amount
 transactions.unshift({id:uid(), description, amount, balance:wallet.diamonds,date:stamp()})
}
function order(name:string,payment:Order['payment'],status:Order['status']) {
 orders.unshift({id:uid(),name,payment,status,date:stamp()})
}
function item(id:string) {const p=products.find(x=>x.id===id);if(!p)throw Error('المنتج غير متاح.');return p}
export const labStore = {
 adminAdjust(amount:number){if(!Number.isSafeInteger(amount)||wallet.diamonds+amount<0)throw Error("الرصيد غير كافٍ أو القيمة غير صالحة.");record("تعديل الإدارة التجريبي",amount)},
 snapshot(){return {products:products.map(x=>({...x})),tasks:tasks.filter(x=>!claimed.has(x.id)).map(x=>({...x})),wallet:{...wallet},packages:packages.map(x=>({...x})),orders:orders.map(x=>({...x})),transactions:transactions.map(x=>({...x})),frames:frames.map(x=>({...x})),backgrounds:backgrounds.map(x=>({...x})),agency:agency?{...agency}:null,username}},
 claim(id:string){const t=tasks.find(x=>x.id===id);if(!t||claimed.has(id)||t.verificationType!=='daily_visit')throw Error('المهمة غير متاحة للاستلام.');claimed.add(id);record(t.title,t.rewardDiamonds);return wallet.diamonds},
 buy(id:string,requestedUsername?:string){const p=item(id);if(!p.allowDiamonds||purchased.has(id))throw Error('هذا المنتج غير متاح للشراء مرة أخرى.');if(wallet.diamonds<p.priceDiamonds)throw Error('ليس لديك رصيد ألماس كافٍ.');if(p.productType==='username3'){if(!/^[a-z0-9_]{3}$/.test(requestedUsername??''))throw Error('اكتب اسم مستخدم من ثلاثة أحرف إنجليزية أو أرقام أولًا.');username=requestedUsername!}record(p.name,-p.priceDiamonds);purchased.add(id);order(p.name,'ألماس','مكتمل');if(p.productType==='frame'&&p.frameKey)frames.push({id:uid(),name:p.name,frameKey:p.frameKey,active:false})},
 submitPayment(id:string,kind:'product'|'package',confirmed:boolean){if(!confirmed)throw Error('يجب تأكيد المحاكاة.');const p=kind==='product'?item(id):packages.find(x=>x.id===id);if(!p||('allowMoney' in p&&!p.allowMoney))throw Error('الدفع المالي غير متاح.');const name='name' in p?p.name:p.title;order(name,'دفع مالي','قيد المراجعة')},
 buyBackground(id:string){const b=backgrounds.find(x=>x.id===id);if(!b||b.owned||wallet.diamonds<b.diamonds)throw Error('الخلفية غير متاحة أو الرصيد غير كافٍ.');record(b.name,-b.diamonds);b.owned=true;order(b.name,'ألماس','مكتمل')},
 equip(id:string){if(!frames.some(x=>x.id===id))throw Error('الإطار غير متاح.');frames.forEach(x=>x.active=x.id===id)},
 clearFrame(){frames.forEach(x=>x.active=false)},
 deleteFrame(id:string){const index=frames.findIndex(x=>x.id===id);if(index<0)throw Error('الإطار غير متاح.');frames.splice(index,1)},
 submitAgency(name:string,province:string,phone:string){if(agency)throw Error('تم تقديم الطلب مسبقًا.');if(!name.trim()||!province.trim()||!phone.trim())throw Error('أكمل الحقول المطلوبة.');agency={status:'قيد المراجعة',name:name.trim(),province:province.trim()}}
}
