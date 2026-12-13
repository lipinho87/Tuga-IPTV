package pt.novoiptv.app;

import android.net.Uri;
import android.util.Base64;
import android.util.Xml;

import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class IptvEpgLoader {
    interface Callback { void onLoaded(List<Programme> programmes, String error); }

    static final class Programme {
        final String title;
        final String description;
        final long startMillis;
        final long endMillis;

        Programme(String title, String description, long startMillis, long endMillis) {
            this.title = title;
            this.description = description;
            this.startMillis = startMillis;
            this.endMillis = endMillis;
        }
    }

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final int MAX_PROGRAMMES = 100;

    private IptvEpgLoader() { }

    static void load(IptvPlaylistLoader.Result playlist, IptvPlaylistLoader.Channel channel,
                     Callback callback) {
        EXECUTOR.execute(() -> {
            List<Programme> result = new ArrayList<>();
            String error = null;
            try {
                if (playlist == null || channel == null) {
                    throw new Exception("Não há canal ativo para procurar a programação.");
                }
                if ("xtream".equals(playlist.type)) {
                    result = loadXtream(playlist, channel);
                } else if (playlist.epgUrl != null && !playlist.epgUrl.trim().isEmpty()) {
                    result = loadXmlTv(playlist.epgUrl, channel.epgId);
                } else {
                    throw new Exception("Esta lista M3U não informa um endereço EPG (url-tvg).");
                }
                if (result.isEmpty()) error = "O EPG não contém programas futuros para este canal.";
            } catch (Exception exception) {
                error = readableError(exception);
            }
            List<Programme> programmes = result;
            String message = error;
            android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
            handler.post(() -> callback.onLoaded(programmes, message));
        });
    }

    private static List<Programme> loadXtream(IptvPlaylistLoader.Result playlist,
                                               IptvPlaylistLoader.Channel channel) throws Exception {
        if (channel.streamId == null || channel.streamId.isEmpty()) {
            throw new Exception("Este canal não tem um identificador de transmissão Xtream.");
        }
        String base = playlist.server.replaceAll("/+$", "") + "/player_api.php?username="
                + Uri.encode(playlist.username) + "&password=" + Uri.encode(playlist.password)
                + "&action=get_short_epg&stream_id=" + Uri.encode(channel.streamId) + "&limit=20";
        String response = downloadText(base).trim();
        JSONArray entries;
        if (response.startsWith("[")) {
            entries = new JSONArray(response);
        } else {
            JSONObject root = new JSONObject(response);
            entries = root.optJSONArray("epg_listings");
            if (entries == null) entries = root.optJSONArray("data");
            if (entries == null) throw new Exception("A resposta Xtream não contém epg_listings.");
        }
        List<Programme> programmes = new ArrayList<>();
        long now = System.currentTimeMillis();
        for (int i = 0; i < entries.length() && programmes.size() < MAX_PROGRAMMES; i++) {
            JSONObject item = entries.optJSONObject(i);
            if (item == null) continue;
            long start = timestamp(item, "start_timestamp", "start");
            long end = timestamp(item, "stop_timestamp", "end");
            if (end > 0 && end <= now) continue;
            String title = decodeBase64(item.optString("title", ""));
            String description = decodeBase64(item.optString("description", ""));
            if (title.trim().isEmpty()) continue;
            programmes.add(new Programme(title.trim(), description.trim(), start, end));
        }
        sort(programmes);
        return programmes;
    }

    private static List<Programme> loadXmlTv(String address, String targetChannel) throws Exception {
        if (targetChannel == null || targetChannel.trim().isEmpty()) {
            throw new Exception("Este canal não tem tvg-id para o associar ao EPG.");
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(35_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) {
            connection.disconnect();
            throw new Exception("O servidor EPG respondeu com o erro HTTP " + status + ".");
        }
        String encoding = connection.getContentEncoding();
        InputStream input = connection.getInputStream();
        if ((encoding != null && encoding.equalsIgnoreCase("gzip"))
                || address.toLowerCase(Locale.ROOT).endsWith(".gz")) {
            input = new java.util.zip.GZIPInputStream(input);
        } else if (address.toLowerCase(Locale.ROOT).endsWith(".xz")) {
            input.close();
            connection.disconnect();
            throw new Exception("Este endereço EPG está comprimido em XZ; a app precisa de um URL XMLTV sem XZ.");
        }

        List<Programme> programmes = new ArrayList<>();
        long now = System.currentTimeMillis();
        try (InputStream stream = input) {
            XmlPullParser parser = Xml.newPullParser();
            parser.setInput(new InputStreamReader(stream, StandardCharsets.UTF_8));
            int event = parser.getEventType();
            while (event != XmlPullParser.END_DOCUMENT && programmes.size() < MAX_PROGRAMMES) {
                if (event == XmlPullParser.START_TAG && "programme".equals(parser.getName())) {
                    String channelId = parser.getAttributeValue(null, "channel");
                    long start = parseXmlTvDate(parser.getAttributeValue(null, "start"));
                    long end = parseXmlTvDate(parser.getAttributeValue(null, "stop"));
                    if (targetChannel.equals(channelId) && (end == 0 || end > now)) {
                        String title = "";
                        String description = "";
                        int depth = parser.getDepth();
                        int next = parser.next();
                        while (!(next == XmlPullParser.END_TAG && "programme".equals(parser.getName())
                                && parser.getDepth() == depth)) {
                            if (next == XmlPullParser.START_TAG && "title".equals(parser.getName())) {
                                title = parser.nextText();
                            } else if (next == XmlPullParser.START_TAG && "desc".equals(parser.getName())) {
                                description = parser.nextText();
                            }
                            next = parser.next();
                        }
                        if (!title.trim().isEmpty()) {
                            programmes.add(new Programme(title.trim(), description.trim(), start, end));
                        }
                        event = parser.next();
                        continue;
                    }
                }
                event = parser.next();
            }
        } finally {
            connection.disconnect();
        }
        sort(programmes);
        return programmes;
    }

    private static String downloadText(String address) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(25_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
        int status = connection.getResponseCode();
        if (status < 200 || status >= 300) {
            connection.disconnect();
            throw new Exception("O servidor Xtream respondeu com o erro HTTP " + status + ".");
        }
        StringBuilder text = new StringBuilder();
        try (InputStream stream = connection.getInputStream();
             BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                text.append(line);
                if (text.length() > 5_000_000) throw new Exception("A resposta EPG é demasiado grande.");
            }
        } finally {
            connection.disconnect();
        }
        return text.toString();
    }

    private static long timestamp(JSONObject item, String epochKey, String dateKey) {
        String epoch = item.optString(epochKey, "");
        try {
            long value = Long.parseLong(epoch);
            return value < 10_000_000_000L ? value * 1000 : value;
        } catch (NumberFormatException ignored) { }
        return parseXtreamDate(item.optString(dateKey, ""));
    }

    private static long parseXtreamDate(String value) {
        if (value == null || value.isEmpty()) return 0;
        for (String pattern : new String[]{"yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd'T'HH:mm:ss"}) {
            try { return new SimpleDateFormat(pattern, Locale.US).parse(value).getTime(); }
            catch (ParseException ignored) { }
        }
        return 0;
    }

    private static long parseXmlTvDate(String value) {
        if (value == null || value.length() < 14) return 0;
        String normalized = value.trim().replaceAll("\\s+", " ");
        String[] patterns = normalized.contains(" ")
                ? new String[]{"yyyyMMddHHmmss Z", "yyyyMMddHHmmss z", "yyyyMMddHHmmss"}
                : new String[]{"yyyyMMddHHmmssZ", "yyyyMMddHHmmss"};
        for (String pattern : patterns) {
            try { return new SimpleDateFormat(pattern, Locale.US).parse(normalized).getTime(); }
            catch (ParseException ignored) { }
        }
        return 0;
    }

    private static String decodeBase64(String value) {
        if (value == null || value.isEmpty()) return "";
        try {
            byte[] decoded = Base64.decode(value, Base64.DEFAULT);
            String text = new String(decoded, StandardCharsets.UTF_8);
            if (text.chars().anyMatch(ch -> ch == 0)) return value;
            return text;
        } catch (IllegalArgumentException ignored) {
            return value;
        }
    }

    private static void sort(List<Programme> programmes) {
        Collections.sort(programmes, Comparator.comparingLong(p -> p.startMillis));
    }

    private static String readableError(Exception error) {
        if (error instanceof java.net.UnknownHostException) return "Não foi possível encontrar o servidor EPG.";
        if (error instanceof java.net.SocketTimeoutException) return "O servidor EPG demorou demasiado a responder.";
        if (error instanceof java.net.ConnectException) return "Não foi possível ligar ao servidor EPG.";
        if (error instanceof org.json.JSONException) return "O servidor EPG devolveu dados inválidos.";
        String message = error.getMessage();
        return message == null || message.isEmpty() ? "Não foi possível carregar a programação." : message;
    }
}
