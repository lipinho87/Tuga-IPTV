package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class TugaServiceClient {
    interface Callback { void onComplete(boolean success, String message); }
    interface AccessCallback { void onLoaded(JSONObject access, String error); }

    private static final String DEVICE_PREFS = "tugaiptv_device";
    private static final String PLAYLIST_PREFS = "tugaiptv_playlists";
    private static final String ITEMS = "items";
    private static final String ACTIVE = "active_id";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private TugaServiceClient() { }

    static String baseUrl(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
        String configured = prefs.getString("service_url", "").trim();
        if (!configured.isEmpty()) return configured.replaceAll("/+$", "");
        return BuildConfig.TUGA_API_BASE_URL.trim().replaceAll("/+$", "");
    }

    static void setBaseUrl(Context context, String value) {
        context.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE).edit()
                .putString("service_url", value == null ? "" : value.trim().replaceAll("/+$", ""))
                .remove("service_token")
                .apply();
    }

    static void ensureTrialStart(Context context) {
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
        if (prefs.getLong("trial_install_at", 0) <= 0) {
            prefs.edit().putLong("trial_install_at", System.currentTimeMillis()).apply();
        }
    }

    static void sync(Context context, Callback callback) {
        Context appContext = context.getApplicationContext();
        String base = baseUrl(appContext);
        if (base.isEmpty()) {
            complete(callback, false, "Configura o endereço do serviço do TugaIPTV.");
            return;
        }
        EXECUTOR.execute(() -> {
            try {
                SharedPreferences device = appContext.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
                String token = device.getString("service_token", "");
                JSONObject result;
                try {
                    result = request(base + "/api/app/playlists", "GET", token, null);
                } catch (ServiceException error) {
                    if (error.status != 401) throw error;
                    token = login(appContext, base);
                    result = request(base + "/api/app/playlists", "GET", token, null);
                }
                device.edit().putString("service_token", token).apply();
                JSONArray remote = result.optJSONArray("playlists");
                mergeRemotePlaylists(appContext, remote == null ? new JSONArray() : remote);
                complete(callback, true, "Listas sincronizadas com o site.");
            } catch (Exception error) {
                complete(callback, false, readableError(error));
            }
        });
    }

    static void accessStatus(Context context, AccessCallback callback) {
        Context appContext = context.getApplicationContext();
        String base = baseUrl(appContext);
        if (base.isEmpty()) {
            completeAccess(callback, null, "Configura o endereço do serviço do TugaIPTV.");
            return;
        }
        EXECUTOR.execute(() -> {
            try {
                SharedPreferences device = appContext.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
                String token = device.getString("service_token", "");
                JSONObject access;
                try {
                    access = request(base + "/api/app/access", "GET", token, null);
                } catch (ServiceException error) {
                    if (error.status != 401) throw error;
                    token = login(appContext, base);
                    access = request(base + "/api/app/access", "GET", token, null);
                }
                device.edit().putString("service_token", token).apply();
                completeAccess(callback, access, null);
            } catch (Exception error) {
                completeAccess(callback, null, readableError(error));
            }
        });
    }

    static void activatePlaylist(Context context, String id, Callback callback) {
        mutateRemotePlaylist(context, id, false, callback);
    }

    static void updatePlaylist(Context context, String id, JSONObject playlist, Callback callback) {
        Context appContext = context.getApplicationContext();
        String base = baseUrl(appContext);
        if (base.isEmpty()) { complete(callback, false, "Configura o endereço do serviço do TugaIPTV."); return; }
        if (id == null || !id.matches("[a-f0-9]{32}")) {
            complete(callback, false, "O identificador da lista não é válido.");
            return;
        }
        EXECUTOR.execute(() -> {
            try {
                SharedPreferences prefs = appContext.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
                String token = prefs.getString("service_token", "");
                String route = base + "/api/playlists/" + id;
                try {
                    request(route, "PUT", token, playlist);
                } catch (ServiceException error) {
                    if (error.status != 401) throw error;
                    token = login(appContext, base);
                    prefs.edit().putString("service_token", token).apply();
                    request(route, "PUT", token, playlist);
                }
                sync(appContext, callback);
            } catch (Exception error) {
                complete(callback, false, readableError(error));
            }
        });
    }

    static void deletePlaylist(Context context, String id, Callback callback) {
        mutateRemotePlaylist(context, id, true, callback);
    }

    private static void mutateRemotePlaylist(Context context, String id, boolean delete, Callback callback) {
        Context appContext = context.getApplicationContext();
        String base = baseUrl(appContext);
        if (base.isEmpty()) { complete(callback, false, "Configura o endereço do serviço do TugaIPTV."); return; }
        EXECUTOR.execute(() -> {
            try {
                SharedPreferences prefs = appContext.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
                String token = prefs.getString("service_token", "");
                String route = base + "/api/playlists/" + id;
                if (!delete) route += "/active";
                String method = delete ? "DELETE" : "PUT";
                try {
                    request(route, method, token, null);
                } catch (ServiceException error) {
                    if (error.status != 401) throw error;
                    token = login(appContext, base);
                    prefs.edit().putString("service_token", token).apply();
                    request(route, method, token, null);
                }
                sync(appContext, callback);
            } catch (Exception error) {
                complete(callback, false, readableError(error));
            }
        });
    }

    private static String login(Context context, String base) throws Exception {
        SharedPreferences prefs = context.getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
        ensureTrialStart(context);
        long installedAt = prefs.getLong("trial_install_at", System.currentTimeMillis());
        JSONObject body = new JSONObject();
        body.put("mac", prefs.getString("mac", ""));
        body.put("key", prefs.getString("key", ""));
        body.put("trial_started_at", installedAt);
        JSONObject response = request(base + "/api/auth/login", "POST", "", body);
        String token = response.optString("token", "");
        if (token.isEmpty()) throw new ServiceException(401, "O serviço não devolveu uma sessão válida.");
        return token;
    }

    private static JSONObject request(String address, String method, String token, JSONObject body)
            throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(12_000);
        connection.setReadTimeout(20_000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Bypass-Tunnel-Reminder", "true");
        if (token != null && !token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
        }
        int status = connection.getResponseCode();
        InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        StringBuilder text = new StringBuilder();
        if (stream != null) {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) text.append(line);
            }
        }
        connection.disconnect();
        JSONObject payload = text.length() == 0 ? new JSONObject() : new JSONObject(text.toString());
        if (status < 200 || status >= 300) {
            throw new ServiceException(status, payload.optString("error", "O serviço recusou o pedido."));
        }
        return payload;
    }

    private static void mergeRemotePlaylists(Context context, JSONArray remote) throws JSONException {
        SharedPreferences prefs = context.getSharedPreferences(PLAYLIST_PREFS, Context.MODE_PRIVATE);
        JSONArray local;
        try { local = new JSONArray(prefs.getString(ITEMS, "[]")); }
        catch (JSONException ignored) { local = new JSONArray(); }

        JSONArray merged = new JSONArray();
        for (int i = 0; i < local.length(); i++) {
            JSONObject item = local.optJSONObject(i);
            if (item != null && !"site".equals(item.optString("source"))) merged.put(item);
        }

        String serverActive = "";
        for (int i = 0; i < remote.length(); i++) {
            JSONObject item = remote.optJSONObject(i);
            if (item == null) continue;
            item.put("source", "site");
            merged.put(item);
            if (item.optBoolean("active")) serverActive = item.optString("id");
        }

        String activeId = prefs.getString(ACTIVE, "");
        if (!serverActive.isEmpty()) activeId = serverActive;
        else if (!containsId(merged, activeId)) activeId = merged.length() > 0
                ? merged.optJSONObject(0).optString("id") : "";
        prefs.edit().putString(ITEMS, merged.toString()).putString(ACTIVE, activeId).apply();
    }

    private static boolean containsId(JSONArray items, String id) {
        if (id == null || id.isEmpty()) return false;
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return true;
        }
        return false;
    }

    private static String readableError(Exception error) {
        if (error instanceof ServiceException) return error.getMessage();
        if (error instanceof java.net.UnknownHostException || error instanceof java.net.ConnectException
                || error instanceof java.net.SocketTimeoutException) {
            return "Não foi possível contactar o serviço. Confirma o endereço e a ligação à Internet.";
        }
        if (error instanceof JSONException) return "O serviço devolveu dados inválidos.";
        return "Falha na sincronização: " + error.getMessage();
    }

    private static void complete(Callback callback, boolean success, String message) {
        if (callback != null) MAIN.post(() -> callback.onComplete(success, message));
    }

    private static void completeAccess(AccessCallback callback, JSONObject access, String error) {
        if (callback != null) MAIN.post(() -> callback.onLoaded(access, error));
    }

    private static final class ServiceException extends Exception {
        final int status;
        ServiceException(int status, String message) { super(message); this.status = status; }
    }
}
