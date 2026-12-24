// Isolated in-memory fixtures. Never import credentials or call a backend here.
import { stories, posts } from '../data'
import type { User } from '@supabase/supabase-js'
import type { StudentComment, StudentHomeData, StudentMessage, StudentConversation, StudentVocabularyWord, StudentStoreProduct, StudentStoreTask, StudentWalletSummary } from './studentData'

export const labMode = import.meta.env.MODE === 'lab'
export const labUser: User = {
  id: 'lab-student', aud: 'authenticated', role: 'authenticated',
  email: 'student@example.invalid', app_metadata: {}, user_metadata: { avatar_url: stories[0].avatar },
  created_at: '2026-01-01T00:00:00Z'
}
const likes = new Set<string>()
const comments = new Map<string, StudentComment[]>()
const messages: StudentMessage[] = [{ id: 'lab-message-1', conversationId: 'lab-chat', senderId: 'lab-peer', body: 'مرحبًا! هذه محادثة تجريبية.', createdAt: new Date().toISOString() }]
const words: StudentVocabularyWord[] = [
  { id:'word-1', word:'improve', meaningAr:'يُحسّن', level:'A2', exampleEn:'Practice helps us improve.', exampleAr:'تساعدنا الممارسة على التحسن.', partOfSpeech:'verb' },
  { id:'word-2', word:'learn', meaningAr:'يتعلم', level:'A1', exampleEn:'I learn English every day.', exampleAr:'أتعلم الإنجليزية كل يوم.', partOfSpeech:'verb' },
  { id:'word-3', word:'achieve', meaningAr:'يحقق', level:'B1', exampleEn:'We can achieve our goals.', exampleAr:'يمكننا تحقيق أهدافنا.', partOfSpeech:'verb' }
]
let position = 0
const products: StudentStoreProduct[] = [{ id:'lab-product', name:'إطار تجريبي', description:'لا يؤثر على حسابك الحقيقي', productType:'frame', priceMoney:0, currency:'IQD', priceDiamonds:100, allowMoney:false, allowDiamonds:true, imageUrl:null }]
const tasks: StudentStoreTask[] = [{ id:'lab-task', title:'تجربة مهمة يومية', description:'مكافأة افتراضية محلية', rewardDiamonds:25, repeatKind:'daily', verificationType:'manual' }]
const wallet: StudentWalletSummary = { diamonds:500, availableBalance:0, heldBalance:0, totalSpent:0 }
const purchased = new Set<string>()
const claimed = new Set<string>()
export const lab = {
  home(): StudentHomeData { return { profile: { id:labUser.id, username:'lab', full_name:'حساب التجربة', avatar_url:stories[0].avatar, role:'student' }, posts, stories, likedIds:[...likes], source:'preview' } },
  like(id:string, liked:boolean) { if(liked) likes.add(id); else likes.delete(id) },
  comments(id:string) { return [...(comments.get(id) ?? [])] },
  comment(id:string, content:string) { comments.set(id,[...this.comments(id),{ id:crypto.randomUUID(), author:'حساب التجربة', avatar:stories[0].avatar, content:content.trim(), createdAt:new Date().toISOString() }]) },
  conversations(): StudentConversation[] { const last=messages[messages.length-1]; return [{ id:'lab-chat', title:'زميل تجريبي', avatar:stories[1].avatar, lastMessage:last.body, lastMessageAt:last.createdAt, unreadCount:0, otherUserId:'lab-peer' }] },
  messages(id:string) { return messages.filter(x=>x.conversationId===id) },
  send(id:string, body:string) { messages.push({ id:crypto.randomUUID(), conversationId:id, senderId:labUser.id, body:body.trim(), createdAt:new Date().toISOString() }) },
  vocabulary() { return { words:words.slice(position), sequence:position, progressPercent:(position/words.length)*100 } },
  complete(sequence:number) { if(sequence!==position || position>=words.length) throw new Error('حدّث الدفعة أولًا.'); position++ },
  translate(text:string) { const dictionary:Record<string,string> = {'small habits improve your english.':'العادات الصغيرة تحسن لغتك الإنجليزية.', 'hello':'مرحبًا','thank you':'شكرًا لك'}; const result=dictionary[text.trim().toLowerCase()]; if(!result) throw new Error('الترجمة التجريبية متاحة لعبارات محددة فقط؛ لا يتم الاتصال بالذكاء الاصطناعي الحقيقي.'); return result },
  store() { return { products:products.filter(p=>!purchased.has(p.id)),tasks:tasks.filter(t=>!claimed.has(t.id)),wallet:{...wallet} } },
  claim(id:string) { const task=tasks.find(t=>t.id===id); if(!task||claimed.has(id)) throw new Error('المهمة غير متاحة.'); claimed.add(id); wallet.diamonds+=task.rewardDiamonds; return wallet.diamonds },
  buy(id:string) { const p=products.find(p=>p.id===id); if(!p||purchased.has(id)||wallet.diamonds<p.priceDiamonds) throw new Error('المنتج غير متاح أو الرصيد غير كافٍ.'); wallet.diamonds-=p.priceDiamonds; purchased.add(id) }
}
