import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHmac,createHash} from 'node:crypto'
import {inspectMP4,inspectJPEG} from '../supabase/functions/student-reels-r2/media.ts'
import {presign} from '../supabase/functions/student-reels-r2/r2.ts'
const dir=mkdtempSync(join(tmpdir(),'reels-test-'))
try{
 const ff=(args:string[])=>execFileSync('ffmpeg',['-v','error',...args],{stdio:'pipe'})
 const gen=(name:string,width:number,height:number,duration:number,rate=5)=>ff(['-f','lavfi','-i',`color=size=${width}x${height}:rate=${rate}`,'-t',String(duration),'-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart','-y',join(dir,name)])
 gen('good.mp4',720,1280,1,30);gen('large.mp4',1920,1080,1);gen('long.mp4',320,240,61)
 ff(['-i',join(dir,'good.mp4'),'-vf','scale=360:640','-frames:v','1','-y',join(dir,'thumb.jpg')])
 assert.deepEqual(inspectMP4(readFileSync(join(dir,'good.mp4'))),{width:720,height:1280,duration:1})
 assert.throws(()=>inspectMP4(readFileSync(join(dir,'large.mp4'))));assert.throws(()=>inspectMP4(readFileSync(join(dir,'long.mp4'))))
 assert.throws(()=>inspectMP4(new Uint8Array(1000)))
 assert.deepEqual(inspectJPEG(readFileSync(join(dir,'thumb.jpg'))),{width:360,height:640})
 assert.throws(()=>inspectJPEG(new Uint8Array(100)))
 const config={account:'1234567890abcdef1234567890abcdef',access:'fixture-access',secret:'fixture-secret',bucket:'test-bucket'},date=new Date('2026-12-27T00:00:00Z')
 const signed=new URL(await presign(config,'PUT','student-reels-v2/example/staging-video.mp4',120,123,'video/mp4',date))
 assert.equal(signed.searchParams.get('X-Amz-SignedHeaders'),'content-length;content-type;host')
 assert.equal(signed.searchParams.get('X-Amz-Expires'),'120')
 const signature=signed.searchParams.get('X-Amz-Signature');signed.searchParams.delete('X-Amz-Signature')
 // Independent Node crypto check using canonical serialized request and key derivation.
 const query=signed.search.slice(1),scope='20261227/auto/s3/aws4_request',canonical=['PUT',signed.pathname,query,'content-length:123\ncontent-type:video/mp4\nhost:'+signed.host+'\n','content-length;content-type;host','UNSIGNED-PAYLOAD'].join('\n')
 const h=(key:Buffer|string,value:string)=>createHmac('sha256',key).update(value).digest()
 const signing=h(h(h(h('AWS4'+config.secret,'20261227'),'auto'),'s3'),'aws4_request')
 assert.equal(signature,h(signing,'AWS4-HMAC-SHA256\n20261227T000000Z\n'+scope+'\n'+createHash('sha256').update(canonical).digest('hex')).toString('hex'))
 assert.notEqual(await presign(config,'PUT','student-reels-v2/example/staging-video.mp4',120,124,'video/mp4',date),await presign(config,'PUT','student-reels-v2/example/staging-video.mp4',120,123,'video/mp4',date))
 assert.rejects(()=>presign(config,'PUT','bad',20,0,'video/mp4',date))
 assert.equal(new URL(await presign(config,'HEAD','',30)).pathname,'/test-bucket')
 console.log('PASS: real MP4/JPEG fixtures, over-resolution/duration, invalid media and SigV4 content length/type binding')
}finally{rmSync(dir,{recursive:true,force:true})}
