package com.studentiraq.app.capacitorpreview;
import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;
/** Visible data-only FCM notifications, including when the app is not running. No APK-update commands. */
public class StudentMessagingService extends MessagingService {
    @Override public void onNewToken(@NonNull String token){
        super.onNewToken(token);
        getSharedPreferences("student_native_preview_push",MODE_PRIVATE).edit().putString("token",token).apply();
    }
    @Override public void onMessageReceived(@NonNull RemoteMessage message){
        Map<String,String> data=message.getData();
        String kind=data.get("kind");
        if("app_update".equals(kind)||"app_update_push".equals(kind))return;
        super.onMessageReceived(message);
        if(message.getNotification()!=null)return; // Firebase/Capacitor already displays notification payloads.
        if(Build.VERSION.SDK_INT>=33&&ContextCompat.checkSelfPermission(this,Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
        String title=data.get("title"),body=data.get("body");
        if(title==null||title.isEmpty())title="Student";
        if(body==null||body.isEmpty())body=data.get("message");
        if(body==null||body.isEmpty())return;
        String id=data.get("notification_id");if(id==null)id=data.get("id");if(id==null)id=message.getMessageId();
        String channel="student_main";
        if(Build.VERSION.SDK_INT>=26){NotificationManager manager=(NotificationManager)getSystemService(Context.NOTIFICATION_SERVICE);manager.createNotificationChannel(new NotificationChannel(channel,"إشعارات Student",NotificationManager.IMPORTANCE_HIGH));}
        Intent intent=new Intent(this,MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if(id!=null){intent.putExtra("google.message_id",id);intent.putExtra("notification_id",id);}
        int code=id==null?(int)System.currentTimeMillis():id.hashCode();
        PendingIntent pending=PendingIntent.getActivity(this,code,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        String safeTitle=title.substring(0,Math.min(title.length(),120)),safeBody=body.substring(0,Math.min(body.length(),1000));
        NotificationCompat.Builder builder=new NotificationCompat.Builder(this,channel).setSmallIcon(R.drawable.ic_student_notice).setLargeIcon(android.graphics.BitmapFactory.decodeResource(getResources(),R.mipmap.ic_launcher)).setContentTitle(safeTitle).setContentText(safeBody).setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody)).setContentIntent(pending).setAutoCancel(true).setPriority(NotificationCompat.PRIORITY_HIGH);
        try{NotificationManagerCompat.from(this).notify(code,builder.build());}catch(SecurityException ignored){}
    }
}
