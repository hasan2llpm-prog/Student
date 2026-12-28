package com.studentiraq.app.capacitorpreview;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.util.HashSet;
import java.util.Set;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Only signed, content-addressed web assets; never APKs, external scripts, or account data.
 * The preview channel is deliberately independent of the legacy Android updater. */
final class StudentOtaManager {
    private static final String TAG = "StudentOTA";
    private static final String CHANNEL = "student";
    private static final String HOST = "https://raw.githubusercontent.com/hasan2llpm-prog/Student/student-ota-student/";
    private static final byte[] DOMAIN = ("StudentOTA-v1"+Character.toString((char)0)).getBytes(StandardCharsets.UTF_8);
    private static final int MAX_FILES = 3000, MAX_MANIFEST = 768 * 1024;
    private static final long MAX_FILE = 24L * 1024 * 1024, MAX_TOTAL = 80L * 1024 * 1024;
    private static StudentOtaManager INSTANCE;
    static synchronized StudentOtaManager get(Context ctx) {
        if (INSTANCE == null) INSTANCE = new StudentOtaManager(ctx.getApplicationContext());
        return INSTANCE;
    }
    private final Context context;
    private final File root, bundles, objects;
    private final SharedPreferences prefs;
    final ExecutorService executor = Executors.newSingleThreadExecutor();
    private long launchSequence = -1;
    private File launchPath;
    private long lastCheck;
    private volatile String updatePhase="idle";
    private volatile long downloadedBytes=0,totalBytes=0;
    String updatePhase(){return updatePhase;}
    long downloadedBytes(){return downloadedBytes;}
    long totalBytes(){return totalBytes;}
    private StudentOtaManager(Context c) {
        context=c;
        root=new File(c.getFilesDir(),"student-ota-student-v1");
        bundles=new File(root,"bundles"); objects=new File(root,"objects");
        prefs=c.getSharedPreferences("student_ota_pointer_student_v1", Context.MODE_PRIVATE);
        bundles.mkdirs(); objects.mkdirs();
    }
    private long nativeCode() {
        try { PackageInfo info=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
            return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;
        } catch(Exception e){return -1;}
    }
    private long builtinSequence(){
        try(InputStream in=context.getAssets().open("public/student-ota-meta.json")){
            return new JSONObject(new String(readBounded(in,8192),StandardCharsets.UTF_8)).getLong("sequence");
        }catch(Exception e){return 1;}
    }
    private File dir(long seq){return new File(bundles,Long.toString(seq));}
    private boolean validBundle(long seq){
        if(seq<=0)return false;
        try{
            File d=dir(seq); if(!new File(d,"index.html").isFile())return false;
            JSONObject m=new JSONObject(new String(readFile(new File(d,"student-ota-meta.json"),8192),StandardCharsets.UTF_8));
            return m.getLong("sequence")==seq && CHANNEL.equals(m.getString("channel")) && context.getPackageName().equals(m.getString("appId"));
        }catch(Exception e){return false;}
    }
    /** Called before Capacitor creates the bridge, never reloads a live page on update. */
    synchronized File prepareLaunch(){
        if(launchSequence>=0)return launchPath;
        long nativeVersion=nativeCode(), base=builtinSequence();
        if(prefs.getLong("native", -1)!=nativeVersion){
            prefs.edit().putLong("native",nativeVersion).remove("active").remove("pending").remove("attempt").remove("rejected").commit();
        }
        long attempt=prefs.getLong("attempt",0);
        if(attempt>0){
            // Previous launch did not render and acknowledge, so preserve the last known-good bundle.
            prefs.edit().putLong("rejected",Math.max(attempt,prefs.getLong("rejected",0))).remove("attempt").remove("pending").commit();
        }
        long active=prefs.getLong("active",0);
        if(!validBundle(active)){active=0;prefs.edit().remove("active").commit();}
        long pending=prefs.getLong("pending",0);
        if(pending>Math.max(base,active) && pending>prefs.getLong("rejected",0) && validBundle(pending)){
            if(prefs.edit().putLong("attempt",pending).commit()){launchSequence=pending;launchPath=dir(pending);return launchPath;}
        }
        launchSequence=active>0?active:base;
        launchPath=active>0?dir(active):null;
        return launchPath;
    }
    synchronized long sequence(){if(launchSequence<0)prepareLaunch();return launchSequence;}
    synchronized long pending(){return prefs.getLong("pending",0);}
    synchronized boolean ready(long sequence){
        if(sequence()!=sequence)return false;
        long attempt=prefs.getLong("attempt",0);
        if(attempt!=0 && attempt==sequence){
            long old=prefs.getLong("active",0);
            if(!prefs.edit().putLong("active",sequence).putLong("previous",old).remove("attempt").remove("pending").commit())return false;
            executor.execute(()->pruneBundles());
        }
        return true;
    }
    private void pruneBundles(){
        long active=prefs.getLong("active",0), pending=prefs.getLong("pending",0), prev=prefs.getLong("previous",0);
        File[] children=bundles.listFiles();
        if(children!=null)for(File f:children)if(!f.getName().equals(Long.toString(active))&&!f.getName().equals(Long.toString(pending))&&!f.getName().equals(Long.toString(prev)))deleteTree(f);
        File[] cache=objects.listFiles();if(cache==null)return;
        Arrays.sort(cache,(a,b)->Long.compare(a.lastModified(),b.lastModified()));
        long size=0;for(File f:cache)size+=f.length();
        for(File f:cache)if(size>96L*1024*1024){long len=f.length();if(f.delete())size-=len;}
    }
    private static void deleteTree(File file){if(file==null||!file.exists())return; if(file.isDirectory()){File[] children=file.listFiles();if(children!=null)for(File c:children)deleteTree(c);}file.delete();}
    private static byte[] readBounded(InputStream in,int max)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] block=new byte[8192];int n,total=0;
        while((n=in.read(block))!=-1){total+=n;if(total>max)throw new IOException("size limit");out.write(block,0,n);}return out.toByteArray();
    }
    private static byte[] readFile(File f,int max)throws Exception{try(InputStream in=new FileInputStream(f)){return readBounded(in,max);}}
    private static final int MAX_ATTEMPTS=4;
    private static final long MAX_BACKOFF_MS=8000L;
    private static final class RetryableFailure extends IOException {
        final long retryAfterMs;
        RetryableFailure(String message,long retryAfterMs,Throwable cause){super(message,cause);this.retryAfterMs=retryAfterMs;}
    }
    private static IOException networkFailure(IOException e){
        // Never retry certificate/trust errors as ordinary network failure.
        if(e instanceof javax.net.ssl.SSLHandshakeException||e instanceof javax.net.ssl.SSLPeerUnverifiedException)return e;
        return new RetryableFailure("network failure",0,e);
    }
    private static long retryAfterMs(HttpsURLConnection http){
        String value=http.getHeaderField("Retry-After");
        if(value==null)return 0;
        try{long seconds=Long.parseLong(value.trim());return seconds<=0?0:Math.min(seconds,MAX_BACKOFF_MS/1000)*1000;}
        catch(NumberFormatException ignored){return 0;}
    }
    static boolean retryableHttp(int code){return code==408||code==429||(code>=500&&code<=599);}
    static long retryDelayMs(int attempt,long retryAfter,double jitter){
        long base=Math.min(MAX_BACKOFF_MS,500L*(1L<<Math.min(4,Math.max(0,attempt))));
        long randomized=base+(long)(base*.5*Math.max(0,Math.min(1,jitter)));
        return Math.min(MAX_BACKOFF_MS,Math.max(retryAfter,randomized));
    }
    private static void waitToRetry(int attempt,RetryableFailure failure)throws Exception{
        if(attempt+1>=MAX_ATTEMPTS)throw failure;
        long delay=retryDelayMs(attempt,failure.retryAfterMs,Math.random());
        Log.w(TAG,"Transient OTA failure; retry "+(attempt+2)+"/"+MAX_ATTEMPTS+" in "+delay+" ms: "+failure.getMessage());
        try{Thread.sleep(delay);}catch(InterruptedException interrupted){Thread.currentThread().interrupt();throw interrupted;}
    }
    private static int response(HttpsURLConnection http)throws IOException{
        try{return http.getResponseCode();}catch(IOException e){throw networkFailure(e);}
    }
    private static IOException httpFailure(HttpsURLConnection http,int code,String label){
        String message=label+" HTTP "+code;
        return retryableHttp(code)?new RetryableFailure(message,retryAfterMs(http),null):new IOException(message);
    }
    private static InputStream networkInput(HttpsURLConnection http)throws IOException{
        final InputStream stream;
        try{stream=http.getInputStream();}catch(IOException e){throw networkFailure(e);}
        // Separate network reads from filesystem writes: disk errors do not trigger HTTP retries.
        return new FilterInputStream(stream){
            @Override public int read()throws IOException{try{return in.read();}catch(IOException e){throw networkFailure(e);}}
            @Override public int read(byte[] b,int off,int len)throws IOException{try{return in.read(b,off,len);}catch(IOException e){throw networkFailure(e);}}
        };
    }
    private static HttpsURLConnection connect(String suffix)throws Exception{
        HttpsURLConnection http;
        try{http=(HttpsURLConnection)new URL(HOST+suffix).openConnection();}
        catch(IOException e){throw networkFailure(e);}
        http.setConnectTimeout(9000);http.setReadTimeout(15000);http.setInstanceFollowRedirects(false);
        http.setUseCaches(false);http.setRequestProperty("Accept-Encoding","identity");return http;
    }
    private byte[] manifest()throws Exception{
        for(int attempt=0;attempt<MAX_ATTEMPTS;attempt++){
            try {
                HttpsURLConnection http=connect("version.json");
                try {
                    int code=response(http);
                    if(code==404)return null;
                    if(code!=200)throw httpFailure(http,code,"manifest");
                    try(InputStream stream=networkInput(http)){
                        byte[] bytes=readBounded(stream,MAX_MANIFEST);
                        int declared=http.getContentLength();
                        if(declared>=0&&bytes.length<declared)throw new RetryableFailure("manifest truncated",0,null);
                        return bytes;
                    }
                }finally{http.disconnect();}
            }catch(RetryableFailure e){waitToRetry(attempt,e);}
        }
        throw new IOException("manifest retry exhausted");
    }
    PublicKey signingPublicKey()throws Exception{
        PackageManager pm=context.getPackageManager();
        android.content.pm.Signature[] signers;
        if(Build.VERSION.SDK_INT>=28){
            PackageInfo pi=pm.getPackageInfo(context.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            signers=pi.signingInfo.getApkContentsSigners();
        }else signers=pm.getPackageInfo(context.getPackageName(),PackageManager.GET_SIGNATURES).signatures;
        if(signers==null||signers.length!=1)throw new SecurityException("Expected one APK signer");
        return CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(signers[0].toByteArray())).getPublicKey();
    }
    private JSONObject verifiedManifest(byte[] envelope)throws Exception{
        JSONObject wrapper=new JSONObject(new String(envelope,StandardCharsets.UTF_8));
        byte[] payload=Base64.decode(wrapper.getString("payload"),Base64.DEFAULT),signature=Base64.decode(wrapper.getString("signature"),Base64.DEFAULT);
        PublicKey key=signingPublicKey();
        String alg="EC".equalsIgnoreCase(key.getAlgorithm())?"SHA256withECDSA":"SHA256withRSA";
        Signature check=Signature.getInstance(alg);check.initVerify(key);check.update(DOMAIN);check.update(payload);
        if(!check.verify(signature))throw new SecurityException("Invalid OTA signature");
        JSONObject m=new JSONObject(new String(payload,StandardCharsets.UTF_8));
        if(m.getInt("schema")!=1||!context.getPackageName().equals(m.getString("appId"))||!CHANNEL.equals(m.getString("channel"))||nativeCode()<m.getLong("nativeMin")||nativeCode()>m.getLong("nativeMax"))throw new SecurityException("Wrong update channel or shell");
        return m;
    }
    private static String hex(byte[] v){StringBuilder b=new StringBuilder(v.length*2);for(byte x:v)b.append(String.format(java.util.Locale.US,"%02x",x&255));return b.toString();}
    private static boolean safePath(String p){if(p.length()<1||p.length()>200||!p.matches("[A-Za-z0-9_.@/+-]+")||p.startsWith("/")||p.endsWith("/"))return false;for(String part:p.split("/"))if(part.isEmpty()||part.equals(".")||part.equals(".."))return false;return true;}
    private static boolean writeVerified(InputStream input,File dest,String expected,long size)throws Exception{return writeVerified(input,dest,expected,size,null);}
    private static boolean writeVerified(InputStream input,File dest,String expected,long size,java.util.function.LongConsumer onBytes)throws Exception{
        MessageDigest md=MessageDigest.getInstance("SHA-256");long total=0;byte[] buffer=new byte[32768];
        dest.getParentFile().mkdirs();
        try(InputStream in=input;FileOutputStream out=new FileOutputStream(dest)){
            int n;while((n=in.read(buffer))!=-1){total+=n;if(total>size||total>MAX_FILE)return false;md.update(buffer,0,n);out.write(buffer,0,n);if(onBytes!=null)onBytes.accept(total);}out.getFD().sync();
        }
        if(total<size&&onBytes!=null)throw new RetryableFailure("asset truncated",0,null);
        return total==size&&hex(md.digest()).equals(expected);
    }
    private boolean copyVerified(File source,File target,String hash,long size){
        if(source==null||!source.isFile()||source.length()!=size)return false;
        try{return writeVerified(new FileInputStream(source),target,hash,size);}catch(Exception e){return false;}
    }
    private boolean reuseAsset(String path,File target,String hash,long size){
        try{return writeVerified(context.getAssets().open("public/"+path),target,hash,size);}catch(Exception e){return false;}
    }
    /** A partial transfer is never installed or trusted until the complete SHA-256 matches. */
    static boolean validContentRange(String value,long offset,long size){
        return value!=null&&value.equals("bytes "+offset+"-"+(size-1)+"/"+size);
    }
    private static boolean matchesHash(File file,String hash,long size)throws Exception{
        if(!file.isFile()||file.length()!=size)return false;
        MessageDigest md=MessageDigest.getInstance("SHA-256");
        try(InputStream in=new FileInputStream(file)){byte[] b=new byte[32768];int n;while((n=in.read(b))!=-1)md.update(b,0,n);}
        return hex(md.digest()).equals(hash);
    }
    private void download(String hash,long size,File target)throws Exception{
        File cache=new File(objects,hash),partial=new File(objects,hash+".part");
        final long completed=downloadedBytes;
        for(int attempt=0;attempt<MAX_ATTEMPTS;attempt++){
            try{
                if(partial.length()>size)partial.delete();
                if(!matchesHash(partial,hash,size)){
                    if(partial.length()==size)partial.delete();
                    long offset=partial.isFile()?partial.length():0;
                    downloadedBytes=completed+offset;
                    HttpsURLConnection http=connect("objects/"+hash);
                    try{
                        if(offset>0)http.setRequestProperty("Range","bytes="+offset+"-");
                        int code=response(http);
                        if(code==206){
                            if(offset<=0||!validContentRange(http.getHeaderField("Content-Range"),offset,size)){partial.delete();throw new RetryableFailure("invalid range",0,null);}
                        }else if(code==200){offset=0;}
                        else if(code==416&&offset>0){partial.delete();throw new RetryableFailure("range unavailable",0,null);}
                        else throw httpFailure(http,code,"asset");
                        long received=offset;downloadedBytes=completed+received;
                        try(InputStream in=networkInput(http);FileOutputStream out=new FileOutputStream(partial,offset>0)){
                            byte[] buffer=new byte[32768];int n;
                            while((n=in.read(buffer))!=-1){received+=n;if(received>size||received>MAX_FILE)throw new SecurityException("asset size mismatch");out.write(buffer,0,n);downloadedBytes=completed+received;}
                            out.getFD().sync();
                        }
                        if(received!=size)throw new RetryableFailure("asset truncated",0,null);
                    }finally{http.disconnect();}
                }
                if(!matchesHash(partial,hash,size))throw new SecurityException("Update file checksum does not match");
                if(cache.exists()&&!cache.delete())throw new IOException("cache unavailable");
                if(!partial.renameTo(cache))throw new IOException("cache install failed");
                if(!copyVerified(cache,target,hash,size))throw new SecurityException("Update file copy failed");
                cache.setLastModified(System.currentTimeMillis());downloadedBytes=completed+size;return;
            }catch(RetryableFailure e){
                // Keep incomplete object bytes for the next range request; they are never executable.
                downloadedBytes=completed+Math.min(partial.length(),size);
                waitToRetry(attempt,e);
            }catch(SecurityException e){partial.delete();downloadedBytes=completed;throw e;}
        }
        throw new IOException("asset retry exhausted");
    }
    /** Notify only after all signed files have passed verification and are staged. */
    private void notifyReady(JSONObject meta,long seq){
        try{
            if(Build.VERSION.SDK_INT>=33&&androidx.core.content.ContextCompat.checkSelfPermission(context,android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
            String channel="student_interface_updates";
            if(Build.VERSION.SDK_INT>=26){android.app.NotificationManager nm=(android.app.NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);nm.createNotificationChannel(new android.app.NotificationChannel(channel,"تحديثات Student",android.app.NotificationManager.IMPORTANCE_DEFAULT));}
            JSONArray sections=meta.optJSONArray("sections");StringBuilder title=new StringBuilder("تم تحديث");
            if(sections!=null&&sections.length()>0){for(int i=0;i<Math.min(sections.length(),8);i++){String label=sections.optString(i,"");if(!label.isEmpty())title.append(i==0?" ":" و").append(label.substring(0,Math.min(label.length(),100)));}}
            else title.append(" Student");
            String body="أغلق التطبيق كلياً وافتحه وجرب المزايا الجديدة.";
            android.content.Intent intent=new android.content.Intent(context,MainActivity.class).setFlags(android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP|android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP);
            android.app.PendingIntent pi=android.app.PendingIntent.getActivity(context,Long.hashCode(seq),intent,android.app.PendingIntent.FLAG_UPDATE_CURRENT|android.app.PendingIntent.FLAG_IMMUTABLE);
            androidx.core.app.NotificationCompat.Builder n=new androidx.core.app.NotificationCompat.Builder(context,channel).setSmallIcon(R.drawable.ic_student_notice).setContentTitle(title.toString()).setContentText(body).setStyle(new androidx.core.app.NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(pi).setAutoCancel(true);
            androidx.core.app.NotificationManagerCompat.from(context).notify(Long.hashCode(seq),n.build());
        }catch(Exception e){Log.w(TAG,"Update is staged, notification unavailable",e);}
    }
    /** Runs on a single worker; all changed files are staged and verified before pointer commit. */
    String check(){ 
        synchronized(this){if(System.currentTimeMillis()-lastCheck<60000)return "wait";lastCheck=System.currentTimeMillis();}
        File stage=null;downloadedBytes=0;totalBytes=0;updatePhase="checking";
        try{
            byte[] raw=manifest();if(raw==null)return "no-update";
            JSONObject m=verifiedManifest(raw);
            long seq=m.getLong("sequence");
            long min=Math.max(sequence(),Math.max(pending(),prefs.getLong("rejected",0)));
            if(seq<=min)return "current";
            JSONArray files=m.getJSONArray("files");if(files.length()<2||files.length()>MAX_FILES)throw new SecurityException("file count");
            Set<String> paths=new HashSet<>();long total=0;
            for(int i=0;i<files.length();i++){
                JSONObject f=files.getJSONObject(i);String path=f.getString("path"),hash=f.getString("sha256");long bytes=f.getLong("bytes");
                if(!safePath(path)||!paths.add(path)||!hash.matches("[0-9a-f]{64}")||bytes<0||bytes>MAX_FILE)throw new SecurityException("invalid asset manifest");
                total+=bytes;if(total>MAX_TOTAL)throw new SecurityException("update too large");
            }
            if(!paths.contains("index.html")||!paths.contains("student-ota-meta.json"))throw new SecurityException("missing update entry");
            stage=new File(bundles,seq+".staging");deleteTree(stage);if(!stage.mkdirs())throw new IOException("cannot create staging");
            updatePhase="preparing";java.util.List<JSONObject> missing=new java.util.ArrayList<>();java.util.Set<String> missingHashes=new java.util.HashSet<>();long needed=0;
            for(int i=0;i<files.length();i++){
                JSONObject f=files.getJSONObject(i);String path=f.getString("path"),hash=f.getString("sha256");long bytes=f.getLong("bytes");File target=new File(stage,path);
                File old=launchPath==null?null:new File(launchPath,path);
                if(copyVerified(old,target,hash,bytes)||reuseAsset(path,target,hash,bytes))continue;
                File cache=new File(objects,hash);if(copyVerified(cache,target,hash,bytes)){cache.setLastModified(System.currentTimeMillis());continue;}
                if(target.exists())target.delete();missing.add(f);if(missingHashes.add(hash))needed+=bytes;
            }
            totalBytes=needed;updatePhase=needed>0?"downloading":"verifying";
            for(JSONObject f:missing){String hash=f.getString("sha256");long bytes=f.getLong("bytes");File target=new File(stage,f.getString("path"));if(!copyVerified(new File(objects,hash),target,hash,bytes))download(hash,bytes,target);}
            updatePhase="verifying";
            JSONObject meta=new JSONObject(new String(readFile(new File(stage,"student-ota-meta.json"),8192),StandardCharsets.UTF_8));
            if(meta.getLong("sequence")!=seq||!CHANNEL.equals(meta.getString("channel"))||!context.getPackageName().equals(meta.getString("appId")))throw new SecurityException("bundle identity mismatch");
            File finalDir=dir(seq);if(finalDir.exists())deleteTree(finalDir);if(!stage.renameTo(finalDir))throw new IOException("atomic install failed");stage=null;
            synchronized(this){if(!prefs.edit().putLong("pending",seq).commit())throw new IOException("pending pointer could not be stored");}
            updatePhase="ready";return "staged";
        }catch(RetryableFailure e){updatePhase="network-error";Log.w(TAG,"OTA retry exhausted; keeping installed bundle",e);return "retained";}
        catch(Exception e){updatePhase="error";Log.w(TAG,"Update unavailable or rejected; keeping installed bundle",e);return "retained";}
        finally{if(stage!=null)deleteTree(stage);if(!"ready".equals(updatePhase)&&!"network-error".equals(updatePhase)&&!"error".equals(updatePhase))updatePhase="idle";}
    }
}
