package pt.novoiptv.app;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class IptvCatchUpLoader {
    interface Callback {
        void onLoaded(List<Program> programs, String timeZone, String error);
    }

    static final class Program {
        final String title;
        final String description;
        final long startSeconds;
        final long stopSeconds;

        Program(String title, String description, long startSeconds, long stopSeconds) {
            this.title = title;
            this.description = description;
            this.startSeconds = startSeconds;
            this.stopSeconds = stopSeconds;
        }
    }

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private IptvCatchUpLoader() { }

    static void loadPrograms(IptvPlaylistLoader.Result playlist,
                             IptvPlaylistLoader.Channel channel, Callback callback) {
        EXECUTOR.execute(() -> {
            List<Program> programs = new ArrayList<>();
            String timeZone = "UTC";
            String error = null;
            try {
                if (playlist == null || !"xtream".equalsIgnoreCase(playlist.type)) {
                    throw new Exception("A lista ativa não disponibiliza dados Xtream para Catch Up.");
                }
                String server = playlist.server == null ? "" : playlist.server.replaceAll("/+$", "");
                String user = Uri.encode(playlist.username == null ? "" : playlist.username);
                String password = Uri.encode(playlist.password == null ? "" : playlist.password);
                String base = server + "/player_api.php?username=" + user + "&password=" + password;

                try {
                    JSONObject account = new JSONObject(IptvPlaylistLoader.download(base));
                    JSONObject serverInfo = account.optJSONObject("server_info");
                    if (serverInfo != null) {
                        String providerTimeZone = serverInfo.optString("timezone", "UTC").trim();
                        if (!providerTimeZone.isEmpty()) timeZone = providerTimeZone;
                    }
                } catch (Exception ignored) { }

                String epgAddress = base + "&action=get_simple_data_table&stream_id="
                        + Uri.encode(channel.streamId);
                JSONObject epg = new JSONObject(IptvPlaylistLoader.download(epgAddress));
                JSONArray entries = epg.optJSONArray("epg_listings");
                long now = System.currentTimeMillis() / 1000L;
                long oldestAllowed = channel.catchupDays > 0
                        ? now - channel.catchupDays * 86400L : 0;
                if (entries != null) {
                    for (int i = 0; i < entries.length(); i++) {
                        JSONObject item = entries.optJSONObject(i);
                        if (item == null) continue;
                        long start = parseEpoch(item, "start_timestamp");
                        long stop = parseEpoch(item, "stop_timestamp");
                        if (start <= 0 || stop <= start || stop > now || start < oldestAllowed) continue;
                        String title = decodePossibleBase64(item.optString("title", "")).trim();
                        if (title.isEmpty()) continue;
                        programs.add(new Program(title,
                                decodePossibleBase64(item.optString("description", "")).trim(),
                                start, stop));
                    }
                }
                Collections.sort(programs, (left, right) ->
                        Long.compare(right.startSeconds, left.startSeconds));
                if (programs.isEmpty()) {
                    error = "Não há programas anteriores disponíveis para este canal.";
                }
            } catch (Exception exception) {
                error = exception.getMessage() == null
                        ? "Não foi possível carregar os programas anteriores." : exception.getMessage();
            }
            List<Program> loaded = programs;
            String zone = timeZone;
            String failure = error;
            MAIN.post(() -> callback.onLoaded(loaded, zone, failure));
        });
    }

    /** Address styles used by Xtream servers for recordings; which one works depends on the server. */
    static final int FORMAT_COUNT = 4;
    static final int FORMAT_PATH_TS = 0;
    static final int FORMAT_QUERY = 1;
    static final int FORMAT_PATH_HLS = 2;
    /** Same address as the first, identified like the requests that load the programme list. */
    static final int FORMAT_PATH_TS_APP_AGENT = 3;

    /** The provider expects the start in its own time zone and the length in whole minutes. */
    static String timeshiftUrl(int format, String server, String username, String password,
                               String streamId, String timeZone, long startSeconds, long stopSeconds) {
        long minutes = Math.max(1, (stopSeconds - startSeconds + 59) / 60);
        java.text.SimpleDateFormat startFormat =
                new java.text.SimpleDateFormat("yyyy-MM-dd:HH-mm", java.util.Locale.US);
        startFormat.setTimeZone(java.util.TimeZone.getTimeZone(timeZone));
        String start = startFormat.format(new java.util.Date(startSeconds * 1000L));
        if (format == FORMAT_QUERY) {
            return server + "/streaming/timeshift.php?username=" + Uri.encode(username)
                    + "&password=" + Uri.encode(password) + "&stream=" + Uri.encode(streamId)
                    + "&start=" + start + "&duration=" + minutes;
        }
        return server + "/timeshift/" + Uri.encode(username) + "/" + Uri.encode(password) + "/"
                + minutes + "/" + start + "/" + Uri.encode(streamId)
                + (format == FORMAT_PATH_HLS ? ".m3u8" : ".ts");
    }

    private static long parseEpoch(JSONObject item, String key) {
        Object raw = item.opt(key);
        if (raw instanceof Number) return ((Number) raw).longValue();
        if (raw != null) {
            try { return Long.parseLong(String.valueOf(raw)); }
            catch (NumberFormatException ignored) { }
        }
        return 0;
    }

    private static String decodePossibleBase64(String value) {
        String text = value == null ? "" : value.trim();
        if (text.length() < 4) return text;
        for (int i = 0; i < text.length(); i++) {
            char character = text.charAt(i);
            if (!(character >= 'A' && character <= 'Z')
                    && !(character >= 'a' && character <= 'z')
                    && !(character >= '0' && character <= '9')
                    && character != '+' && character != '/' && character != '='
                    && character != '\r' && character != '\n') {
                return text;
            }
        }
        try {
            String decoded = new String(Base64.decode(text, Base64.DEFAULT),
                    StandardCharsets.UTF_8).trim();
            if (decoded.isEmpty()) return text;
            for (int i = 0; i < decoded.length(); i++) {
                if (Character.isISOControl(decoded.charAt(i))) return text;
            }
            return decoded;
        } catch (IllegalArgumentException ignored) {
            return text;
        }
    }
}
