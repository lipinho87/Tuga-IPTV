package pt.novoiptv.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class AppUpdateManager {
    interface CheckCallback { void onChecked(Update update, String error); }
    interface DownloadCallback { void onDownloaded(File apk, String error); }

    static final class Update {
        final String version;
        final String title;
        final String notes;
        final String downloadUrl;

        Update(String version, String title, String notes, String downloadUrl) {
            this.version = version;
            this.title = title;
            this.notes = notes;
            this.downloadUrl = downloadUrl;
        }
    }

    private static final String RELEASE_API =
            "https://api.github.com/repos/lipinho87/Tuga-IPTV/releases/latest";
    private static final long MAX_APK_SIZE = 100L * 1024L * 1024L;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private AppUpdateManager() { }

    static void check(CheckCallback callback) {
        EXECUTOR.execute(() -> {
            Update update = null;
            String error = null;
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(RELEASE_API).openConnection();
                connection.setConnectTimeout(12_000);
                connection.setReadTimeout(20_000);
                connection.setRequestProperty("Accept", "application/vnd.github+json");
                connection.setRequestProperty("User-Agent", "TugaIPTV-Android");
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    connection.disconnect();
                    throw new Exception("O GitHub respondeu com o erro HTTP " + status + ".");
                }
                StringBuilder body = new StringBuilder();
                try (java.io.BufferedReader reader = new java.io.BufferedReader(
                        new java.io.InputStreamReader(connection.getInputStream(),
                                java.nio.charset.StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) body.append(line).append('\n');
                } finally {
                    connection.disconnect();
                }
                JSONObject release = new JSONObject(body.toString());
                String remoteVersion = release.optString("tag_name", "").replaceFirst("^[vV]", "");
                String currentVersion = BuildConfig.VERSION_NAME;
                if (compareVersions(remoteVersion, currentVersion) > 0) {
                    JSONArray assets = release.optJSONArray("assets");
                    if (assets != null) {
                        for (int i = 0; i < assets.length(); i++) {
                            JSONObject asset = assets.optJSONObject(i);
                            if (asset != null && "TugaIPTV.apk".equals(asset.optString("name"))) {
                                String url = asset.optString("browser_download_url", "");
                                if (!url.isEmpty()) update = new Update(remoteVersion,
                                        release.optString("name", "TugaIPTV " + remoteVersion),
                                        release.optString("body", "").trim(), url);
                                break;
                            }
                        }
                    }
                    if (update == null) throw new Exception("A nova versão ainda não tem um APK disponível.");
                }
            } catch (Exception exception) {
                error = exception.getMessage() == null
                        ? "Não foi possível verificar atualizações." : exception.getMessage();
            }
            Update found = update;
            String failure = error;
            MAIN.post(() -> callback.onChecked(found, failure));
        });
    }

    static void download(Context context, String address, DownloadCallback callback) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            File apk = null;
            String error = null;
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(address).openConnection();
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(60_000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestProperty("User-Agent", "TugaIPTV-Android");
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) throw new Exception("Falha ao descarregar o APK (HTTP " + status + ").");
                long declaredSize = connection.getContentLengthLong();
                if (declaredSize > MAX_APK_SIZE) throw new Exception("O ficheiro de atualização excede o tamanho permitido.");
                File directory = new File(app.getCacheDir(), "updates");
                if (!directory.exists() && !directory.mkdirs()) throw new Exception("Não foi possível preparar a atualização.");
                apk = new File(directory, "TugaIPTV.apk");
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[32 * 1024];
                    long total = 0;
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        total += count;
                        if (total > MAX_APK_SIZE) throw new Exception("O ficheiro de atualização excede o tamanho permitido.");
                        output.write(buffer, 0, count);
                    }
                }
                if (apk.length() < 1024) throw new Exception("O APK descarregado está incompleto.");
            } catch (Exception exception) {
                if (apk != null) apk.delete();
                apk = null;
                error = exception.getMessage() == null
                        ? "Não foi possível descarregar a atualização." : exception.getMessage();
            } finally {
                if (connection != null) connection.disconnect();
            }
            File downloaded = apk;
            String failure = error;
            MAIN.post(() -> callback.onDownloaded(downloaded, failure));
        });
    }

    private static int compareVersions(String first, String second) {
        String[] left = first.split("\\.");
        String[] right = second.split("\\.");
        int length = Math.max(left.length, right.length);
        try {
            for (int i = 0; i < length; i++) {
                int a = i < left.length ? Integer.parseInt(left[i].replaceAll("[^0-9].*$", "")) : 0;
                int b = i < right.length ? Integer.parseInt(right[i].replaceAll("[^0-9].*$", "")) : 0;
                if (a != b) return Integer.compare(a, b);
            }
            return 0;
        } catch (NumberFormatException ignored) {
            return first.compareToIgnoreCase(second);
        }
    }
}
