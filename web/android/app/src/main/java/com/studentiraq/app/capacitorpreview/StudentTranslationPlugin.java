package com.studentiraq.app.capacitorpreview;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import com.google.mlkit.nl.translate.Translation;

/** Same retained directional ML Kit engines as the original Student app.
 * Models are downloaded only once; parallel requests share preparation. */
@CapacitorPlugin(name="StudentTranslation")
public class StudentTranslationPlugin extends Plugin {
    private Engine arToEn, enToAr;
    private static final class Engine {
        final Translator translator;
        private Task<Void> downloading;
        private boolean ready;
        Engine(String source,String target){
            translator=Translation.getClient(new TranslatorOptions.Builder().setSourceLanguage(source).setTargetLanguage(target).build());
        }
        synchronized Task<Void> prepare(boolean allowMobile){
            if(ready)return Tasks.forResult(null);
            if(downloading!=null)return downloading;
            DownloadConditions.Builder conditions=new DownloadConditions.Builder();
            if(!allowMobile)conditions.requireWifi();
            final Task<Void> task=translator.downloadModelIfNeeded(conditions.build());
            downloading=task;
            task.addOnCompleteListener(done->{synchronized(Engine.this){ready=done.isSuccessful();if(downloading==task)downloading=null;}});
            return task;
        }
        synchronized void invalidate(){ready=false;}
        void close(){translator.close();}
    }
    private synchronized Engine engine(String source){
        if(source.equals("en")){
            if(enToAr==null)enToAr=new Engine(TranslateLanguage.ENGLISH,TranslateLanguage.ARABIC);
            return enToAr;
        }
        if(arToEn==null)arToEn=new Engine(TranslateLanguage.ARABIC,TranslateLanguage.ENGLISH);
        return arToEn;
    }
    @PluginMethod public void translate(PluginCall call){
        String text=call.getString("text",""),source=call.getString("source","en"),target=call.getString("target","ar");
        if(text.trim().isEmpty()||text.length()>5000||source.equals(target)||(!source.equals("en")&&!source.equals("ar"))||(!target.equals("en")&&!target.equals("ar"))){call.reject("النص أو اللغات غير صالحة");return;}
        Engine e=engine(source);
        e.prepare(Boolean.TRUE.equals(call.getBoolean("allowMobile",false)))
          .addOnSuccessListener(v->e.translator.translate(text)
            .addOnSuccessListener(value->{JSObject result=new JSObject();result.put("text",value);call.resolve(result);})
            .addOnFailureListener(error->{e.invalidate();call.reject("تعذرت ترجمة النص على الجهاز");}))
          .addOnFailureListener(error->call.reject("تعذر تنزيل نموذج اللغة. تحقق من الإنترنت والمساحة المتاحة."));
    }
    @Override protected synchronized void handleOnDestroy(){
        if(enToAr!=null){enToAr.close();enToAr=null;}
        if(arToEn!=null){arToEn.close();arToEn=null;}
        super.handleOnDestroy();
    }
}
