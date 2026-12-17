package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Iterator;

/** Local, persistent history and favorites for channels and VOD items. */
final class UserMediaStore {
    static final String KIND_TV = "TV";
    static final String KIND_MOVIE = "Filmes";
    static final String KIND_SERIES = "Série";
    private static final String PREFS = "tugaiptv_user_media";
    private static final String FAVORITES = "favorites";
    private static final String HISTORY = "history";
    private static final int MAX_HISTORY = 100;

    private UserMediaStore() { }

    static JSONObject channelItem(IptvPlaylistLoader.Channel channel) {
        JSONObject item = new JSONObject();
        try {
            item.put("kind", KIND_TV);
            item.put("title", channel.name);
            item.put("category", channel.category);
            item.put("url", channel.streamUrl);
            item.put("logo", channel.logoUrl);
            item.put("epgId", channel.epgId);
            JSONObject headers = new JSONObject();
            for (String key : channel.headers.keySet()) headers.put(key, channel.headers.get(key));
            item.put("headers", headers);
            item.put("id", id(KIND_TV, channel.streamUrl, channel.name));
        } catch (JSONException ignored) { }
        return item;
    }

    static JSONObject videoItem(String kind, String title, String genre) {
        JSONObject item = new JSONObject();
        try {
            item.put("kind", kind);
            item.put("title", title);
            item.put("category", genre == null ? "" : genre);
            item.put("url", "");
            item.put("id", id(kind, "", title));
        } catch (JSONException ignored) { }
        return item;
    }

    static boolean isFavorite(Context context, JSONObject item) {
        return contains(read(context, FAVORITES), item.optString("id"));
    }

    /** Returns true when the item is now a favorite, false when it was removed. */
    static boolean toggleFavorite(Context context, JSONObject item) {
        JSONArray items = read(context, FAVORITES);
        String id = item.optString("id");
        String playlistId = activePlaylistId(context);
        for (int i = items.length() - 1; i >= 0; i--) {
            JSONObject current = items.optJSONObject(i);
            if (current != null && id.equals(current.optString("id"))
                    && playlistId.equals(current.optString("playlistId"))) {
                items.remove(i);
                write(context, FAVORITES, items);
                return false;
            }
        }
        try {
            item.put("savedAt", System.currentTimeMillis());
            item.put("playlistId", playlistId);
        }
        catch (JSONException ignored) { }
        items.put(item);
        write(context, FAVORITES, items);
        return true;
    }

    static void addHistory(Context context, JSONObject item) {
        JSONArray previous = read(context, HISTORY);
        JSONArray next = new JSONArray();
        String id = item.optString("id");
        try { item.put("seenAt", System.currentTimeMillis()); }
        catch (JSONException ignored) { }
        next.put(item);
        for (int i = 0; i < previous.length() && next.length() < MAX_HISTORY; i++) {
            JSONObject current = previous.optJSONObject(i);
            if (current != null && !id.equals(current.optString("id"))) next.put(current);
        }
        write(context, HISTORY, next);
    }

    static JSONArray favorites(Context context) {
        JSONArray saved = read(context, FAVORITES);
        JSONArray scoped = new JSONArray();
        String activePlaylistId = activePlaylistId(context);
        for (int i = 0; i < saved.length(); i++) {
            JSONObject item = saved.optJSONObject(i);
            if (item != null && activePlaylistId.equals(item.optString("playlistId"))) {
                scoped.put(item);
            }
        }
        return scoped;
    }
    static JSONArray history(Context context) { return read(context, HISTORY); }

    private static String activePlaylistId(Context context) {
        return context.getApplicationContext()
                .getSharedPreferences("tugaiptv_playlists", Context.MODE_PRIVATE)
                .getString("active_id", "");
    }

    private static boolean contains(JSONArray items, String id) {
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return true;
        }
        return false;
    }

    private static String id(String kind, String url, String title) {
        String value = url == null || url.isEmpty() ? (title == null ? "" : title.trim().toLowerCase()) : url;
        return (kind == null ? "" : kind) + "|" + value;
    }

    private static JSONArray read(Context context, String key) {
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        try { return new JSONArray(prefs.getString(key, "[]")); }
        catch (JSONException ignored) { return new JSONArray(); }
    }

    private static void write(Context context, String key, JSONArray items) {
        context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(key, items.toString()).apply();
    }
}
