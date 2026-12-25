package com.studentiraq.app.capacitorpreview;
import android.app.Application;
import android.util.Log;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
/** Public client configuration recovered from the existing Student Firebase project.
 * No service account or production database credential is embedded. */
public class StudentApplication extends Application {
    @Override public void onCreate(){
        super.onCreate();
        if(FirebaseApp.getApps(this).isEmpty())try{
            FirebaseOptions options=new FirebaseOptions.Builder()
                .setProjectId("student-1fcba")
                .setGcmSenderId("898081758778")
                .setApiKey("AIzaSyCWhbGfLtUymIO3O5itIC9054FOgE0aYi0")
                .setApplicationId("1:898081758778:web:7c7f0fa6b2cb52387e5f03")
                .build();
            FirebaseApp.initializeApp(this,options);
        }catch(Exception e){Log.w("StudentPush","Firebase unavailable in preview");}
    }
}
