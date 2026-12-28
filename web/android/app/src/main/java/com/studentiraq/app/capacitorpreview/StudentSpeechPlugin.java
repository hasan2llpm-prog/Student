package com.studentiraq.app.capacitorpreview;

import android.media.AudioAttributes;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * Original Student Android speech engine, exposed to the clean Capacitor UI.
 * Uses the selected device TTS engine; offline installed voices take priority.
 * Android's Voice API has no mandatory gender property, so a female voice is
 * preferred only when the engine identifies it, otherwise the original
 * Student quality/latency selection is preserved.
 */
@CapacitorPlugin(name = "StudentSpeech")
public class StudentSpeechPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextToSpeech engine;
    private boolean ready = false, initializing = false, destroyed = false;
    private Request current;
    private int engineGeneration = 0;
    private Runnable timeout, initTimeout;

    private static final class Request {
        final PluginCall call;
        final String id = "student-" + UUID.randomUUID();
        final String text, accent;
        final float rate;
        Request(PluginCall call, String text, String accent, float rate) {
            this.call = call; this.text = text; this.accent = accent; this.rate = rate;
        }
    }

    @PluginMethod public void speak(PluginCall call) {
        final String text = call.getString("text", "").trim();
        final String accent = call.getString("accent", "american");
        final Double speed = call.getDouble("rate", 1.0);
        final float rate = speed == null || (Double.isNaN(speed) || Double.isInfinite(speed))
            ? 1.0f : (float) Math.max(0.5, Math.min(1.5, speed));
        if (text.isEmpty() || text.length() > TextToSpeech.getMaxSpeechInputLength() ||
                !("american".equals(accent) || "british".equals(accent))) {
            call.reject("INVALID_SPEECH_REQUEST"); return;
        }
        main.post(() -> {
            if (destroyed) { call.reject("SPEECH_DESTROYED"); return; }
            stopCurrent("SPEECH_STOPPED");
            current = new Request(call, text, accent, rate);
            if (ready && engine != null) { speakCurrent(); return; }
            ensureEngine();
        });
    }

    private void ensureEngine() {
        if (initializing || destroyed) return;
        if (engine != null) { engine.shutdown(); engine = null; }
        ready = false; initializing = true;
        final int generation = ++engineGeneration;
        initTimeout = () -> {
            if (generation != engineGeneration || !initializing) return;
            initializing = false; ready = false; engineGeneration++;
            clearInitTimeout();
            if (engine != null) { try { engine.shutdown(); } catch (Exception ignored) {} engine = null; }
            finishCurrent("SPEECH_ENGINE_TIMEOUT");
        };
        main.postDelayed(initTimeout, 8000);
        try {
            engine = new TextToSpeech(getContext().getApplicationContext(), status -> main.post(() -> {
                if (generation != engineGeneration || destroyed || engine == null) return;
                clearInitTimeout();
                initializing = false;
                ready = status == TextToSpeech.SUCCESS;
                if (!ready) { finishCurrent("SPEECH_ENGINE_UNAVAILABLE"); return; }
                try { engine.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()); } catch (Exception ignored) {}
                engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { }
                    @Override public void onDone(String id) { main.post(() -> finishIfCurrent(id, null)); }
                    @Override public void onError(String id) { main.post(() -> finishIfCurrent(id, "SPEECH_ENGINE_ERROR")); }
                    @Override public void onError(String id, int code) { onError(id); }
                    @Override public void onStop(String id, boolean interrupted) { main.post(() -> finishIfCurrent(id, "SPEECH_STOPPED")); }
                });
                speakCurrent();
            }));
        } catch (Exception e) {
            clearInitTimeout(); initializing = false; ready = false; finishCurrent("SPEECH_ENGINE_UNAVAILABLE");
        }
    }

    private static boolean femaleIdentified(Voice voice) {
        String name = voice.getName().toLowerCase(Locale.ROOT);
        // Do not guess gender from opaque voice ids, nor raise pitch artificially.
        if (name.matches(".*(?:^|[-_ .])(?:female|woman|feminine|samantha|zira|serena|karen|moira|tessa|victoria|susan|joanna|amy|emma)(?:$|[-_ .]).*")) return true;
        Set<String> features = voice.getFeatures();
        if (features != null) for (String feature : features) {
            String f = feature.toLowerCase(Locale.ROOT);
            if (f.equals("female") || f.equals("gender_female") || f.equals("gender=female")) return true;
        }
        return false;
    }

    private void speakCurrent() {
        Request req = current;
        if (req == null || !ready || engine == null) return;
        try {
            Locale locale = "british".equals(req.accent) ? Locale.UK : Locale.US;
            int language = engine.setLanguage(locale);
            if (language == TextToSpeech.LANG_MISSING_DATA || language == TextToSpeech.LANG_NOT_SUPPORTED) {
                finishCurrent("SPEECH_LANGUAGE_UNAVAILABLE"); return;
            }
            // The old Kotlin StudentSpeechController sorts local voices by quality
            // and latency. Preserve that behaviour for unlabelled voices.
            Set<Voice> voices = engine.getVoices();
            List<Voice> candidates = new ArrayList<>();
            if (voices != null) for (Voice voice : voices) {
                if (voice.getLocale() != null && "en".equalsIgnoreCase(voice.getLocale().getLanguage())
                        && locale.getCountry().equalsIgnoreCase(voice.getLocale().getCountry())
                        && (voice.getFeatures() == null || !voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))) {
                    candidates.add(voice);
                }
            }
            candidates.sort(Comparator
                .comparing(Voice::isNetworkConnectionRequired)
                .thenComparing(v -> !femaleIdentified(v))
                .thenComparing(Comparator.comparingInt(Voice::getQuality).reversed())
                .thenComparingInt(Voice::getLatency));
            for (Voice voice : candidates) {
                if (engine.setVoice(voice) == TextToSpeech.SUCCESS) break;
            }
            engine.setPitch(1.0f);
            engine.setSpeechRate(req.rate);
            int started = engine.speak(req.text, TextToSpeech.QUEUE_FLUSH, null, req.id);
            if (started != TextToSpeech.SUCCESS) { finishIfCurrent(req.id, "SPEECH_ENGINE_ERROR"); return; }
            // If an engine never calls back, release the JS request rather than leave it stuck.
            clearTimeout();
            timeout = () -> { if (current != null && req.id.equals(current.id)) stopCurrent("SPEECH_TIMEOUT"); };
            main.postDelayed(timeout, Math.min(120000L, 10000L + req.text.length() * 250L));
        } catch (Exception e) { finishIfCurrent(req.id, "SPEECH_ENGINE_ERROR"); }
    }

    private void finishIfCurrent(String id, String error) {
        if (current != null && current.id.equals(id)) finishCurrent(error);
    }
    private void clearInitTimeout() { if (initTimeout != null) { main.removeCallbacks(initTimeout); initTimeout = null; } }
    private void clearTimeout() { if (timeout != null) { main.removeCallbacks(timeout); timeout = null; } }
    private void finishCurrent(String error) {
        clearTimeout();
        Request request = current; current = null;
        if (request == null) return;
        if (error == null) { JSObject result = new JSObject(); result.put("completed", true); request.call.resolve(result); }
        else request.call.reject(error);
    }
    private void stopCurrent(String reason) {
        clearTimeout();
        Request request = current; current = null;
        if (engine != null) try { engine.stop(); } catch (Exception ignored) { }
        if (request != null) request.call.reject(reason);
    }
    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> { stopCurrent("SPEECH_STOPPED"); call.resolve(); });
    }
    @PluginMethod public void dispose(PluginCall call) {
        main.post(() -> { releaseEngine(); call.resolve(); });
    }
    private void releaseEngine() {
        stopCurrent("SPEECH_STOPPED");
        engineGeneration++; ready = false; initializing = false; clearInitTimeout();
        if (engine != null) { engine.shutdown(); engine = null; }
    }
    @Override protected void handleOnPause() { main.post(() -> stopCurrent("SPEECH_STOPPED")); }
    @Override protected void handleOnDestroy() { main.post(() -> { destroyed = true; releaseEngine(); }); }
}
