import {Capacitor,registerPlugin} from '@capacitor/core'
import type {Layout} from './pdfStudioLayout'
import {renderStudioPdf} from './pdfStudioRender'
import {displayFileName} from './pdfStudioModel'
export type StudioFile={file:File;url:string}
export function prepareStudioFile(layout:Layout):StudioFile{
 const bytes=renderStudioPdf(layout),buffer=new Uint8Array(bytes).buffer
 const file=new File([buffer],displayFileName(layout.doc.title),{type:'application/pdf',lastModified:Date.now()})
 return {file,url:URL.createObjectURL(file)}
}
export function canShareStudioFile(file:File){try{return typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files:[file]})}catch{return false}}
export async function shareStudioFile(file:File){if(!canShareStudioFile(file))return false;await navigator.share({files:[file],title:file.name});return true}
export function downloadStudioFile(item:StudioFile){const a=document.createElement('a');a.href=item.url;a.download=item.file.name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove()}

type NativePdfExport={saveAndShare:(options:{base64:string;filename:string})=>Promise<{saved:boolean;shared:boolean}>}
const nativePdf=registerPlugin<NativePdfExport>('StudentPdfExport')
export function nativePdfExportAvailable(){return Capacitor.isPluginAvailable('StudentPdfExport')}
export async function nativeSaveStudioFile(file:File){
 if(!nativePdfExportAvailable())throw Error('الحفظ الأصلي غير متاح في هذه النسخة.')
 if(file.size>12*1024*1024)throw Error('حجم الملف أكبر من 12 MiB.')
 const bytes=new Uint8Array(await file.arrayBuffer());let binary=''
 for(let i=0;i<bytes.length;i+=0x4000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x4000))
 return nativePdf.saveAndShare({base64:btoa(binary),filename:file.name})
}
