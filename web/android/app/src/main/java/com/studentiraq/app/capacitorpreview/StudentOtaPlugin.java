package com.studentiraq.app.capacitorpreview;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
@CapacitorPlugin(name="StudentOta")
public class StudentOtaPlugin extends Plugin {
    @PluginMethod public void ready(PluginCall call){
        Object raw=call.getData().opt("sequence");
        Long sequence=raw instanceof Number?((Number)raw).longValue():null;
        if(sequence==null){call.reject("إصدار غير صالح");return;}
        JSObject out=new JSObject();out.put("ok",StudentOtaManager.get(getContext()).ready(sequence));call.resolve(out);
    }
    @PluginMethod public void info(PluginCall call){
        StudentOtaManager m=StudentOtaManager.get(getContext());JSObject out=new JSObject();out.put("sequence",m.sequence());out.put("pending",m.pending());out.put("phase",m.updatePhase());out.put("downloadedBytes",m.downloadedBytes());out.put("totalBytes",m.totalBytes());try{out.put("nativeVersionName",getContext().getPackageManager().getPackageInfo(getContext().getPackageName(),0).versionName);}catch(Exception ignored){}call.resolve(out);
    }
    @PluginMethod public void check(PluginCall call){
        StudentOtaManager m=StudentOtaManager.get(getContext());
        m.executor.execute(()->{JSObject out=new JSObject();out.put("status",m.check());call.resolve(out);});
    }
}
