package com.studentiraq.app.capacitorpreview;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Local-only document export. Android's picker explicitly authorizes the
 * destination; no storage permission, arbitrary path, or network access. */
@CapacitorPlugin(name="StudentPdfExport")
public class StudentPdfExportPlugin extends Plugin {
    private static final int MAX_BYTES=12*1024*1024;
    private static final int MAX_BASE64=((MAX_BYTES+2)/3)*4;
    private final ExecutorService writer=Executors.newSingleThreadExecutor();
    private boolean active=false;
    private volatile byte[] pendingPdf;

    static String filename(String raw){
        String s=(raw==null?"Student":raw).replaceAll("[\\p{Cntrl}\\p{Cf}\\\\/:*?\"<>|]"," ").trim();
        if(s.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf"))s=s.substring(0,s.length()-4).trim();
        if(s.isEmpty()||s.equals(".")||s.equals(".."))s="Student";
        if(s.length()>76)s=s.substring(0,76).trim();
        if(!s.isEmpty()&&Character.isHighSurrogate(s.charAt(s.length()-1)))s=s.substring(0,s.length()-1);
        return (s.isEmpty()?"Student":s)+".pdf";
    }
    private static byte[] pdfBytes(String s)throws IllegalArgumentException{
        if(s==null||s.isEmpty()||s.length()>MAX_BASE64||s.length()%4!=0||!s.matches("[A-Za-z0-9+/]+={0,2}"))throw new IllegalArgumentException("invalid_pdf");
        byte[] data=Base64.decode(s,Base64.NO_WRAP);
        if(data.length<12||data.length>MAX_BYTES||data[0]!='%'||data[1]!='P'||data[2]!='D'||data[3]!='F'||data[4]!='-')throw new IllegalArgumentException("invalid_pdf");
        int tail=Math.min(2048,data.length);
        if(!new String(data,data.length-tail,tail,StandardCharsets.US_ASCII).contains("%%EOF"))throw new IllegalArgumentException("invalid_pdf");
        return data;
    }
    private synchronized boolean begin(){if(active)return false;active=true;return true;}
    private synchronized void end(){active=false;pendingPdf=null;}
    private static JSObject result(boolean saved,boolean shared){JSObject out=new JSObject();out.put("saved",saved);out.put("shared",shared);return out;}

    @PluginMethod public void saveAndShare(PluginCall call){
        if(!begin()){call.reject("هناك ملف قيد الحفظ.");return;}
        final String encoded=call.getString("base64");
        if(encoded==null||encoded.length()>MAX_BASE64||encoded.length()<16){end();call.reject("ملف PDF غير صالح أو كبير جداً.");return;}
        final String name=filename(call.getString("filename"));
        writer.execute(()->{
            try{pendingPdf=pdfBytes(encoded);}catch(Exception e){end();call.reject("ملف PDF غير صالح أو كبير جداً.");return;}
            getActivity().runOnUiThread(()->{
                try{
                    Intent picker=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/pdf");
                    picker.putExtra(Intent.EXTRA_TITLE,name);
                    startActivityForResult(call,picker,"onDocumentChosen");
                }catch(Exception e){end();call.reject("تعذر فتح نافذة حفظ الملف.");}
            });
        });
    }
    @ActivityCallback private void onDocumentChosen(PluginCall call,ActivityResult activityResult){
        if(call==null){end();return;}
        if(activityResult.getResultCode()!=Activity.RESULT_OK||activityResult.getData()==null||activityResult.getData().getData()==null){end();call.resolve(result(false,false));return;}
        final Uri uri=activityResult.getData().getData();
        if(!"content".equals(uri.getScheme())){end();call.reject("مسار حفظ غير صالح.");return;}
        writer.execute(()->{
            try{
                byte[] pdf=pendingPdf;if(pdf==null)throw new java.io.IOException("document_unavailable");
                try(OutputStream out=getContext().getContentResolver().openOutputStream(uri,"wt")){
                    if(out==null)throw new java.io.IOException("document_unavailable");
                    out.write(pdf);out.flush();
                }
                getActivity().runOnUiThread(()->{
                    boolean shown=false;
                    try{
                        Intent share=new Intent(Intent.ACTION_SEND).setType("application/pdf").putExtra(Intent.EXTRA_STREAM,uri);
                        share.setClipData(ClipData.newUri(getContext().getContentResolver(),"Student PDF",uri));
                        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        getActivity().startActivity(Intent.createChooser(share,"مشاركة PDF"));
                        shown=true;
                    }catch(Exception ignored){}
                    end();call.resolve(result(true,shown));
                });
            }catch(Exception e){end();call.reject("تعذر حفظ PDF. تحقق من مساحة الهاتف وحاول مجدداً.");}
        });
    }
    @Override protected void handleOnDestroy(){writer.shutdownNow();end();super.handleOnDestroy();}
}
