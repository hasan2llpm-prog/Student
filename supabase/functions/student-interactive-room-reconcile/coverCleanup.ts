// Only delete immutable, retired cover objects approved by the privileged SQL
// cleanup queue. Upload, pointer mutation and retention checks stay in SQL.
const uuid="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const pathPattern=new RegExp("^"+uuid+"/"+uuid+"/"+uuid+"\\.(webp|jpg|png)$");
type ErrorResult={code?:string;message?:string};
type Result={data:unknown;error:ErrorResult|null};
type Client={
  rpc:(name:string,args?:Record<string,unknown>)=>PromiseLike<Result>;
  storage:{from:(bucket:string)=>{remove:(paths:string[])=>PromiseLike<Result>}};
};
export async function cleanupCovers(client:Client):Promise<{deleted:number;failures:number;pendingMigration?:boolean}> {
  try {
    const result=await client.rpc("student_rooms_v3_cover_cleanup");
    if(result.error){
      // Safe during rolling deployment only; once SQL is installed all other
      // unexpected failures remain visible to the scheduler and retry later.
      if(result.error.code==="PGRST202"||result.error.code==="42883")return {deleted:0,failures:0,pendingMigration:true};
      return {deleted:0,failures:1};
    }
    if(!Array.isArray(result.data)||result.data.length>30||result.data.some(path=>typeof path!=="string"||!pathPattern.test(path)))return {deleted:0,failures:1};
    const paths=[...new Set<string>(result.data)];
    if(!paths.length)return {deleted:0,failures:0};
    const removed=await client.storage.from("student-room-covers").remove(paths);
    if(removed.error)return {deleted:0,failures:1};
    // A repeated delete following a crashed pass is intentionally idempotent.
    // The DB acknowledgement checks that no active room references the path.
    const ack=await client.rpc("student_rooms_v3_cover_cleaned",{p_paths:paths});
    if(ack.error||typeof ack.data!=="number"||!Number.isInteger(ack.data)||ack.data<0||ack.data>paths.length)return {deleted:0,failures:1};
    return {deleted:ack.data,failures:0};
  }catch{return {deleted:0,failures:1};}
}
