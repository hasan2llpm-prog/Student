import assert from "node:assert/strict";
import {cleanupCovers} from "../supabase/functions/student-interactive-room-reconcile/coverCleanup.ts";
const valid="11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/33333333-3333-3333-3333-333333333333.webp";
const calls:Array<unknown>=[];
function fake(opts:{paths?:unknown;rpcCode?:string;storageError?:boolean;ackError?:boolean}={}){
  return {
    rpc:async(name:string,args?:Record<string,unknown>)=>{
      calls.push([name,args]);
      if(name==="student_rooms_v3_cover_cleanup")return {data:opts.paths??[valid],error:opts.rpcCode?{code:opts.rpcCode}:null};
      assert.equal(name,"student_rooms_v3_cover_cleaned");assert.deepEqual(args,{p_paths:[valid]});
      return {data:1,error:opts.ackError?{message:"fail"}:null};
    },
    storage:{from:(bucket:string)=>{
      assert.equal(bucket,"student-room-covers");
      return {remove:async(paths:string[])=>{
        calls.push(["remove",paths]);assert.deepEqual(paths,[valid]);
        return {data:[],error:opts.storageError?{message:"fail"}:null};
      }};
    }}
  };
}
assert.deepEqual(await cleanupCovers(fake({paths:[valid,valid]})),{deleted:1,failures:0});assert.equal(calls.length,3);calls.length=0;
assert.deepEqual(await cleanupCovers(fake({paths:["other-bucket/secret.txt"]})),{deleted:0,failures:1});assert.equal(calls.length,1);calls.length=0;
assert.deepEqual(await cleanupCovers(fake({storageError:true})),{deleted:0,failures:1});assert.equal(calls.length,2);calls.length=0;
assert.deepEqual(await cleanupCovers(fake({ackError:true})),{deleted:0,failures:1});assert.equal(calls.length,3);calls.length=0;
assert.deepEqual(await cleanupCovers(fake({paths:[]})),{deleted:0,failures:0});assert.equal(calls.length,1);calls.length=0;
assert.deepEqual(await cleanupCovers(fake({rpcCode:"PGRST202"})),{deleted:0,failures:0,pendingMigration:true});assert.equal(calls.length,1);
console.log("Cover cleanup tests passed: isolated bucket, strict immutable path, dedupe, retry on delete/ack failure, absent migration safe.");
