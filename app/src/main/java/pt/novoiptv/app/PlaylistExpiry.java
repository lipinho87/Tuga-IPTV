package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Until when each playlist is valid, as told by its Xtream server. Plain M3U lists do not say. */
final class PlaylistExpiry {
    private static final ExecutorService EXECUTOR = Executors.newFixedThreadPool(3);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final long DAY_MS = 86_400_000L;
    private static final long UNKNOWN = 0;
    private static final long NEVER = -1;

    private PlaylistExpiry() { }

    /** Asks the servers again and calls back on the main thread after each answer. */
    static void refresh(Context context, boolean onlyActive, Runnable updated) {
        Context app = context.getApplicationContext();
        JSONArray playlists = playlists(app);
        String activeId = playlistPrefs(app).getString("active_id", "");
        for (int i = 0; i < playlists.length(); i++) {
            JSONObject item = playlists.optJSONObject(i);
            if (item == null || onlyActive && !activeId.equals(item.optString("id"))) continue;
            EXECUTOR.execute(() -> {
                long expiry = fetch(item);
                if (expiry == UNKNOWN) return;
                prefs(app).edit().putLong(key(item), expiry).apply();
                MAIN.post(updated);
            });
        }
    }

    private static long fetch(JSONObject item) {
        try {
            JSONObject source = IptvVideoLoader.xtreamSource(item);
            if (source == null) return UNKNOWN;
            JSONObject user = new JSONObject(IptvPlaylistLoader.download(
                    source.optString("server").trim().replaceAll("/+$", "")
                            + "/player_api.php?username=" + Uri.encode(source.optString("username"))
                            + "&password=" + Uri.encode(source.optString("password"))))
                    .getJSONObject("user_info");
            return parse(user);
        } catch (Exception | OutOfMemoryError ignored) {
            return UNKNOWN; // Keeps the last known date while the server is unreachable.
        }
    }

    /** Milliseconds; servers send null for accounts without an end date. */
    static long parse(JSONObject user) {
        if (!user.has("exp_date")) return UNKNOWN;
        String value = user.isNull("exp_date") ? "" : user.optString("exp_date").trim();
        if (value.isEmpty() || "null".equals(value)) {
            return "1".equals(user.optString("auth")) ? NEVER : UNKNOWN;
        }
        try {
            long seconds = Long.parseLong(value);
            return seconds > 0 ? seconds * 1000L : UNKNOWN;
        } catch (NumberFormatException ignored) {
            return UNKNOWN;
        }
    }

    /** Empty when the end date is not known. */
    static String describe(Context context, JSONObject item) {
        return describe(prefs(context).getLong(key(item), UNKNOWN), System.currentTimeMillis(),
                AppLanguage.isEnglish(context));
    }

    static String describe(long expiry, long now, boolean english) {
        if (expiry == UNKNOWN) return "";
        if (expiry == NEVER) return english ? "No end date" : "Sem data de fim";
        String date = new SimpleDateFormat("dd/MM/yyyy", Locale.ROOT).format(new Date(expiry));
        long left = expiry - now;
        if (left <= 0) return (english ? "Expired on " : "Expirou em ") + date;
        String until = (english ? "Valid until " : "Válida até ") + date;
        if (left < DAY_MS) {
            String time = new SimpleDateFormat("HH:mm", Locale.ROOT).format(new Date(expiry));
            return until + (english ? " at " : " às ") + time;
        }
        long days = left / DAY_MS;
        if (english) return until + " · " + days + (days == 1 ? " day left" : " days left");
        return until + (days == 1 ? " · falta 1 dia" : " · faltam " + days + " dias");
    }

    /** Red once expired, gold in the last week, otherwise the given colour. */
    static int color(Context context, JSONObject item, int normal) {
        long expiry = prefs(context).getLong(key(item), UNKNOWN);
        if (expiry <= 0) return normal;
        long left = expiry - System.currentTimeMillis();
        if (left <= 0) return Color.rgb(255, 110, 118);
        return left < 7 * DAY_MS ? Color.rgb(244, 171, 63) : normal;
    }

    static JSONObject active(Context context) {
        JSONArray playlists = playlists(context);
        String activeId = playlistPrefs(context).getString("active_id", "");
        for (int i = 0; i < playlists.length(); i++) {
            JSONObject item = playlists.optJSONObject(i);
            if (item != null && activeId.equals(item.optString("id"))) return item;
        }
        return null;
    }

    private static JSONArray playlists(Context context) {
        try { return new JSONArray(playlistPrefs(context).getString("items", "[]")); }
        catch (org.json.JSONException ignored) { return new JSONArray(); }
    }

    /** Includes the login, so that an edited playlist does not show the date of the old one. */
    private static String key(JSONObject item) {
        String login = item.optString("url") + "|" + item.optString("server") + "|"
                + item.optString("username") + "|" + item.optString("password");
        return item.optString("id") + "|" + Integer.toHexString(login.hashCode());
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("tugaiptv_expiry", Context.MODE_PRIVATE);
    }

    private static SharedPreferences playlistPrefs(Context context) {
        return context.getSharedPreferences("tugaiptv_playlists", Context.MODE_PRIVATE);
    }
}
