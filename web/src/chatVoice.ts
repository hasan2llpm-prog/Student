import {Capacitor,registerPlugin} from '@capacitor/core'
const native=registerPlugin<{start():Promise<void>;stop():Promise<{base64:string}>;cancel():Promise<void>}>('StudentVoiceRecorder')
export type VoiceCapture={finish():Promise<File>;cancel():void}
export async function startVoiceCapture():Promise<VoiceCapture>{
 if(Capacitor.isNativePlatform()&&Capacitor.isPluginAvailable('StudentVoiceRecorder')){
  await native.start()
  return {async finish(){const result=await native.stop(),bytes=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0));if(!bytes.length)throw Error('لم يتم تسجيل صوت.');return new File([bytes],`voice-${Date.now()}.m4a`,{type:'audio/mp4'})},cancel(){void native.cancel().catch(()=>{})}}
 }
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('التسجيل الصوتي غير متاح على هذا الجهاز. يمكنك إرفاق ملف صوتي.')
 const stream=await navigator.mediaDevices.getUserMedia({audio:true})
 const release=()=>stream.getTracks().forEach(t=>t.stop())
 let recorder:MediaRecorder
 try{
  const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus','audio/webm'].find(t=>MediaRecorder.isTypeSupported?.(t))
  recorder=new MediaRecorder(stream,mime?{mimeType:mime,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000})
 }catch(e){release();throw e}
 const parts:Blob[]=[];let cancelled=false
 const result=new Promise<File>((resolve,reject)=>{
  recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data)}
  recorder.onerror=()=>{release();reject(Error('تعذر تسجيل الصوت.'))}
  recorder.onstop=()=>{release();if(cancelled){reject(Error('تم إلغاء التسجيل.'));return}const type=(recorder.mimeType||parts[0]?.type||'audio/webm').split(';')[0],ext=type.includes('mp4')?'m4a':type.includes('ogg')?'ogg':'webm';const blob=new Blob(parts,{type});if(!blob.size){reject(Error('لم يتم تسجيل صوت.'));return}resolve(new File([blob],`voice-${Date.now()}.${ext}`,{type}))}
 })
 void result.catch(()=>{})
 try{recorder.start(1000)}catch(e){release();throw e}
 const timer=window.setTimeout(()=>{if(recorder.state!=='inactive')recorder.stop()},120000)
 return {finish(){clearTimeout(timer);if(recorder.state!=='inactive')recorder.stop();return result},cancel(){clearTimeout(timer);cancelled=true;if(recorder.state!=='inactive')recorder.stop();release()}}
}
