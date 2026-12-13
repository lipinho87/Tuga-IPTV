package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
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

        Channel(String name, String category, String streamUrl, String logoUrl,
                String epgId, String streamId, Map<String, String> headers) {
            this.name = name;
            this.category = category;
            this.streamUrl = streamUrl;
            this.logoUrl = logoUrl;
            this.epgId = epgId;
            this.streamId = streamId;
            this.headers = new HashMap<>(headers);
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
    private static final int MAX_CHANNELS = 20_000;
    private static final Pattern GROUP = Pattern.compile("(?:^|\\s)group-title=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern LOGO = Pattern.compile("(?:^|\\s)tvg-logo=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPG_ID = Pattern.compile("(?:^|\\s)tvg-id=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPG_URL = Pattern.compile("(?:url-tvg|x-tvg-url|tvg-url|epg-url)=\"([^\"]*)\"", Pattern.CASE_INSENSITIVE);

    private IptvPlaylistLoader() { }

    static void loadActive(Context context, Callback callback) {
        Context appContext = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            Result result = null;
            String error = null;
            try {
                JSONObject active = findActive(appContext);
                String type = active.optString("type", "m3u");
                if ("xtream".equals(type)) result = loadXtream(active);
                else result = loadM3u(active);
                if (result.channels.isEmpty()) error = "A lista foi carregada, mas não contém canais de TV ao vivo.";
            } catch (Exception exception) {
                error = readableError(exception);
            }
            Result loaded = result;
            String failure = error;
            MAIN.post(() -> callback.onLoaded(loaded, failure));
        });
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
        String contents = download(url);
        List<Channel> channels = parseM3u(contents);
        String epgUrl = match(EPG_URL, contents.substring(0, Math.min(contents.length(), 8192)));
        if (epgUrl.contains(",")) epgUrl = epgUrl.substring(0, epgUrl.indexOf(',')).trim();
        return new Result(item.optString("name", "Lista M3U"), channels, "m3u",
                epgUrl, "", "", "");
    }

    private static List<Channel> parseM3u(String text) throws Exception {
        List<Channel> channels = new ArrayList<>();
        String name = "";
        String category = "";
        String logo = "";
        String epgId = "";
        Map<String, String> headers = new HashMap<>();
        String[] lines = text.replace("\uFEFF", "").split("\\r?\\n");
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXTINF:")) {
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
                channels.add(new Channel(name.isEmpty() ? "Canal " + (channels.size() + 1) : name,
                        category.isEmpty() ? "Outros" : category, line, logo, epgId, "", headers));
                if (channels.size() >= MAX_CHANNELS) break;
                name = "";
                category = "";
                logo = "";
                epgId = "";
                headers = new HashMap<>();
            }
        }
        if (channels.isEmpty()) throw new Exception("Não encontrei canais na lista. Confirma se o endereço devolve um ficheiro M3U válido.");
        return channels;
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
        JSONArray streamItems = new JSONArray(download(base + "&action=get_live_streams"));
        List<Channel> channels = new ArrayList<>();
        for (int i = 0; i < streamItems.length() && channels.size() < MAX_CHANNELS; i++) {
            JSONObject stream = streamItems.optJSONObject(i);
            if (stream == null) continue;
            String streamId = stream.optString("stream_id", "");
            String title = stream.optString("name", "").trim();
            if (streamId.isEmpty() || title.isEmpty()) continue;
            String categoryId = stream.optString("category_id", "");
            String group = categories.get(categoryId);
            String extension = stream.optString("container_extension", "ts");
            if (extension.isEmpty()) extension = "ts";
            String streamUrl = server + "/" + Uri.encode(username) + "/" + Uri.encode(password)
                    + "/" + Uri.encode(streamId) + "." + Uri.encode(extension);
            String epgId = stream.optString("epg_channel_id", "");
            channels.add(new Channel(title, group == null || group.isEmpty() ? "Outros" : group,
                    streamUrl, stream.optString("stream_icon", ""), epgId, streamId,
                    new HashMap<>()));
        }
        if (channels.isEmpty()) throw new Exception("O servidor Xtream não devolveu canais ao vivo para estas credenciais.");
        return new Result(item.optString("name", "Lista Xtream"), channels, "xtream", "",
                server, username, password);
    }

    private static String download(String address) throws Exception {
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

    private static String readableError(Exception error) {
        if (error instanceof java.net.UnknownHostException) return "Não foi possível encontrar o servidor da lista. Verifica o endereço e a Internet.";
        if (error instanceof java.net.SocketTimeoutException) return "O servidor da lista demorou demasiado a responder.";
        if (error instanceof java.net.ConnectException) return "Não foi possível ligar ao servidor da lista.";
        if (error instanceof JSONException) return "O servidor Xtream devolveu uma resposta inválida.";
        String message = error.getMessage();
        return message == null || message.isEmpty() ? "Não foi possível carregar a lista." : message;
    }
}
