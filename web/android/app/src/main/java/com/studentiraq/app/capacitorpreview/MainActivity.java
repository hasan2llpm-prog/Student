package com.studentiraq.app.capacitorpreview;
import android.os.Bundle;
import android.content.Context;
import android.webkit.WebView;
import android.webkit.WebSettings;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;
import java.io.File;
public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState){
        registerPlugin(StudentOtaPlugin.class);
        registerPlugin(StudentTranslationPlugin.class);
        registerPlugin(StudentSpeechPlugin.class);
        registerPlugin(StudentRecognitionPlugin.class);
        registerPlugin(StudentVoiceRecorderPlugin.class);
        registerPlugin(StudentApkPlugin.class);
        registerPlugin(StudentPdfExportPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if(bridge!=null&&bridge.getWebView()!=null){
            WebView view=bridge.getWebView();
            view.getSettings().setDefaultTextEncodingName("UTF-8");
            view.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            WebView.setWebContentsDebuggingEnabled(false);
            // HTTP cache only. Never clear app data, databases, preferences, cookies, or localStorage.
            android.content.SharedPreferences p=getSharedPreferences("student_shell_migration_v1",Context.MODE_PRIVATE);
            if(!p.getBoolean("cached_assets_cleaned",false)){view.clearCache(true);p.edit().putBoolean("cached_assets_cleaned",true).apply();}
        }
    }
    @Override protected void load(){
        File selected=StudentOtaManager.get(getApplicationContext()).prepareLaunch();
        if(selected!=null)bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH,selected.getAbsolutePath()));
        super.load();
    }
}
