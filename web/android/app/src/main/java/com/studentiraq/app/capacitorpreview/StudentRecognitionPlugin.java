package com.studentiraq.app.capacitorpreview;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

/** Short, explicit microphone sessions for placement practice. Audio is never
 * persisted or uploaded by Student; the installed speech service may use its
 * own recognition network, as disclosed on the speaking screen. */
@CapacitorPlugin(name="StudentRecognition", permissions={
        @Permission(alias="microphone", strings={Manifest.permission.RECORD_AUDIO})
})
public class StudentRecognitionPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer recognizer;
    private PluginCall current;
    private PluginCall permissionCall;
    private boolean permissionCancelled, destroyed;
    private Runnable timeout;
    private int generation;
    @PluginMethod public void available(PluginCall call) {
        main.post(() -> {
            JSObject data = new JSObject();
            data.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()) ||
                    (Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext())));
            call.resolve(data);
        });
    }
    @PluginMethod public void listen(PluginCall call) {
        main.post(() -> {
            if(destroyed){call.reject("destroyed");return;}
            // An OS dialog can pause the activity. Keep just one request until
            // its callback returns, even if the web screen has cancelled it.
            if(permissionCall!=null){call.reject("permission_pending");return;}
            if(getPermissionState("microphone") != PermissionState.GRANTED){
                permissionCall=call;permissionCancelled=false;
                try{requestPermissionForAlias("microphone",call,"microphoneResult");}catch(Exception e){permissionCall=null;call.reject("permission_unavailable");}
            }else start(call);
        });
    }
    @PermissionCallback private void microphoneResult(PluginCall call) {
        main.post(() -> {
            if(permissionCall==null||call==null||!permissionCall.getCallbackId().equals(call.getCallbackId()))return;
            boolean cancelled=permissionCancelled||destroyed;
            permissionCall=null;permissionCancelled=false;
            if(cancelled){call.reject("cancelled");return;}
            if(getPermissionState("microphone")!=PermissionState.GRANTED)call.reject("permission_denied");
            else start(call);
        });
    }
    private void start(PluginCall call) {
        if(destroyed){call.reject("destroyed");return;}
        end("cancelled", null);
        final int run=++generation;
        try {
            boolean local=Build.VERSION.SDK_INT>=31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext());
            if (!local && !SpeechRecognizer.isRecognitionAvailable(getContext())) {
                call.reject("unavailable"); return;
            }
            current=call;
            recognizer=local?SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext()):SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle p){}
                @Override public void onBeginningOfSpeech(){}
                @Override public void onRmsChanged(float value){}
                @Override public void onBufferReceived(byte[] buffer){}
                @Override public void onEndOfSpeech(){}
                @Override public void onError(int error){if(run==generation)end("recognition_"+error,null);}
                @Override public void onResults(Bundle results){
                    if(run!=generation)return;
                    ArrayList<String> texts=results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if(texts==null||texts.isEmpty()||texts.get(0).trim().isEmpty())end("no_speech",null);
                    else end(null,texts.get(0));
                }
                @Override public void onPartialResults(Bundle p){}
                @Override public void onEvent(int kind,Bundle p){}
            });
            Intent intent=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE,"en-US");
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS,false);
            if(local)intent.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,true);
            timeout=()->{if(run==generation)end("timeout",null);};
            main.postDelayed(timeout,22000);
            recognizer.startListening(intent);
        } catch (Exception e) { if(current==call)end("unavailable",null);else call.reject("unavailable"); }
    }
    private void end(String error,String transcript) {
        generation++;
        final PluginCall call=current;current=null;
        if(timeout!=null){main.removeCallbacks(timeout);timeout=null;}
        if(recognizer!=null){try{recognizer.cancel();recognizer.destroy();}catch(Exception ignored){}recognizer=null;}
        if(call!=null){if(error!=null)call.reject(error);else{JSObject data=new JSObject();data.put("transcript",transcript);call.resolve(data);}}
    }
    private void cancelPendingPermission(){
        // Leave Capacitor's saved call alive until the system permission callback.
        if(permissionCall!=null)permissionCancelled=true;
    }
    @PluginMethod public void cancel(PluginCall call){main.post(()->{cancelPendingPermission();end("cancelled",null);call.resolve();});}
    // The permission dialog itself may pause the activity. Stop only an
    // already-running recognizer; the explicit web cancel handles navigation.
    @Override protected void handleOnPause(){main.post(()->{if(current!=null)end("cancelled",null);});}
    @Override protected void handleOnDestroy(){main.post(()->{destroyed=true;cancelPendingPermission();end("cancelled",null);});}
}
