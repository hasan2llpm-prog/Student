import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inspectMP4} from '../supabase/functions/student-reels-r2/media.ts'
import {verifiedThumbnail,MAX_THUMB_BYTES} from '../supabase/functions/student-reels-r2/imagekit.ts'
const dir=mkdtempSync(join(tmpdir(),'reels-validation-'))
try{
const path=join(dir,'edit-list.mp4')
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=blue:s=320x240:r=12:d=1','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path])
const bytes=readFileSync(path),offset=bytes.indexOf('mdhd')+4
assert(offset>4);assert.equal(bytes[offset],0)
const scale=bytes.readUInt32BE(offset+12)
assert(scale>0)
const adjusted=Buffer.from(bytes);adjusted.writeUInt32BE(Math.round(scale*1.5),offset+16)
assert.equal(inspectMP4(adjusted).duration,1.5)
const excessive=Buffer.from(bytes);excessive.writeUInt32BE(61*scale,offset+16)
assert.throws(()=>inspectMP4(excessive),/invalid_media/)
const config={endpoint:'https://ik.imagekit.io/test',publicKey:'public_test=',privateKey:'private_test='},thumb='student-media-v1/reels/00000000-0000-4000-8000-000000000001/thumb.jpg';
assert.equal((await verifiedThumbnail(config,thumb,async()=>new Response(Uint8Array.of(255,216,255,217),{headers:{'content-type':'image/jpeg'}}))).length,4)
await assert.rejects(()=>verifiedThumbnail(config,thumb,async()=>new Response(new Uint8Array(MAX_THUMB_BYTES+1),{headers:{'content-type':'image/jpeg'}})),/invalid_uploaded_media/)
await assert.rejects(()=>verifiedThumbnail(config,thumb,async()=>new Response('HTML',{headers:{'content-type':'text/html'}})),/invalid_uploaded_media/)
console.log('PASS bounded independent durations, reject >60 s; optimized thumbnail and invalid content type')
}finally{rmSync(dir,{recursive:true,force:true})}
