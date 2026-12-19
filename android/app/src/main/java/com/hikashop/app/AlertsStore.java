package com.hikashop.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

// What the background alerts need while the app is closed. The configuration holds the shops'
// device tokens, so it is encrypted with a key that never leaves the Android keystore; the
// cursors (last order seen and so on) are not secret.
final class AlertsStore {

    private static final String PREFS = "hk_alerts";
    private static final String KEY_ALIAS = "hk_alerts_key";
    private static final String CONFIG = "config";
    private static final String CURSORS = "cursors";
    private static final String MONITOR = "monitor";

    private final SharedPreferences prefs;

    AlertsStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    JSONObject config() {
        String sealed = prefs.getString(CONFIG, null);
        if (sealed == null) return new JSONObject();
        try {
            return new JSONObject(open(sealed));
        } catch (Exception e) {
            // the key went away (a restore on another phone): the app sends it again when opened
            return new JSONObject();
        }
    }

    void saveConfig(JSONObject config) throws Exception {
        prefs.edit().putString(CONFIG, seal(config.toString())).apply();
    }

    // the store monitor, on until the merchant stops it
    boolean monitor() {
        return prefs.getBoolean(MONITOR, false);
    }

    void setMonitor(boolean on) {
        prefs.edit().putBoolean(MONITOR, on).commit();
    }

    JSONObject cursors() {
        try {
            return new JSONObject(prefs.getString(CURSORS, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    JSONObject cursor(String store) {
        JSONObject c = cursors().optJSONObject(store);
        return c == null ? new JSONObject() : c;
    }

    // one lock for every instance: the app and the background job write the same cursors
    private static final Object LOCK = new Object();

    void saveCursor(String store, JSONObject cursor) {
        synchronized (LOCK) {
            put(store, cursor);
        }
    }

    // read, merge and write in one step
    void mergeCursor(String store, JSONObject theirs) throws Exception {
        synchronized (LOCK) {
            put(store, AlertsPlugin.merge(cursor(store), theirs));
        }
    }

    private void put(String store, JSONObject cursor) {
        JSONObject all = cursors();
        try {
            all.put(store, cursor);
        } catch (Exception ignored) {
            return;
        }
        prefs.edit().putString(CURSORS, all.toString()).commit();
    }

    void keepOnly(java.util.Set<String> stores) {
        synchronized (LOCK) {
            keep(stores);
        }
    }

    private void keep(java.util.Set<String> stores) {
        JSONObject all = cursors();
        JSONObject kept = new JSONObject();
        for (String id : stores) {
            JSONObject c = all.optJSONObject(id);
            if (c != null) {
                try {
                    kept.put(id, c);
                } catch (Exception ignored) {
                }
            }
        }
        prefs.edit().putString(CURSORS, kept.toString()).commit();
    }

    void clear() {
        prefs.edit().clear().apply();
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return gen.generateKey();
    }

    private static String seal(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] body = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[iv.length + body.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(body, 0, out, iv.length, body.length);
        return iv.length + ":" + Base64.encodeToString(out, Base64.NO_WRAP);
    }

    private static String open(String sealed) throws Exception {
        int colon = sealed.indexOf(':');
        int ivLength = Integer.parseInt(sealed.substring(0, colon));
        byte[] all = Base64.decode(sealed.substring(colon + 1), Base64.NO_WRAP);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, ivLength));
        return new String(c.doFinal(all, ivLength, all.length - ivLength), StandardCharsets.UTF_8);
    }
}
