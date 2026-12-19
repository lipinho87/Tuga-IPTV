package pt.novoiptv.app;

import android.content.Context;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class LiveStreamFormat {
    static final String AUTO = "auto";
    static final String HLS = "hls";
    static final String MPEG_TS = "mpegts";
    private static final String PREFS = "tugaiptv_settings";
    private static final String KEY = "live_stream_format";
    private static final Pattern EXTENSION = Pattern.compile("(?i)\\.(ts|m3u8)(?=([?#]|$))");

    private LiveStreamFormat() { }

    static String selected(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, AUTO);
    }

    static void setSelected(Context context, String format) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, format).apply();
    }

    static String label(Context context) {
        String format = selected(context);
        if (HLS.equals(format)) return "HLS";
        if (MPEG_TS.equals(format)) return "MPEG-TS";
        return "Automático";
    }

    static String apply(Context context, String url) {
        if (url == null || AUTO.equals(selected(context))) return url;
        String target = HLS.equals(selected(context)) ? ".m3u8" : ".ts";
        Matcher matcher = EXTENSION.matcher(url);
        return matcher.find() ? matcher.replaceFirst(target) : url;
    }
}
