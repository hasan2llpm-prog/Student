package com.studentiraq.app.capacitorpreview;

import android.Manifest;
import android.media.MediaRecorder;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;

/** Only records after an explicit user action and Android runtime permission. */
@CapacitorPlugin(name="StudentVoiceRecorder",permissions={@Permission(alias="microphone",strings={Manifest.permission.RECORD_AUDIO})})
public class StudentVoiceRecorderPlugin extends Plugin {
    private MediaRecorder recorder;
    private File file;
    private boolean completed;
    private PluginCall pendingPermission;

    @PluginMethod public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if(recorder!=null || pendingPermission!=null){call.reject("VOICE_ALREADY_RECORDING");return;}
            if(getPermissionState("microphone")!=PermissionState.GRANTED) {
                pendingPermission=call;
                requestPermissionForAlias("microphone",call,"microphonePermission");
            } else begin(call);
        });
    }
    @PermissionCallback private void microphonePermission(PluginCall call) {
        if(pendingPermission!=call){call.reject("VOICE_CANCELLED");return;}
        pendingPermission=null;
        if(getPermissionState("microphone")!=PermissionState.GRANTED){call.reject("VOICE_PERMISSION_DENIED");return;}
        begin(call);
    }
    private void begin(PluginCall call) {
        cleanup();
        try{
            file=File.createTempFile("student-voice-", ".m4a", getContext().getCacheDir());
            recorder=Build.VERSION.SDK_INT>=31?new MediaRecorder(getContext()):new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioChannels(1);
            recorder.setAudioSamplingRate(44100);
            recorder.setAudioEncodingBitRate(64000);
            recorder.setMaxDuration(120000);
            recorder.setMaxFileSize(2*1024*1024);
            recorder.setOutputFile(file.getAbsolutePath());
            recorder.setOnInfoListener((r,what,extra)->{
                if(what==MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED || what==MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) completed=true;
            });
            recorder.prepare();recorder.start();call.resolve();
        } catch(Exception e){cleanup();call.reject("VOICE_START_FAILED");}
    }
    @PluginMethod public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if(recorder==null||file==null){call.reject("VOICE_NOT_RECORDING");return;}
            try{
                if(!completed)recorder.stop();
                recorder.release();recorder=null;
                if(file.length()<1 || file.length()>2*1024*1024)throw new IllegalStateException("VOICE_INVALID_SIZE");
                byte[] buffer=new byte[8192];
                try(FileInputStream in=new FileInputStream(file); ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);
                    JSObject result=new JSObject();result.put("base64",Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP));call.resolve(result);
                }
            }catch(Exception e){call.reject("VOICE_STOP_FAILED");}finally{cleanup();}
        });
    }
    @PluginMethod public void cancel(PluginCall call) {
        getActivity().runOnUiThread(()->{pendingPermission=null;cleanup();call.resolve();});
    }
    private void cleanup() {
        if(recorder!=null){try{recorder.reset();}catch(Exception ignored){}try{recorder.release();}catch(Exception ignored){}recorder=null;}
        if(file!=null){file.delete();file=null;}completed=false;
    }
    @Override protected void handleOnPause(){super.handleOnPause();if(pendingPermission==null)cleanup();}
    @Override protected void handleOnDestroy(){pendingPermission=null;cleanup();super.handleOnDestroy();}
}
