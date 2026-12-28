package com.studentiraq.app.capacitorpreview;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import android.util.Base64;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.util.Arrays;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import javax.net.ssl.HttpsURLConnection;

/** Only signed, strictly newer APKs of this same package; Android always confirms installation. */
@CapacitorPlugin(name="StudentApk")
public class StudentApkPlugin extends Plugin {
    private static final String METADATA="https://raw.githubusercontent.com/hasan2llpm-prog/Student/student-apk-student/version.json";
    private static final String RELEASE="https://github.com/hasan2llpm-prog/Student/releases/download/";
    private static final long MAX_APK=180L*1024*1024;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private volatile String updatePhase="idle";
    private volatile long downloadedBytes=0,totalBytes=0;
    @PluginMethod public void progress(PluginCall call){JSObject state=new JSObject();state.put("phase",updatePhase);state.put("downloadedBytes",downloadedBytes);state.put("totalBytes",totalBytes);call.resolve(state);}
    private long version(PackageInfo p){return Build.VERSION.SDK_INT>=28?p.getLongVersionCode():p.versionCode;}
    private PackageInfo installed() throws Exception{return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(),0);}
    private static HttpsURLConnection connect(String url)throws Exception {
        HttpsURLConnection c=(HttpsURLConnection)new URL(url).openConnection();
        c.setConnectTimeout(15000);c.setReadTimeout(30000);c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Accept-Encoding","identity");c.setUseCaches(false);return c;
    }
    private JSONObject readUpdate()throws Exception{
        HttpsURLConnection c=connect(METADATA);
        byte[] data;
        try{int status=c.getResponseCode();if(status==404)return null;if(status!=200)throw new IOException("metadata unavailable");
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[4096];int n;while((n=in.read(b))!=-1){if(out.size()+n>65536)throw new IOException("metadata too large");out.write(b,0,n);}data=out.toByteArray();}
        }finally{c.disconnect();}
        JSONObject w=new JSONObject(new String(data,StandardCharsets.UTF_8));
        byte[] payload=Base64.decode(w.getString("payload"),Base64.DEFAULT),sig=Base64.decode(w.getString("signature"),Base64.DEFAULT);
        PublicKey key=StudentOtaManager.get(getContext()).signingPublicKey();
        Signature v=Signature.getInstance("EC".equalsIgnoreCase(key.getAlgorithm())?"SHA256withECDSA":"SHA256withRSA");
        v.initVerify(key);v.update(("StudentOTA-v1"+(char)0).getBytes(StandardCharsets.UTF_8));v.update(payload);
        if(!v.verify(sig))throw new SecurityException("bad signature");
        JSONObject m=new JSONObject(new String(payload,StandardCharsets.UTF_8));String name=m.getString("versionName"),hash=m.getString("sha256");
        if(m.getInt("schema")!=1||!"apk".equals(m.getString("kind"))||!"student".equals(m.getString("channel"))||!getContext().getPackageName().equals(m.getString("appId"))||!name.matches("[0-9]+\\.[0-9]+\\.[0-9]+")||!hash.matches("[0-9a-f]{64}")||m.getLong("bytes")<1||m.getLong("bytes")>MAX_APK)throw new SecurityException("invalid APK metadata");
        if(m.getLong("versionCode")<=version(installed()))return null;
        return m;
    }
    @PluginMethod public void check(PluginCall call){worker.execute(()->{try{JSONObject m=readUpdate();JSObject res=new JSObject();res.put("available",m!=null);res.put("version",installed().versionName);if(m!=null)res.put("newVersion",m.getString("versionName"));call.resolve(res);}catch(Exception e){call.reject("تعذر التحقق من إصدار التطبيق.");}});}
    private HttpsURLConnection downloadConnection(String url)throws Exception{
        for(int i=0;i<5;i++){HttpsURLConnection c=connect(url);int status=c.getResponseCode();if(status==200)return c;String loc=c.getHeaderField("Location");c.disconnect();
            if(status<300||status>399||loc==null)throw new IOException("download unavailable");
            URL u=new URL(new URL(url),loc);String h=u.getHost();
            if(!"https".equals(u.getProtocol())||!("github.com".equals(h)||"release-assets.githubusercontent.com".equals(h)||"objects.githubusercontent.com".equals(h)))throw new SecurityException("download origin");
            url=u.toString();
        }throw new IOException("redirect limit");
    }
    private static String hex(byte[] a){StringBuilder b=new StringBuilder();for(byte x:a)b.append(String.format(java.util.Locale.US,"%02x",x&255));return b.toString();}
    private boolean matches(File file,JSONObject m)throws Exception{
        if(!file.isFile()||file.length()!=m.getLong("bytes"))return false;
        MessageDigest digest=MessageDigest.getInstance("SHA-256");try(InputStream in=new FileInputStream(file)){byte[] block=new byte[32768];int n;while((n=in.read(block))!=-1)digest.update(block,0,n);}
        if(!hex(digest.digest()).equals(m.getString("sha256")))return false;
        PackageManager pm=getContext().getPackageManager();int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo a=pm.getPackageArchiveInfo(file.getAbsolutePath(),flags),b=pm.getPackageInfo(getContext().getPackageName(),flags);
        if(a==null||!b.packageName.equals(a.packageName)||version(a)!=m.getLong("versionCode")||version(a)<=version(b))return false;
        android.content.pm.Signature[] sa=Build.VERSION.SDK_INT>=28?a.signingInfo.getApkContentsSigners():a.signatures,sb=Build.VERSION.SDK_INT>=28?b.signingInfo.getApkContentsSigners():b.signatures;
        return sa!=null&&sa.length==1&&sb!=null&&sb.length==1&&Arrays.equals(sa[0].toByteArray(),sb[0].toByteArray());
    }
    @PluginMethod public void install(PluginCall call){
        if(Build.VERSION.SDK_INT>=26&&!getContext().getPackageManager().canRequestPackageInstalls()){
            getActivity().runOnUiThread(()->{try{getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getContext().getPackageName())));call.reject("اسمح بتثبيت التطبيقات من Student ثم اضغط تحديث التطبيق مرة أخرى.");}catch(Exception e){call.reject("تعذر فتح إعدادات التثبيت.");}});return;}
        worker.execute(()->{File temp=null;downloadedBytes=0;totalBytes=0;updatePhase="checking";try{
            JSONObject m=readUpdate();if(m==null){call.reject("لا يوجد إصدار أحدث.");return;}
            File dir=new File(getContext().getCacheDir(),"student-apk");dir.mkdirs();File apk=new File(dir,"Student.apk");
            totalBytes=m.getLong("bytes");updatePhase="preparing";
            if(!matches(apk,m)){
                updatePhase="downloading";temp=new File(dir,"Student.download.apk");String url=RELEASE+"student-v"+m.getString("versionName")+"/Student.apk";
                HttpsURLConnection c=downloadConnection(url);try(InputStream in=c.getInputStream();FileOutputStream out=new FileOutputStream(temp)){byte[] b=new byte[32768];long total=0;int n;while((n=in.read(b))!=-1){total+=n;if(total>m.getLong("bytes"))throw new IOException("size mismatch");out.write(b,0,n);downloadedBytes=total;}out.getFD().sync();}finally{c.disconnect();}
                updatePhase="verifying";if(!matches(temp,m))throw new SecurityException("APK integrity");
                if(apk.exists()&&!apk.delete())throw new IOException("cache");if(!temp.renameTo(apk))throw new IOException("rename");
            }
            downloadedBytes=totalBytes;updatePhase="ready";
            Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",apk);
            Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().runOnUiThread(()->{try{getActivity().startActivity(intent);call.resolve();}catch(Exception e){call.reject("تعذر فتح مثبت Android.");}});
        }catch(Exception e){call.reject("تعذر تنزيل أو التحقق من التحديث. حاول مرة أخرى.");}finally{if(temp!=null)temp.delete();if(!"ready".equals(updatePhase))updatePhase="idle";}});
    }
    @Override protected void handleOnDestroy(){worker.shutdownNow();super.handleOnDestroy();}
}
