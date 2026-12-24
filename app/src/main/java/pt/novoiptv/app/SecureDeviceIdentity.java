package pt.novoiptv.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Device UUID stored encrypted with an AES key held by Android Keystore.
 * New identities are derived from ANDROID_ID, so they survive uninstalling the app or clearing its
 * data. ANDROID_ID changes after a factory reset or if the APK is signed with a different key.
 */
final class SecureDeviceIdentity {
    private static final String PREFS = "tugaiptv_license_secure";
    private static final String KEY_ALIAS = "tugaiptv-device-id-v1";
    private static final String DEVICE_ID_KEY = "device_id";

    private SecureDeviceIdentity() { }

    static synchronized String getDeviceId(Context context) {
        SharedPreferences prefs = preferences(context);
        String sealed = prefs.getString(DEVICE_ID_KEY, "");
        if (!sealed.isEmpty()) {
            try {
                String value = decrypt(sealed, DEVICE_ID_KEY);
                if (isUuidV4(value)) return value;
            } catch (Exception ignored) {
                prefs.edit().remove(DEVICE_ID_KEY).apply();
            }
        }
        String value = stableDeviceId(context);
        if (value.isEmpty()) value = UUID.randomUUID().toString();
        try {
            prefs.edit().putString(DEVICE_ID_KEY, encrypt(value, DEVICE_ID_KEY)).apply();
        } catch (Exception error) {
            throw new IllegalStateException("Não foi possível guardar o ID seguro do dispositivo.", error);
        }
        return value;
    }

    /** The UUID this device gets on a clean install, or an empty string if ANDROID_ID is unusable. */
    static String stableDeviceId(Context context) {
        byte[] hash = stableBytes(context, "device-id");
        if (hash == null) return "";
        ByteBuffer buffer = ByteBuffer.wrap(hash);
        long high = (buffer.getLong() & 0xFFFFFFFFFFFF0FFFL) | 0x0000000000004000L;
        long low = (buffer.getLong() & 0x3FFFFFFFFFFFFFFFL) | 0x8000000000000000L;
        return new UUID(high, low).toString();
    }

    /** SHA-256 of ANDROID_ID, separated by purpose; null if this device has no usable ANDROID_ID. */
    static byte[] stableBytes(Context context, String purpose) {
        String androidId = Settings.Secure.getString(
                context.getApplicationContext().getContentResolver(), Settings.Secure.ANDROID_ID);
        // 9774d56d682e549c is a known value shared by many devices.
        if (androidId == null || androidId.length() < 8 || androidId.matches("0+")
                || "9774d56d682e549c".equalsIgnoreCase(androidId)) return null;
        try {
            return MessageDigest.getInstance("SHA-256").digest(
                    ("tugaiptv-" + purpose + "-v1:" + androidId).getBytes(StandardCharsets.UTF_8));
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    static String formattedId(String uuid) {
        String hex = uuid.replace("-", "").toUpperCase(java.util.Locale.ROOT);
        StringBuilder formatted = new StringBuilder(hex.length() + 15);
        for (int i = 0; i < hex.length(); i += 2) {
            if (i > 0) formatted.append(':');
            formatted.append(hex, i, i + 2);
        }
        return formatted.toString();
    }

    static void putSecret(Context context, String name, String value) throws Exception {
        preferences(context).edit().putString(name, encrypt(value, name)).apply();
    }

    static String getSecret(Context context, String name) {
        String sealed = preferences(context).getString(name, "");
        if (sealed.isEmpty()) return "";
        try { return decrypt(sealed, name); }
        catch (Exception error) {
            preferences(context).edit().remove(name).apply();
            return "";
        }
    }

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean isUuidV4(String value) {
        try {
            UUID uuid = UUID.fromString(value);
            return uuid.version() == 4 && uuid.toString().equalsIgnoreCase(value);
        } catch (Exception ignored) { return false; }
    }

    private static String encrypt(String plaintext, String aad) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey());
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(ciphertext, 0, combined, iv.length, ciphertext.length);
        return Base64.encodeToString(combined, Base64.NO_WRAP);
    }

    private static String decrypt(String encoded, String aad) throws Exception {
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        if (combined.length <= 12) throw new IllegalArgumentException("Conteúdo cifrado inválido.");
        byte[] iv = java.util.Arrays.copyOfRange(combined, 0, 12);
        byte[] ciphertext = java.util.Arrays.copyOfRange(combined, 12, combined.length);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, iv));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    private static SecretKey secretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }
}
