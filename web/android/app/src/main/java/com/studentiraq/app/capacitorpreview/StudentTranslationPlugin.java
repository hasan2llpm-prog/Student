package com.studentiraq.app.capacitorpreview;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import com.google.mlkit.nl.translate.Translation;
@CapacitorPlugin(name="StudentTranslation")
public class StudentTranslationPlugin extends Plugin {
    @PluginMethod public void translate(PluginCall call){
        String text=call.getString("text",""), source=call.getString("source","en"), target=call.getString("target","ar");
        if(text.trim().isEmpty()||text.length()>5000||source.equals(target)||(!source.equals("en")&&!source.equals("ar"))||(!target.equals("en")&&!target.equals("ar"))){call.reject("النص أو اللغات غير صالحة");return;}
        TranslatorOptions options=new TranslatorOptions.Builder().setSourceLanguage(source.equals("en")?TranslateLanguage.ENGLISH:TranslateLanguage.ARABIC).setTargetLanguage(target.equals("en")?TranslateLanguage.ENGLISH:TranslateLanguage.ARABIC).build();
        Translator translator=Translation.getClient(options);
        DownloadConditions.Builder builder=new DownloadConditions.Builder();
        if(!Boolean.TRUE.equals(call.getBoolean("allowMobile",false)))builder.requireWifi();
        translator.downloadModelIfNeeded(builder.build()).addOnSuccessListener(v->translator.translate(text).addOnSuccessListener(value->{JSObject result=new JSObject();result.put("text",value);translator.close();call.resolve(result);}).addOnFailureListener(e->{translator.close();call.reject("تعذرت ترجمة النص");})).addOnFailureListener(e->{translator.close();call.reject("نزّل نموذج اللغة عبر Wi-Fi أولاً");});
    }
}
