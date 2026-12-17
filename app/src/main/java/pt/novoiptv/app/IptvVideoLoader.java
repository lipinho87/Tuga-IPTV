package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;
import android.util.JsonReader;
import android.util.JsonToken;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class IptvVideoLoader {
    interface Callback<T> { void onLoaded(T result, String error); }
    interface CatalogProgressCallback { void onProgress(String kind, int completed, int total); }
    interface CatalogPreloadCallback {
        void onLoaded(List<Media> movies, String moviesError,
                      List<Media> series, String seriesError);
    }

    static final class Category {
        final String id;
        final String name;
        Category(String id, String name) { this.id = id; this.name = name; }
    }

    static final class Media {
        final String id;
        final String title;
        final String kind;
        final String categoryId;
        final String category;
        final String poster;
        final String plot;
        final String streamUrl;
        final String extension;
        final float rating;

        Media(String id, String title, String kind, String categoryId, String category,
              String poster, String plot, String streamUrl, String extension, float rating) {
            this.id = id;
            this.title = title;
            this.kind = kind;
            this.categoryId = categoryId;
            this.category = category;
            this.poster = poster;
            this.plot = plot;
            this.streamUrl = streamUrl;
            this.extension = extension;
            this.rating = rating;
        }
    }

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final ExecutorService CACHE_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final long CACHE_TTL_MS = 6L * 60L * 60L * 1000L;
    private static final Map<String, List<Category>> CATEGORY_CACHE = new ConcurrentHashMap<>();
    private static final Map<String, List<Media>> MEDIA_CACHE = new ConcurrentHashMap<>();
    private static final Map<String, JSONObject> INFO_CACHE = new ConcurrentHashMap<>();

    private static final class CacheRecord {
        final JSONArray data;
        final long savedAt;
        CacheRecord(JSONArray data, long savedAt) {
            this.data = data;
            this.savedAt = savedAt;
        }
        boolean isFresh() { return System.currentTimeMillis() - savedAt < CACHE_TTL_MS; }
    }

    private static final class ItemsLoadResult {
        final List<Media> items;
        final String error;
        ItemsLoadResult(List<Media> items, String error) {
            this.items = items;
            this.error = error;
        }
    }

    private IptvVideoLoader() { }

    static void preloadAll(Context context, CatalogPreloadCallback callback) {
        preloadAll(context, null, callback);
    }

    static void preloadAll(Context context, CatalogProgressCallback progress,
                           CatalogPreloadCallback callback) {
        Context app = context.getApplicationContext();
        preloadCatalog(app, "Filmes", progress, (movies, moviesError) -> {
            preloadCatalog(app, "Série", progress, (series, seriesError) ->
                    callback.onLoaded(movies, moviesError, series, seriesError));
        });
    }

    private static void preloadCatalog(Context context, String kind,
                                       CatalogProgressCallback progress,
                                       Callback<List<Media>> callback) {
        loadCategories(context, kind, (categories, categoryError) -> {
            if (categoryError != null) {
                callback.onLoaded(null, categoryError);
                return;
            }
            int total = categories == null ? 0 : categories.size();
            reportCatalogProgress(progress, kind, 0, total);
            loadItemsInternal(context, kind, "__all__", (items, error) -> {
                reportCatalogProgress(progress, kind, total, total);
                callback.onLoaded(items, error);
            }, progress);
        });
    }

    private static void reportCatalogProgress(CatalogProgressCallback progress, String kind,
                                              int completed, int total) {
        if (progress != null) MAIN.post(() -> progress.onProgress(kind, completed, total));
    }

    static void loadCategories(Context context, String kind, Callback<List<Category>> callback) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            List<Category> result = null;
            String error = null;
            try {
                JSONObject source = activeXtreamSource(app);
                String key = sourceKey(source, kind);
                result = CATEGORY_CACHE.get(key);
                CacheRecord diskCache = null;
                if (result == null) {
                    diskCache = readCache(app, "categories|" + key);
                    if (diskCache != null) {
                        result = parseCategories(diskCache.data);
                        CATEGORY_CACHE.put(key, result);
                    }
                }
                if (diskCache != null) {
                    List<Category> loaded = result;
                    MAIN.post(() -> callback.onLoaded(loaded, null));
                    if (diskCache.isFresh()) return;
                }
                if (result == null || diskCache != null) {
                    String action = "Série".equals(kind) ? "get_series_categories" : "get_vod_categories";
                    JSONArray array = requestArray(source, action, null);
                    result = parseCategories(array);
                    CATEGORY_CACHE.put(key, result);
                    JSONArray cacheData = array;
                    CACHE_EXECUTOR.execute(() -> writeCache(app, "categories|" + key, cacheData));
                }
            } catch (Exception exception) {
                if (result == null) error = readableError(exception);
            }
            List<Category> loaded = result;
            String failure = error;
            MAIN.post(() -> callback.onLoaded(loaded, failure));
        });
    }

    static void loadItems(Context context, String kind, String categoryId,
                          Callback<List<Media>> callback) {
        loadItemsInternal(context, kind, categoryId, callback, null);
    }

    private static void loadItemsInternal(Context context, String kind, String categoryId,
                                          Callback<List<Media>> callback,
                                          CatalogProgressCallback progress) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            List<Media> result = null;
            String error = null;
            try {
                JSONObject source = activeXtreamSource(app);
                String key = sourceKey(source, kind) + "|" + categoryId;
                result = MEDIA_CACHE.get(key);
                CacheRecord diskCache = null;
                if (result == null) {
                    diskCache = readCache(app, "items|" + key);
                    if (diskCache != null) {
                        result = parseMedia(diskCache.data);
                        MEDIA_CACHE.put(key, result);
                    }
                }
                if (diskCache != null) {
                    List<Media> loaded = result;
                    MAIN.post(() -> callback.onLoaded(loaded, null));
                    if (diskCache.isFresh()) return;
                }
                if (result == null || diskCache != null) {
                    if ("__all__".equals(categoryId)) {
                        ItemsLoadResult allItems = loadAllItemsByCategory(app, source, kind, progress);
                        result = allItems.items;
                        if (error == null) error = allItems.error;
                    } else {
                        boolean series = "Série".equals(kind);
                        String action = series ? "get_series" : "get_vod_streams";
                        JSONArray array = requestArray(source, action, categoryId);
                        result = parseRemoteItems(array, source, kind);
                    }
                    MEDIA_CACHE.put(key, result);
                    if (!"__all__".equals(categoryId)) {
                        JSONArray cacheData = serializeMedia(result);
                        CACHE_EXECUTOR.execute(() -> writeCache(app, "items|" + key, cacheData));
                    }
                }
            } catch (Exception exception) {
                if (error == null) error = readableError(exception);
            }
            List<Media> loaded = result;
            String failure = error;
            MAIN.post(() -> callback.onLoaded(loaded, failure));
        });
    }

    private static ItemsLoadResult loadAllItemsByCategory(Context context, JSONObject source,
                                                          String kind,
                                                          CatalogProgressCallback progress) throws Exception {
        List<Category> categories = CATEGORY_CACHE.getOrDefault(sourceKey(source, kind),
                Collections.emptyList());
        if (categories.isEmpty()) {
            String categoryAction = "Série".equals(kind)
                    ? "get_series_categories" : "get_vod_categories";
            categories = parseCategories(requestArray(source, categoryAction, null));
            CATEGORY_CACHE.put(sourceKey(source, kind), categories);
        }

        ItemsLoadResult completeCache = readCompleteItemsCache(context, source, kind, progress);
        if (completeCache != null) return completeCache;

        reportCatalogProgress(progress, kind, 0, categories.size());
        try {
            List<Media> allItems = fetchAllItemsStreaming(source, kind);
            if (!allItems.isEmpty()) {
                cacheAllItemsByCategory(context, source, kind, categories, allItems);
                reportCatalogProgress(progress, kind, categories.size(), categories.size());
                return new ItemsLoadResult(allItems, null);
            }
        } catch (Exception ignored) {
            // Some providers reject the full-catalog endpoint; use their category endpoints below.
        }

        return loadCategoriesIndividually(context, source, kind, categories, progress);
    }

    private static ItemsLoadResult readCompleteItemsCache(Context context, JSONObject source,
                                                          String kind,
                                                          CatalogProgressCallback progress) {
        String baseKey = sourceKey(source, kind);
        CacheRecord marker = readCache(context, "complete-items|" + baseKey);
        if (marker == null || !marker.isFresh()) return null;

        List<Media> allItems = new ArrayList<>();
        int total = marker.data.length();
        for (int i = 0; i < total; i++) {
            String bucketId = marker.data.optString(i, "");
            String bucketKey = baseKey + "|" + bucketId;
            CacheRecord bucket = readCache(context, "items|" + bucketKey);
            if (bucket == null || !bucket.isFresh()) return null;
            List<Media> items = parseMedia(bucket.data);
            MEDIA_CACHE.put(bucketKey, items);
            allItems.addAll(items);
            reportCatalogProgress(progress, kind, i + 1, total);
        }
        return new ItemsLoadResult(allItems, null);
    }

    private static void cacheAllItemsByCategory(Context context, JSONObject source, String kind,
                                                List<Category> categories, List<Media> allItems) {
        String baseKey = sourceKey(source, kind);
        Map<String, List<Media>> buckets = new java.util.LinkedHashMap<>();
        for (Category category : categories) buckets.put(category.id, new ArrayList<>());
        for (Media item : allItems) {
            buckets.computeIfAbsent(item.categoryId, ignored -> new ArrayList<>()).add(item);
        }

        JSONArray bucketIds = new JSONArray();
        for (Map.Entry<String, List<Media>> entry : buckets.entrySet()) {
            String bucketKey = baseKey + "|" + entry.getKey();
            List<Media> items = entry.getValue();
            MEDIA_CACHE.put(bucketKey, items);
            JSONArray data = serializeMedia(items);
            CACHE_EXECUTOR.execute(() -> writeCache(context, "items|" + bucketKey, data));
            bucketIds.put(entry.getKey());
        }
        CACHE_EXECUTOR.execute(() -> writeCache(context, "complete-items|" + baseKey, bucketIds));
    }

    private static List<Media> fetchAllItemsStreaming(JSONObject source, String kind) throws Exception {
        String action = "Série".equals(kind) ? "get_series" : "get_vod_streams";
        HttpURLConnection connection = (HttpURLConnection) new URL(apiUrl(source, action, null)).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(90_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
        connection.setRequestProperty("Accept", "application/json");

        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new Exception("O servidor da lista respondeu com o erro HTTP " + status + ".");
            }
            Map<String, String> categoryNames = new HashMap<>();
            for (Category category : CATEGORY_CACHE.getOrDefault(sourceKey(source, kind),
                    Collections.emptyList())) categoryNames.put(category.id, category.name);
            List<Media> result = new ArrayList<>();
            boolean foundArray = false;
            try (JsonReader reader = new JsonReader(new InputStreamReader(
                    new BufferedInputStream(connection.getInputStream()), StandardCharsets.UTF_8))) {
                reader.setLenient(true);
                if (reader.peek() == JsonToken.BEGIN_ARRAY) {
                    foundArray = true;
                    readMediaArray(reader, result, source, kind, categoryNames);
                } else if (reader.peek() == JsonToken.BEGIN_OBJECT) {
                    reader.beginObject();
                    while (reader.hasNext()) {
                        String name = reader.nextName();
                        if ("data".equals(name) && reader.peek() == JsonToken.BEGIN_ARRAY) {
                            foundArray = true;
                            readMediaArray(reader, result, source, kind, categoryNames);
                        } else {
                            reader.skipValue();
                        }
                    }
                    reader.endObject();
                }
            }
            if (!foundArray) throw new Exception("O servidor não devolveu a lista completa de "
                    + kind.toLowerCase(Locale.ROOT) + ".");
            return result;
        } finally {
            connection.disconnect();
        }
    }

    private static void readMediaArray(JsonReader reader, List<Media> result, JSONObject source,
                                       String kind, Map<String, String> categoryNames) throws Exception {
        reader.beginArray();
        while (reader.hasNext()) {
            if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                reader.skipValue();
                continue;
            }
            boolean series = "Série".equals(kind);
            String id = "";
            String title = "";
            String categoryId = "";
            String extension = "mp4";
            String poster = "";
            String plot = "";
            String ratingValue = "";
            reader.beginObject();
            while (reader.hasNext()) {
                String name = reader.nextName();
                switch (name) {
                    case "series_id":
                    case "stream_id": id = readJsonString(reader); break;
                    case "name": title = readJsonString(reader).trim(); break;
                    case "category_id": categoryId = readJsonString(reader); break;
                    case "container_extension": extension = readJsonString(reader); break;
                    case "cover":
                    case "stream_icon": poster = readJsonString(reader); break;
                    case "plot": plot = readJsonString(reader); break;
                    case "rating": ratingValue = readJsonString(reader); break;
                    default: reader.skipValue();
                }
            }
            reader.endObject();
            if (id.isEmpty() || title.isEmpty()) continue;
            if (extension.isEmpty()) extension = "mp4";
            String url = series ? "" : source.optString("server").replaceAll("/+$", "")
                    + "/movie/" + Uri.encode(source.optString("username")) + "/"
                    + Uri.encode(source.optString("password")) + "/"
                    + Uri.encode(id) + "." + Uri.encode(extension);
            float rating = 0f;
            try { rating = Float.parseFloat(ratingValue); }
            catch (NumberFormatException ignored) { }
            result.add(new Media(id, title, kind, categoryId,
                    categoryNames.getOrDefault(categoryId, "Outros"), poster, plot, url, extension, rating));
        }
        reader.endArray();
    }

    private static String readJsonString(JsonReader reader) throws Exception {
        JsonToken token = reader.peek();
        if (token == JsonToken.NULL) {
            reader.nextNull();
            return "";
        }
        if (token == JsonToken.STRING || token == JsonToken.NUMBER) return reader.nextString();
        if (token == JsonToken.BOOLEAN) return String.valueOf(reader.nextBoolean());
        reader.skipValue();
        return "";
    }

    private static ItemsLoadResult loadCategoriesIndividually(Context context, JSONObject source,
                                                               String kind, List<Category> categories,
                                                               CatalogProgressCallback progress) {

        List<Media> allItems = new ArrayList<>();
        String firstError = null;
        int completed = 0;
        int total = categories.size();
        for (Category category : categories) {
            String categoryKey = sourceKey(source, kind) + "|" + category.id;
            List<Media> cached = MEDIA_CACHE.get(categoryKey);
            CacheRecord diskCache = null;
            if (cached == null) {
                diskCache = readCache(context, "items|" + categoryKey);
                if (diskCache != null) {
                    cached = parseMedia(diskCache.data);
                    MEDIA_CACHE.put(categoryKey, cached);
                }
            }
            if (diskCache != null && diskCache.isFresh()) {
                allItems.addAll(cached);
                reportCatalogProgress(progress, kind, ++completed, total);
                continue;
            }

            try {
                String action = "Série".equals(kind) ? "get_series" : "get_vod_streams";
                JSONArray array = requestArray(source, action, category.id);
                List<Media> categoryItems = parseRemoteItems(array, source, kind);
                MEDIA_CACHE.put(categoryKey, categoryItems);
                allItems.addAll(categoryItems);
                JSONArray cacheData = serializeMedia(categoryItems);
                CACHE_EXECUTOR.execute(() -> writeCache(context, "items|" + categoryKey, cacheData));
            } catch (Exception exception) {
                if (cached != null) allItems.addAll(cached);
                if (firstError == null) firstError = readableError(exception);
            }
            reportCatalogProgress(progress, kind, ++completed, total);
        }
        return new ItemsLoadResult(allItems, firstError);
    }

    private static List<Media> parseRemoteItems(JSONArray array, JSONObject source, String kind) {
        boolean series = "Série".equals(kind);
        Map<String, String> categories = new ConcurrentHashMap<>();
        for (Category category : CATEGORY_CACHE.getOrDefault(sourceKey(source, kind),
                Collections.emptyList())) categories.put(category.id, category.name);
        String server = source.optString("server").replaceAll("/+$", "");
        String user = Uri.encode(source.optString("username"));
        String pass = Uri.encode(source.optString("password"));
        List<Media> result = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            JSONObject item = array.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString(series ? "series_id" : "stream_id", "");
            String title = item.optString("name", "").trim();
            if (id.isEmpty() || title.isEmpty()) continue;
            String groupId = item.optString("category_id", "");
            String extension = item.optString("container_extension", "mp4");
            if (extension.isEmpty()) extension = "mp4";
            String url = series ? "" : server + "/movie/" + user + "/" + pass + "/"
                    + Uri.encode(id) + "." + Uri.encode(extension);
            float rating = (float) item.optDouble("rating", 0d);
            result.add(new Media(id, title, kind, groupId,
                    categories.getOrDefault(groupId, "Outros"),
                    item.optString(series ? "cover" : "stream_icon", ""),
                    item.optString("plot", ""), url, extension, rating));
        }
        return result;
    }

    private static List<Category> parseCategories(JSONArray array) {
        List<Category> result = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            JSONObject item = array.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("category_id", "");
            String name = item.optString("category_name", "").trim();
            if (!id.isEmpty() && !name.isEmpty()) result.add(new Category(id, name));
        }
        return result;
    }

    private static List<Media> parseMedia(JSONArray array) {
        List<Media> result = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) {
            JSONObject item = array.optJSONObject(i);
            if (item == null) continue;
            result.add(new Media(item.optString("id"), item.optString("title"),
                    item.optString("kind"), item.optString("categoryId"),
                    item.optString("category"), item.optString("poster"),
                    item.optString("plot"), item.optString("streamUrl"),
                    item.optString("extension"), (float) item.optDouble("rating", 0d)));
        }
        return result;
    }

    private static JSONArray serializeMedia(List<Media> media) {
        JSONArray array = new JSONArray();
        for (Media item : media) {
            JSONObject json = new JSONObject();
            try {
                json.put("id", item.id);
                json.put("title", item.title);
                json.put("kind", item.kind);
                json.put("categoryId", item.categoryId);
                json.put("category", item.category);
                json.put("poster", item.poster);
                json.put("plot", item.plot);
                json.put("streamUrl", item.streamUrl);
                json.put("extension", item.extension);
                json.put("rating", item.rating);
                array.put(json);
            } catch (Exception ignored) { }
        }
        return array;
    }

    private static CacheRecord readCache(Context context, String key) {
        File file = cacheFile(context, key);
        if (!file.isFile()) return null;
        try (FileInputStream input = new FileInputStream(file);
             java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[16 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            JSONObject envelope = new JSONObject(output.toString("UTF-8"));
            JSONArray data = envelope.optJSONArray("data");
            if (data == null) return null;
            return new CacheRecord(data, envelope.optLong("savedAt", 0L));
        } catch (Exception ignored) {
            return null;
        }
    }

    private static void writeCache(Context context, String key, JSONArray data) {
        File file = cacheFile(context, key);
        File temporary = new File(file.getParentFile(), file.getName() + ".tmp");
        try {
            JSONObject envelope = new JSONObject();
            envelope.put("savedAt", System.currentTimeMillis());
            envelope.put("data", data);
            try (FileOutputStream output = new FileOutputStream(temporary)) {
                output.write(envelope.toString().getBytes(StandardCharsets.UTF_8));
                output.getFD().sync();
            }
            if (file.exists() && !file.delete()) return;
            if (!temporary.renameTo(file)) temporary.delete();
        } catch (Exception ignored) {
            temporary.delete();
        }
    }

    private static File cacheFile(Context context, String key) {
        File directory = new File(context.getFilesDir(), "iptv_catalog_cache");
        if (!directory.exists()) directory.mkdirs();
        return new File(directory, sha256(key) + ".json");
    }

    private static String sha256(String value) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder(bytes.length * 2);
            for (byte item : bytes) result.append(String.format(Locale.ROOT, "%02x", item & 0xff));
            return result.toString();
        } catch (Exception ignored) {
            return Integer.toHexString(value.hashCode());
        }
    }

    static void loadSeriesInfo(Context context, String seriesId, Callback<JSONObject> callback) {
        loadTitleInfo(context, "get_series_info", "series_id", seriesId, callback);
    }

    static void loadMovieInfo(Context context, String movieId, Callback<JSONObject> callback) {
        loadTitleInfo(context, "get_vod_info", "vod_id", movieId, callback);
    }

    private static void loadTitleInfo(Context context, String action, String idParameter,
                                      String mediaId, Callback<JSONObject> callback) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            JSONObject result = null;
            String error = null;
            try {
                JSONObject source = activeXtreamSource(app);
                String key = sourceKey(source, action) + "|" + mediaId;
                result = INFO_CACHE.get(key);
                if (result == null) {
                    String url = apiUrl(source, action, null) + "&" + idParameter + "="
                            + Uri.encode(mediaId);
                    result = new JSONObject(download(url));
                    INFO_CACHE.put(key, result);
                }
            } catch (Exception exception) { error = readableError(exception); }
            JSONObject loaded = result;
            String failure = error;
            MAIN.post(() -> callback.onLoaded(loaded, failure));
        });
    }

    static String seriesStreamUrl(Context context, String episodeId, String extension) throws Exception {
        JSONObject source = activeXtreamSource(context.getApplicationContext());
        String ext = extension == null || extension.isEmpty() ? "mp4" : extension;
        return source.optString("server").replaceAll("/+$", "") + "/series/"
                + Uri.encode(source.optString("username")) + "/"
                + Uri.encode(source.optString("password")) + "/"
                + Uri.encode(episodeId) + "." + Uri.encode(ext);
    }

    private static JSONObject activeXtreamSource(Context context) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences("tugaiptv_playlists", Context.MODE_PRIVATE);
        String activeId = prefs.getString("active_id", "");
        JSONArray playlists = new JSONArray(prefs.getString("items", "[]"));
        for (int i = 0; i < playlists.length(); i++) {
            JSONObject item = playlists.optJSONObject(i);
            if (item == null || !activeId.equals(item.optString("id"))) continue;
            if ("xtream".equals(item.optString("type"))) return item;
            String address = item.optString("url", "");
            Uri uri = Uri.parse(address);
            String format = uri.getQueryParameter("type");
            if ("m3u_plus".equalsIgnoreCase(format) || "m3u".equalsIgnoreCase(format)) {
                String user = uri.getQueryParameter("username");
                String pass = uri.getQueryParameter("password");
                String path = uri.getPath();
                if (user != null && !user.isEmpty() && pass != null && !pass.isEmpty()
                        && path != null && path.toLowerCase(Locale.ROOT).endsWith("/get.php")) {
                    String prefix = path.substring(0, path.length() - "/get.php".length());
                    JSONObject source = new JSONObject();
                    source.put("id", item.optString("id"));
                    source.put("name", item.optString("name", "Lista IPTV"));
                    source.put("server", uri.getScheme() + "://" + uri.getAuthority() + prefix);
                    source.put("username", user);
                    source.put("password", pass);
                    return source;
                }
            }
            throw new Exception("A lista ativa não disponibiliza o catálogo Xtream. Adiciona-a como Xtream Codes ou usa um endereço M3U Plus.");
        }
        throw new Exception("Não há uma lista IPTV ativa.");
    }

    private static String sourceKey(JSONObject source, String kind) {
        return source.optString("id") + "|" + kind;
    }

    private static JSONArray requestArray(JSONObject source, String action, String categoryId) throws Exception {
        String address = apiUrl(source, action, categoryId);
        int maxResponse = categoryId == null && ("get_vod_streams".equals(action)
                || "get_series".equals(action)) ? 15_000_000 : 50_000_000;
        String response = download(address, maxResponse).trim();
        if (response.startsWith("[")) return new JSONArray(response);
        JSONObject root = new JSONObject(response);
        JSONArray array = root.optJSONArray("data");
        if (array != null) return array;
        throw new Exception("O servidor Xtream não devolveu a lista de " + action + ".");
    }

    private static String apiUrl(JSONObject source, String action, String categoryId) {
        String address = source.optString("server").replaceAll("/+$", "")
                + "/player_api.php?username=" + Uri.encode(source.optString("username"))
                + "&password=" + Uri.encode(source.optString("password"))
                + "&action=" + Uri.encode(action);
        if (categoryId != null && !categoryId.isEmpty() && !"__all__".equals(categoryId)) {
            address += "&category_id=" + Uri.encode(categoryId);
        }
        return address;
    }

    private static String download(String address) throws Exception {
        return download(address, 50_000_000);
    }

    private static String download(String address, int maxCharacters) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setRequestMethod("GET");
        connection.setConnectTimeout(20_000);
        connection.setReadTimeout(90_000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "TugaIPTV/1.0 Android");
        connection.setRequestProperty("Accept", "application/json");
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new Exception("O servidor da lista respondeu com o erro HTTP " + status + ".");
            }
            StringBuilder text = new StringBuilder();
            try (InputStream input = connection.getInputStream();
                 BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    text.append(line);
                    if (text.length() > maxCharacters) {
                        throw new Exception("O catálogo completo é demasiado grande para carregar de uma vez. Escolhe uma categoria para ver os títulos.");
                    }
                }
            }
            return text.toString();
        } finally { connection.disconnect(); }
    }

    private static String readableError(Exception error) {
        if (error instanceof java.net.UnknownHostException) return "Não foi possível encontrar o servidor da lista.";
        if (error instanceof java.net.SocketTimeoutException) return "O servidor demorou demasiado a responder.";
        if (error instanceof java.net.ConnectException) return "Não foi possível ligar ao servidor da lista.";
        String message = error.getMessage();
        return message == null || message.isEmpty() ? "Não foi possível carregar o catálogo." : message;
    }
}
