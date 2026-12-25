package pt.novoiptv.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class DeviceLicenseClient {
    interface Callback {
        void onResult(String status, long expiresAt, boolean trial, boolean offline, String error);
    }

    private static final String PUBLIC_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsPfgUyyad8D5fUEMQmAJFr93MEVgQqknjkNX7aEExZDW5zP/KfzuMmtXy7gwrHwlVGTpMUtO3Gr2EyuCGYgh40SuepeqI+wx7w+nQmV4j4F7CxbGHHRBQg05p5dhefkCiHJ3kZxCgKZikmYRPo3vi1bSQW6WROYR31mFH+FjUkvX3HCBCS0qYPfuodp3xyzm6cRNDK+ojWZ2fvTmtXQrkDP2AngMgHmn9auHm/oYrTpcpBjbVObR/sR9kPMdGrMqY28+8RPejQn8/aaOwr0Eb29xE+W9bYMbLxr+rzDaZfOvdBNkhJ2fGl/qm3NOx16qSHQ03c8ECcy7+SNPw06r5wIDAQAB";
    private static final String CACHE_RESPONSE = "license_response";
    private static final String CACHE_TIME = "license_response_time";
    private static final long OFFLINE_GRACE_MS = 72L * 60L * 60L * 1000L;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private DeviceLicenseClient() { }

    static void check(Context context, Callback callback) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                String deviceId = SecureDeviceIdentity.getDeviceId(app);
                JSONObject body = new JSONObject();
                body.put("device_id", deviceId);
                // Lets the server carry the trial over to the ID used after a reinstall.
                String stableId = SecureDeviceIdentity.stableDeviceId(app);
                if (!stableId.isEmpty()) body.put("stable_device_id", stableId);
                android.content.SharedPreferences legacy = app.getSharedPreferences(
                        "tugaiptv_device", Context.MODE_PRIVATE);
                String legacyMac = legacy.getString("mac", "");
                String legacyKey = legacy.getString("key", "");
                if (!legacyMac.isEmpty() && !legacyKey.isEmpty()) {
                    body.put("legacy_mac", legacyMac);
                    body.put("legacy_key", legacyKey);
                }
                JSONObject envelope = request(app, "/api/device/check", body);
                JSONObject result = verify(envelope, deviceId);
                cache(app, envelope);
                complete(callback, result, false, null);
            } catch (Exception networkError) {
                try {
                    JSONObject cached = readValidCache(app);
                    if (cached != null) {
                        complete(callback, cached, true, null);
                        return;
                    }
                } catch (Exception ignored) { }
                complete(callback, null, false, safeMessage(networkError));
            }
        });
    }

    static void activate(Context context, String activationCode, Callback callback) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                JSONObject body = new JSONObject();
                body.put("device_id", SecureDeviceIdentity.getDeviceId(app));
                body.put("activation_code", activationCode == null ? "" : activationCode.trim());
                JSONObject envelope = request(app, "/api/device/activate", body);
                JSONObject result = verify(envelope, SecureDeviceIdentity.getDeviceId(app));
                cache(app, envelope);
                complete(callback, result, false, null);
            } catch (Exception error) {
                complete(callback, null, false, safeMessage(error));
            }
        });
    }

    private static JSONObject request(Context context, String route, JSONObject body) throws Exception {
        String base = TugaServiceClient.baseUrl(context);
        if (base.isEmpty()) throw new Exception("O endereço do serviço não está configurado.");
        URL requestUrl = new URL(base + route);
        String host = requestUrl.getHost();
        boolean localDevelopment = "localhost".equalsIgnoreCase(host)
                || "127.0.0.1".equals(host) || "::1".equals(host);
        if (!"https".equalsIgnoreCase(requestUrl.getProtocol()) && !localDevelopment) {
            throw new Exception("A verificação da licença exige uma ligação HTTPS.");
        }
        HttpURLConnection connection = (HttpURLConnection) requestUrl.openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(12_000);
        connection.setReadTimeout(20_000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        connection.setRequestProperty("User-Agent", "TugaIPTV-Android");
        connection.setDoOutput(true);
        try (OutputStream output = connection.getOutputStream()) {
            output.write(body.toString().getBytes(StandardCharsets.UTF_8));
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
        JSONObject response = text.length() == 0 ? new JSONObject() : new JSONObject(text.toString());
        if (status < 200 || status >= 300) {
            throw new Exception(response.optString("error", "O servidor recusou a verificação (HTTP " + status + ")."));
        }
        return response;
    }

    private static JSONObject verify(JSONObject envelope, String deviceId) throws Exception {
        String payloadEncoded = envelope.optString("payload", "");
        String signatureEncoded = envelope.optString("signature", "");
        if (payloadEncoded.isEmpty() || signatureEncoded.isEmpty()) throw new Exception("A resposta de licença não tem assinatura.");
        byte[] payloadBytes = Base64.decode(payloadEncoded, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        byte[] signatureBytes = Base64.decode(signatureEncoded, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        byte[] publicBytes = Base64.decode(PUBLIC_KEY, Base64.DEFAULT);
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(publicBytes)));
        verifier.update(payloadBytes);
        if (!verifier.verify(signatureBytes)) throw new Exception("A assinatura da resposta de licença não é válida.");
        JSONObject payload = new JSONObject(new String(payloadBytes, StandardCharsets.UTF_8));
        if (!deviceId.equalsIgnoreCase(payload.optString("device_id"))) {
            throw new Exception("A resposta de licença pertence a outro dispositivo.");
        }
        String status = payload.optString("status", "");
        if (!"active".equals(status) && !"inactive".equals(status)) {
            throw new Exception("O servidor devolveu um estado de licença inválido.");
        }
        return payload;
    }

    private static void cache(Context context, JSONObject envelope) throws Exception {
        SecureDeviceIdentity.putSecret(context, CACHE_RESPONSE, envelope.toString());
        SecureDeviceIdentity.putSecret(context, CACHE_TIME, Long.toString(System.currentTimeMillis()));
    }

    private static JSONObject readValidCache(Context context) throws Exception {
        long savedAt = Long.parseLong(SecureDeviceIdentity.getSecret(context, CACHE_TIME));
        if (savedAt <= 0 || System.currentTimeMillis() - savedAt > OFFLINE_GRACE_MS
                || savedAt > System.currentTimeMillis() + 5 * 60_000L) return null;
        String raw = SecureDeviceIdentity.getSecret(context, CACHE_RESPONSE);
        if (raw.isEmpty()) return null;
        return verify(new JSONObject(raw), SecureDeviceIdentity.getDeviceId(context));
    }

    private static void complete(Callback callback, JSONObject result, boolean offline, String error) {
        String status = result == null ? "" : result.optString("status", "");
        long expiresAt = result == null ? 0 : result.optLong("expires_at", 0);
        boolean trial = result != null && result.optBoolean("trial", false);
        MAIN.post(() -> callback.onResult(status, expiresAt, trial, offline, error));
    }

    private static String safeMessage(Exception error) {
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? "Não foi possível verificar a licença." : message;
    }
}
