type DictionaryWord={word:string;meaning_ar:string;part_of_speech?:string}
type BrowserTranslator={translate:(text:string)=>Promise<string>;destroy?:()=>void}
type TranslatorFactory={availability:(options:{sourceLanguage:string;targetLanguage:string})=>Promise<string>;create:(options:{sourceLanguage:string;targetLanguage:string})=>Promise<BrowserTranslator>}
import {loadVocabulary as words} from './vocabularyCache'
import {isNative,nativeTranslate} from './mobileRuntime'
export async function translateChatText(value:string){const text=value.trim();if(!text)throw Error('لا يوجد نص للترجمة');const sourceLanguage=/[\u0600-\u06ff]/.test(text)?'ar':'en';const targetLanguage=sourceLanguage==='ar'?'en':'ar';if(isNative){try{return {text:await nativeTranslate(text,sourceLanguage,targetLanguage),source:'ترجمة Google على الجهاز'}}catch{}}const factory=(globalThis as unknown as {Translator?:TranslatorFactory}).Translator;
 if(factory){let translator:BrowserTranslator|undefined;try{const opts={sourceLanguage,targetLanguage};if(await factory.availability(opts)!=='unavailable'){translator=await factory.create(opts);return {text:await translator.translate(text),source:'ترجمة على الجهاز'}}}catch{/* If device or model is unavailable, use the actual embedded dictionary. */}finally{translator?.destroy?.()}}
 const db=await words();if(sourceLanguage==='en'){const tokens=[...new Set(text.toLowerCase().match(/[a-z]+(?:[-'][a-z]+)*/g)||[])].slice(0,20);const found=tokens.map(word=>{const row=db.find(x=>x.word.toLowerCase().split(' / ').includes(word));return row?`${word}: ${row.meaning_ar}`:null}).filter(Boolean);if(found.length)return {text:found.join('\n'),source:tokens.length===1?'قاموس Student':'معاني الكلمات من قاموس Student، وليست ترجمة الجملة كاملة'}}else{const exact=db.find(x=>x.meaning_ar.trim()===text);if(exact)return {text:exact.word,source:'قاموس Student'}}
 throw Error('ترجمة الجمل تحتاج دعم الترجمة على الجهاز أو خدمة ترجمة خاصة بالمختبر. لا تُرسل رسائلك إلى خدمة خارجية.')
}
