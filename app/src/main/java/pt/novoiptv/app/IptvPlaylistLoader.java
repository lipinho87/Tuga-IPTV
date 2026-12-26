package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.JsonReader;
import android.util.JsonToken;
import android.util.JsonWriter;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class IptvPlaylistLoader {
    interface Callback { void onLoaded(Result result, String error); }

    static final class Channel {
        final String name;
        final String category;
        final String streamUrl;
        final String logoUrl;
        final String epgId;
        final String streamId;
        final Map<String, String> headers;
        final boolean hasCatchup;
        final int catchupDays;
        final String containerExtension;

        Channel(String name, String category, String streamUrl, String logoUrl,
                String epgId, String streamId, Map<String, String> headers,
                boolean hasCatchup, int catchupDays, String containerExtension) {
            this.name = name;
            this.category = category;
            this.streamUrl = streamUrl;
            this.logoUrl = logoUrl;
            this.epgId = epgId;
            this.streamId = streamId;
            this.headers = headers.isEmpty() ? java.util.Collections.emptyMap() : new HashMap<>(headers);
            this.hasCatchup = hasCatchup;
            this.catchupDays = catchupDays;
            this.containerExtension = containerExtension == null || containerExtension.isEmpty()
                    ? "ts" : containerExtension;
        }
    }

    static final class Result {
        final String playlistName;
        final List<Channel> channels;
        final String type;
        final String epgUrl;
        final String server;
        final String username;
        final String password;

        Result(String playlistName, List<Channel> channels, String type, String epgUrl,
               String server, String username, String password) {
            this.playlistName = playlistName;
            this.channels = channels;
            this.type = type;
            this.epgUrl = epgUrl;
            this.server = server;
            this.username = username;
            this.password = password;
        }
    }

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static volatile String lastResultKey = "";
    private static volatile Result lastResult;
    private static volatile long lastResultSavedAt;
    private static final int MAX_CHANNELS = 250_000;
    private static final int CACHE_VERSION = 7;
    private static final long CACHE_TTL_MS = 6L * 60L * 60L * 1000L;
    private static final Pattern GROUP = Pattern.compile("(?:^|\\s)group-title=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern LOGO = Pattern.compile("(?:^|\\s)tvg-logo=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPG_ID = Pattern.compile("(?:^|\\s)tvg-id=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPG_URL = Pattern.compile("(?:url-tvg|x-tvg-url|tvg-url|epg-url)=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);

    private IptvPlaylistLoader() { }

    static Result peekActive(Context context) {
        try {
            JSONObject active = findActive(context.getApplicationContext());
            if (sourceIdentity(active).equals(lastResultKey)
                    && lastResult != null) {
                return lastResult;
            }
        } catch (Exception ignored) { }
        return null;
    }

    static void loadActive(Context context, Callback callback) {
        Context appContext = context.getApplicationContext();
        Result memory = peekActive(appContext);
        if (memory != null) {
            callback.onLoaded(memory, null);
            if (System.currentTimeMillis() - lastResultSavedAt >= CACHE_TTL_MS) {
                EXECUTOR.execute(() -> refreshStaleCache(appContext));
            }
            return;
        }
        EXECUTOR.execute(() -> {
            Result result = null;
            String error = null;
            try {
                JSONObject active = findActive(appContext);
                CachedResult cached = readCache(appContext, active);
                if (cached != null) {
                    result = cached.result;
                    Result cachedResult = cached.result;
                    MAIN.post(() -> callback.onLoaded(cachedResult, null));
                    if (System.currentTimeMillis() - cached.savedAt < CACHE_TTL_MS) return;
                    try {
                        Result refreshed = fetchPlaylist(active);
                        writeCache(appContext, active, refreshed);
                    } catch (Exception | OutOfMemoryError ignored) {
                        // Keep showing the last successful cache when the provider is offline.
                    }
                    return;
                }
                result = fetchPlaylist(active);
                writeCache(appContext, active, result);
                if (result.channels.isEmpty()) error = "A lista foi carregada, mas não contém canais de TV ao vivo.";
            } catch (Exception | OutOfMemoryError exception) {
                error = readableError(exception);
            }
            Result loaded = result;
            String failure = error;
            MAIN.post(() -> callback.onLoaded(loaded, failure));
        });
    }

    static void preloadActive(Context context, Callback callback) {
        Context appContext = context.getApplicationContext();
        Result memory = peekActive(appContext);
        if (memory != null && System.currentTimeMillis() - lastResultSavedAt < CACHE_TTL_MS) {
            if (callback != null) callback.onLoaded(memory, null);
            return;
        }
        EXECUTOR.execute(() -> {
            Result result = null;
            String error = null;
            try {
                JSONObject active = findActive(appContext);
                CachedResult cached = readCache(appContext, active);
                if (cached != null && System.currentTimeMillis() - cached.savedAt < CACHE_TTL_MS) {
                    result = cached.result;
                } else {
                    result = fetchPlaylist(active);
                    writeCache(appContext, active, result);
                }
                if (result.channels.isEmpty()) error = "A lista foi carregada, mas não contém canais de TV ao vivo.";
            } catch (Exception | OutOfMemoryError exception) {
                error = readableError(exception);
            }
            Result loaded = result;
            String failure = error;
            MAIN.post(() -> { if (callback != null) callback.onLoaded(loaded, failure); });
        });
    }

    private static Result fetchPlaylist(JSONObject active) throws Exception {
        return "xtream".equals(active.optString("type", "m3u"))
                ? loadXtream(active) : loadM3u(active);
    }

    private static void refreshStaleCache(Context context) {
        try {
            JSONObject active = findActive(context);
            Result refreshed = fetchPlaylist(active);
            writeCache(context, active, refreshed);
        } catch (Exception | OutOfMemoryError ignored) {
            // Stale data remains available if the provider is offline.
        }
    }

    private static final class CachedResult {
        final Result result;
        final long savedAt;
        CachedResult(Result result, long savedAt) { this.result = result; this.savedAt = savedAt; }
    }

    private static void remember(Context context, JSONObject source, Result result, long savedAt) {
        lastResult = result;
        lastResultKey = sourceIdentity(source);
        lastResultSavedAt = savedAt;
        saveCount(context, source, COUNT_LIVE, result.channels.size());
    }

    static final String COUNT_LIVE = "live";

    /** Remembers how many titles a playlist has, to show them on the home screen. */
    static void saveCount(Context context, JSONObject source, String kind, int count) {
        context.getSharedPreferences("tugaiptv_counts", Context.MODE_PRIVATE).edit()
                .putInt(source.optString("id") + "|" + kind, count).apply();
    }

    static int activeCount(Context context, String kind) {
        String activeId = context.getSharedPreferences("tugaiptv_playlists", Context.MODE_PRIVATE)
                .getString("active_id", "");
        return context.getSharedPreferences("tugaiptv_counts", Context.MODE_PRIVATE)
                .getInt(activeId + "|" + kind, 0);
    }

    private static CachedResult readCache(Context context, JSONObject source) {
        File file = cacheFile(context, source);
        if (!file.isFile()) return null;
        try (InputStream input = new GZIPInputStream(new BufferedInputStream(new FileInputStream(file)));
             JsonReader reader = new JsonReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            Map<String, String> root = new HashMap<>();
            List<Channel> channels = null;
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                if ("channels".equals(name)) channels = readCachedChannels(reader);
                else root.put(name, readString(reader));
                if ("cacheVersion".equals(name)
                        && !String.valueOf(CACHE_VERSION).equals(root.get(name))) break;
            }
            if (channels == null || !String.valueOf(CACHE_VERSION).equals(root.get("cacheVersion"))) {
                file.delete();
                return null;
            }
            Result result = new Result(source.optString("name", "Lista IPTV"), channels,
                    valueOr(root, "type", source.optString("type", "m3u")),
                    valueOr(root, "epgUrl", ""),
                    valueOr(root, "server", source.optString("server", "")),
                    valueOr(root, "username", source.optString("username", "")),
                    valueOr(root, "password", source.optString("password", "")));
            long savedAt = (long) parseNumber(root.get("savedAt"));
            remember(context, source, result, savedAt);
            return new CachedResult(result, savedAt);
        } catch (Exception ignored) {
            file.delete();
            return null;
        }
    }

    private static List<Channel> readCachedChannels(JsonReader reader) throws Exception {
        List<Channel> channels = new ArrayList<>();
        Map<String, String> categories = new HashMap<>();
        reader.beginArray();
        while (reader.hasNext()) {
            Map<String, String> entry = new HashMap<>();
            Map<String, String> headers = new HashMap<>();
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                if (!"headers".equals(name)) {
                    entry.put(name, readString(reader));
                    continue;
                }
                reader.beginObject();
                while (reader.hasNext()) headers.put(reader.nextName(), readString(reader));
                reader.endObject();
            }
            reader.endObject();
            channels.add(new Channel(valueOr(entry, "name", "Canal"),
                    shared(categories, valueOr(entry, "category", "Outros")),
                    valueOr(entry, "url", ""), valueOr(entry, "logo", ""),
                    valueOr(entry, "epgId", ""), valueOr(entry, "streamId", ""), headers,
                    "true".equals(entry.get("hasCatchup")), (int) parseNumber(entry.get("catchupDays")),
                    shared(categories, valueOr(entry, "containerExtension", "ts"))));
        }
        reader.endArray();
        return channels;
    }

    /** Reads any simple value as text; objects, arrays and null become an empty string. */
    static String readString(JsonReader reader) throws java.io.IOException {
        JsonToken token = reader.peek();
        if (token == JsonToken.STRING || token == JsonToken.NUMBER) return reader.nextString();
        if (token == JsonToken.BOOLEAN) return String.valueOf(reader.nextBoolean());
        reader.skipValue();
        return "";
    }

    /** Keeps one copy of texts repeated in thousands of entries, such as category names. */
    static String shared(Map<String, String> known, String value) {
        String existing = known.get(value);
        if (existing != null) return existing;
        known.put(value, value);
        return value;
    }

    private static String valueOr(Map<String, String> values, String key, String fallback) {
        String value = values.get(key);
        return value == null ? fallback : value;
    }

    private static double parseNumber(String value) {
        try { return value == null ? 0 : Double.parseDouble(value); }
        catch (NumberFormatException ignored) { return 0; }
    }

    private static void writeCache(Context context, JSONObject source, Result result) throws Exception {
        File target = cacheFile(context, source);
        File temporary = new File(target.getParentFile(), target.getName() + ".tmp");
        try (GZIPOutputStream gzip = new GZIPOutputStream(new FileOutputStream(temporary));
             JsonWriter writer = new JsonWriter(new BufferedWriter(new OutputStreamWriter(gzip,
                     StandardCharsets.UTF_8)))) {
            writer.beginObject();
            writer.name("cacheVersion").value(CACHE_VERSION);
            writer.name("savedAt").value(System.currentTimeMillis());
            writer.name("epgUrl").value(result.epgUrl);
            writer.name("type").value(result.type);
            writer.name("server").value(result.server);
            writer.name("username").value(result.username);
            writer.name("password").value(result.password);
            writer.name("channels").beginArray();
            for (Channel channel : result.channels) {
                writer.beginObject();
                writer.name("name").value(channel.name);
                writer.name("category").value(channel.category);
                writer.name("url").value(channel.streamUrl);
                writer.name("logo").value(channel.logoUrl);
                writer.name("epgId").value(channel.epgId);
                writer.name("streamId").value(channel.streamId);
                writer.name("hasCatchup").value(channel.hasCatchup);
                writer.name("catchupDays").value(channel.catchupDays);
                writer.name("containerExtension").value(channel.containerExtension);
                writer.name("headers").beginObject();
                for (Map.Entry<String, String> header : channel.headers.entrySet()) {
                    writer.name(header.getKey()).value(header.getValue());
                }
                writer.endObject();
                writer.endObject();
            }
            writer.endArray();
            writer.endObject();
        }
        if (target.exists() && !target.delete()) throw new Exception("Não foi possível atualizar o cache da lista.");
        if (!temporary.renameTo(target)) throw new Exception("Não foi possível guardar o cache da lista.");
        remember(context, source, result, System.currentTimeMillis());
    }

    private static File cacheFile(Context context, JSONObject source) {
        return new File(context.getFilesDir(), "iptv_channels_" + sourceIdentity(source) + ".json.gz");
    }

    private static String sourceIdentity(JSONObject source) {
        String identity = source.optString("id", "") + "|" + source.optString("type", "m3u")
                + "|" + source.optString("url", "") + "|" + source.optString("server", "")
                + "|" + source.optString("username", "") + "|" + source.optString("password", "");
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(identity.getBytes(StandardCharsets.UTF_8));
            StringBuilder name = new StringBuilder();
            for (byte value : digest) name.append(String.format(java.util.Locale.ROOT, "%02x", value));
            return name.toString();
        } catch (Exception exception) {
            return Integer.toHexString(identity.hashCode());
        }
    }

    private static JSONObject findActive(Context context) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("tugaiptv_playlists", Context.MODE_PRIVATE);
        String activeId = prefs.getString("active_id", "");
        JSONArray items;
        try { items = new JSONArray(prefs.getString("items", "[]")); }
        catch (JSONException error) { throw new Exception("Os dados guardados da lista estão inválidos."); }
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && activeId.equals(item.optString("id"))) return item;
        }
        throw new Exception("Não há uma lista ativa. Adiciona uma lista e escolhe ‘Usar’. ");
    }

    private static Result loadM3u(JSONObject item) throws Exception {
        String url = item.optString("url", "").trim();
        if (!(url.startsWith("http://") || url.startsWith("https://"))) {
            throw new Exception("A URL M3U guardada não é válida.");
        }
        Result xtream;
        try {
            xtream = loadXtreamFromM3uPlus(item, url);
        } catch (Exception apiError) {
            String format = Uri.parse(url).getQueryParameter("type");
            if (!"m3u".equalsIgnoreCase(format)) throw apiError;
            xtream = null;
        }
        if (xtream != null) return xtream;
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(30_000);
        connection.setReadTimeout(180_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
        connection.setRequestProperty("Accept", "*/*");
        connection.setRequestProperty("Accept-Encoding", "gzip");
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new Exception("O servidor da lista respondeu com o erro HTTP " + status + ".");
            }
            InputStream input = connection.getInputStream();
            String encoding = connection.getContentEncoding();
            if ((encoding != null && encoding.equalsIgnoreCase("gzip"))
                    || url.toLowerCase(java.util.Locale.ROOT).endsWith(".gz")) {
                input = new GZIPInputStream(input);
            }
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(input,
                    StandardCharsets.UTF_8), 32 * 1024)) {
                M3uContent content = parseM3u(reader);
                return new Result(item.optString("name", "Lista M3U"), content.channels,
                        "m3u", content.epgUrl, "", "", "");
            }
        } finally {
            connection.disconnect();
        }
    }

    private static Result loadXtreamFromM3uPlus(JSONObject playlist, String address) throws Exception {
        Uri uri = Uri.parse(address);
        String format = uri.getQueryParameter("type");
        String username = uri.getQueryParameter("username");
        String password = uri.getQueryParameter("password");
        String path = uri.getPath();
        if (format == null || !(format.equalsIgnoreCase("m3u_plus") || format.equalsIgnoreCase("m3u"))
                || username == null || username.isEmpty() || password == null || password.isEmpty()
                || path == null || !path.toLowerCase(java.util.Locale.ROOT).endsWith("/get.php")) {
            return null;
        }
        String prefix = path.substring(0, path.length() - "/get.php".length());
        String server = uri.getScheme() + "://" + uri.getAuthority() + prefix;
        JSONObject xtreamPlaylist = new JSONObject();
        xtreamPlaylist.put("id", playlist.optString("id"));
        xtreamPlaylist.put("name", playlist.optString("name", "Lista IPTV"));
        xtreamPlaylist.put("type", "xtream");
        xtreamPlaylist.put("server", server);
        xtreamPlaylist.put("username", username);
        xtreamPlaylist.put("password", password);
        return loadXtream(xtreamPlaylist);
    }

    private static final class M3uContent {
        final List<Channel> channels = new ArrayList<>();
        String epgUrl = "";
    }

    private static M3uContent parseM3u(BufferedReader reader) throws Exception {
        M3uContent content = new M3uContent();
        List<Channel> channels = new ArrayList<>();
        String name = "";
        String category = "";
        String logo = "";
        String epgId = "";
        Map<String, String> headers = new HashMap<>();
        String raw;
        while ((raw = reader.readLine()) != null) {
            String line = raw.replace("\uFEFF", "").trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXTM3U")) {
                content.epgUrl = match(EPG_URL, line);
                if (content.epgUrl.contains(",")) {
                    content.epgUrl = content.epgUrl.substring(0, content.epgUrl.indexOf(',')).trim();
                }
            } else if (line.startsWith("#EXTINF:")) {
                int comma = line.lastIndexOf(',');
                name = comma >= 0 ? line.substring(comma + 1).trim() : "";
                category = match(GROUP, line);
                logo = match(LOGO, line);
                epgId = match(EPG_ID, line);
            } else if (line.startsWith("#EXTGRP:")) {
                category = line.substring("#EXTGRP:".length()).trim();
            } else if (line.startsWith("#EXTVLCOPT:")) {
                readVlcOption(line.substring("#EXTVLCOPT:".length()), headers);
            } else if (line.startsWith("#EXTHTTP:")) {
                try {
                    JSONObject json = new JSONObject(line.substring("#EXTHTTP:".length()).trim());
                    Iterator<String> keys = json.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        headers.put(key, json.optString(key));
                    }
                } catch (JSONException ignored) { }
            } else if (!line.startsWith("#") && isStreamUrl(line)) {
                if (!isVodEntry(category, line)) {
                    channels.add(new Channel(name.isEmpty() ? "Canal " + (channels.size() + 1) : name,
                            category.isEmpty() ? "Outros" : category, line, logo, epgId, "", headers,
                            false, 0, "ts"));
                }
                if (channels.size() >= MAX_CHANNELS) break;
                name = "";
                category = "";
                logo = "";
                epgId = "";
                headers = new HashMap<>();
            }
        }
        if (channels.isEmpty()) throw new Exception("Não encontrei canais de TV ao vivo na lista. Filmes e séries são ignorados nesta secção.");
        content.channels.addAll(channels);
        return content;
    }

    private static boolean isVodEntry(String category, String url) {
        String group = category == null ? "" : category.toLowerCase(java.util.Locale.ROOT);
        String address = url == null ? "" : url.toLowerCase(java.util.Locale.ROOT);
        if (group.contains("filme") || group.contains("movie") || group.contains("vod")
                || group.contains("série") || group.contains("serie") || group.contains("series")
                || group.contains("season") || group.contains("episód")) return true;
        if (address.contains("/movie/") || address.contains("/movies/")
                || address.contains("/series/") || address.contains("/vod/")) return true;
        String path = address.split("\\?", 2)[0];
        return path.endsWith(".mp4") || path.endsWith(".mkv") || path.endsWith(".avi")
                || path.endsWith(".mov") || path.endsWith(".m4v") || path.endsWith(".wmv")
                || path.endsWith(".flv");
    }

    private static void readVlcOption(String option, Map<String, String> headers) {
        int colon = option.indexOf(':');
        if (colon < 1) return;
        String key = option.substring(0, colon).trim().toLowerCase(java.util.Locale.ROOT);
        String value = option.substring(colon + 1).trim();
        if (key.equals("http-user-agent")) headers.put("User-Agent", value);
        else if (key.equals("http-referrer")) headers.put("Referer", value);
        else if (key.equals("http-origin")) headers.put("Origin", value);
        else if (key.startsWith("http-header-") && key.length() > "http-header-".length()) {
            headers.put(key.substring("http-header-".length()), value);
        }
    }

    private static Result loadXtream(JSONObject item) throws Exception {
        String server = item.optString("server", "").trim().replaceAll("/+$", "");
        String username = item.optString("username", "");
        String password = item.optString("password", "");
        if (server.isEmpty() || username.isEmpty() || password.isEmpty()) {
            throw new Exception("Faltam dados Xtream Codes nesta lista.");
        }
        String base = server + "/player_api.php?username=" + Uri.encode(username)
                + "&password=" + Uri.encode(password);
        Map<String, String> categories = new HashMap<>();
        JSONArray categoryItems = new JSONArray(download(base + "&action=get_live_categories"));
        for (int i = 0; i < categoryItems.length(); i++) {
            JSONObject category = categoryItems.optJSONObject(i);
            if (category != null) categories.put(category.optString("category_id"),
                    category.optString("category_name", "Outros"));
        }
        String prefix = server + "/live/" + Uri.encode(username) + "/" + Uri.encode(password) + "/";
        List<Channel> channels = new ArrayList<>();
        HttpURLConnection connection = open(base + "&action=get_live_streams");
        try (JsonReader reader = new JsonReader(new InputStreamReader(connection.getInputStream(),
                StandardCharsets.UTF_8))) {
            reader.setLenient(true);
            if (reader.peek() != JsonToken.BEGIN_ARRAY) throw new JSONException("get_live_streams");
            reader.beginArray();
            while (reader.hasNext() && channels.size() < MAX_CHANNELS) {
                Channel channel = readChannel(reader, categories, prefix);
                if (channel != null) channels.add(channel);
            }
        } finally {
            connection.disconnect();
        }
        if (channels.isEmpty()) throw new Exception("O servidor Xtream não devolveu canais ao vivo para estas credenciais.");
        return new Result(item.optString("name", "Lista Xtream"), channels, "xtream", "",
                server, username, password);
    }

    private static Channel readChannel(JsonReader reader, Map<String, String> categories,
                                       String prefix) throws Exception {
        if (reader.peek() != JsonToken.BEGIN_OBJECT) {
            reader.skipValue();
            return null;
        }
        String title = "";
        String streamId = "";
        String group = null;
        String extension = "";
        String logo = "";
        String epgId = "";
        String archive = "";
        int archiveDays = 0;
        reader.beginObject();
        while (reader.hasNext()) {
            switch (reader.nextName()) {
                case "name": title = readString(reader).trim(); break;
                case "stream_id": streamId = readString(reader); break;
                case "category_id": group = categories.get(readString(reader)); break;
                case "container_extension": extension = readString(reader); break;
                case "stream_icon": logo = readString(reader); break;
                case "epg_channel_id": epgId = readString(reader); break;
                case "tv_archive": archive = readString(reader); break;
                case "tv_archive_duration": archiveDays = (int) parseNumber(readString(reader)); break;
                default: reader.skipValue();
            }
        }
        reader.endObject();
        if (streamId.isEmpty() || title.isEmpty()) return null;
        if (extension.isEmpty()) extension = "ts";
        boolean hasArchive = "true".equalsIgnoreCase(archive) || parseNumber(archive) == 1;
        return new Channel(title, group == null || group.isEmpty() ? "Outros" : group,
                prefix + Uri.encode(streamId) + "." + Uri.encode(extension), logo, epgId, streamId,
                java.util.Collections.emptyMap(), hasArchive && archiveDays > 0, archiveDays, extension);
    }

    private static HttpURLConnection open(String address) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(35_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
        connection.setRequestProperty("Accept", "*/*");
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) {
            connection.disconnect();
            throw new Exception("O servidor da lista respondeu com o erro HTTP " + status + ".");
        }
        return connection;
    }

    static String download(String address) throws Exception {
        HttpURLConnection connection = open(address);
        StringBuilder text = new StringBuilder();
        try (InputStream stream = connection.getInputStream();
             BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                text.append(line).append('\n');
                if (text.length() > 25_000_000) throw new Exception("A lista é demasiado grande para carregar no telemóvel.");
            }
        } finally {
            connection.disconnect();
        }
        return text.toString();
    }

    private static boolean isStreamUrl(String line) {
        String lower = line.toLowerCase(java.util.Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://")
                || lower.startsWith("rtmp://") || lower.startsWith("rtmps://");
    }

    private static String match(Pattern pattern, String text) {
        Matcher matcher = pattern.matcher(text);
        return matcher.find() ? matcher.group(1).trim() : "";
    }

    static final String OUT_OF_MEMORY = "Esta lista é demasiado grande para a memória deste aparelho.";

    private static String readableError(Throwable error) {
        if (error instanceof OutOfMemoryError) return OUT_OF_MEMORY;
        if (error instanceof java.net.UnknownHostException) return "Não foi possível encontrar o servidor da lista. Verifica o endereço e a Internet.";
        if (error instanceof java.net.SocketTimeoutException) return "O servidor da lista demorou demasiado a responder.";
        if (error instanceof java.net.ConnectException) return "Não foi possível ligar ao servidor da lista.";
        if (error instanceof JSONException || error instanceof java.io.EOFException
                || error instanceof android.util.MalformedJsonException) return "O servidor Xtream devolveu uma resposta inválida.";
        String message = error.getMessage();
        return message == null || message.isEmpty() ? "Não foi possível carregar a lista." : message;
    }
}
