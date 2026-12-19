package com.hikashop.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

// One round of the background alerts: for every paired shop, the new orders, the stock that fell
// to the threshold and the add-on alerts the shop kept for this device, as the app does while open
// (src/app/use-order-poll.ts). The shop the open app is polling itself is left to it.
final class AlertsPoller {

    static final String CHANNEL = "hk_alerts";
    static final String EXTRA_PATH = "hk_path";
    static final String EXTRA_STORE = "hk_store";
    static final String ACTION_OPEN = "com.hikashop.app.OPEN_ALERT";

    private static final Object LOCK = new Object();
    private static final int TIMEOUT_MS = 20000;

    private final Context context;
    private final AlertsStore store;
    private JSONObject strings = new JSONObject();
    private boolean sound = true;

    AlertsPoller(Context context) {
        this.context = context.getApplicationContext();
        this.store = new AlertsStore(this.context);
    }

    // True when anything was shown.
    boolean run() {
        synchronized (LOCK) {
            JSONObject config = store.config();
            if (!config.optBoolean("enabled", false) || !mayNotify()) return false;
            JSONObject settings = config.optJSONObject("settings");
            if (settings == null) settings = new JSONObject();
            strings = config.optJSONObject("strings") != null ? config.optJSONObject("strings") : new JSONObject();
            sound = settings.optBoolean("sound", true);
            String active = config.optString("active", "");
            boolean foreground = System.currentTimeMillis() < config.optLong("foregroundUntil", 0);
            JSONArray stores = config.optJSONArray("stores");
            boolean shown = false;
            for (int i = 0; stores != null && i < stores.length(); i++) {
                JSONObject s = stores.optJSONObject(i);
                if (s == null) continue;
                String id = s.optString("id");
                if (foreground && id.equals(active)) continue;
                try {
                    shown |= poll(s, settings);
                } catch (Exception ignored) {
                    // one shop down must not keep the others quiet
                }
            }
            return shown;
        }
    }

    private boolean poll(JSONObject s, JSONObject settings) throws Exception {
        String id = s.optString("id");
        String api = s.optString("api");
        String token = s.optString("token");
        if (id.isEmpty() || api.isEmpty() || token.isEmpty()) return false;
        JSONObject cursor = store.cursor(id);
        boolean shown = false;
        // each check on its own: one the shop refuses must not lose how far the others got
        try {
            shown |= orders(id, api, token, settings, cursor);
        } catch (Exception ignored) {
        }
        store.saveCursor(id, cursor);
        try {
            shown |= lowStock(id, api, token, settings, cursor);
        } catch (Exception ignored) {
        }
        store.saveCursor(id, cursor);
        try {
            shown |= inbox(id, api, token, settings, cursor);
        } catch (Exception ignored) {
        }
        store.saveCursor(id, cursor);
        return shown;
    }

    private boolean orders(String id, String api, String token, JSONObject settings, JSONObject cursor) throws Exception {
        boolean shown = false;
        if (settings.optBoolean("newOrders", true)) {
            JSONArray orders = get(api, token, "orders?limit=20").optJSONArray("data");
            long last = cursor.optLong("order", 0);
            long max = last;
            List<JSONObject> fresh = new ArrayList<>();
            for (int i = 0; orders != null && i < orders.length(); i++) {
                JSONObject o = orders.optJSONObject(i);
                if (o == null) continue;
                long oid = o.optLong("id");
                if (oid > max) max = oid;
                if (last > 0 && oid > last) fresh.add(o);
            }
            Collections.sort(fresh, (a, b) -> Long.compare(a.optLong("id"), b.optLong("id")));
            for (JSONObject o : fresh) {
                JSONObject c = o.optJSONObject("customer");
                String who = c == null ? "" : (!c.optString("name").isEmpty() && !c.isNull("name") ? c.optString("name") : c.isNull("email") ? "" : c.optString("email"));
                if (who.isEmpty()) who = strings.optString("guest", "Guest");
                show(id, "order-" + o.optLong("id"), "/orders/" + o.optLong("id"),
                    strings.optString("newOrder", "New order {number}").replace("{number}", o.optString("number")),
                    who + " · " + String.format(Locale.ROOT, "%.2f", o.optDouble("total", 0)));
                shown = true;
            }
            cursor.put("order", max);
        }
        return shown;
    }

    private boolean lowStock(String id, String api, String token, JSONObject settings, JSONObject cursor) throws Exception {
        boolean shown = false;
        if (settings.optBoolean("lowStock", false)) {
            int threshold = settings.optInt("threshold", 5);
            JSONArray items = get(api, token, "products/low-stock?threshold=" + threshold + "&limit=20").optJSONArray("data");
            JSONObject seen = cursor.optJSONObject("low");
            if (seen == null) seen = new JSONObject();
            JSONObject next = new JSONObject();
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject it = items.optJSONObject(i);
                if (it == null) continue;
                String key = it.optLong("variant_id") > 0 ? "v" + it.optLong("variant_id") : "p" + it.optLong("id");
                int qty = it.optInt("quantity");
                if (!seen.has(key) || qty < seen.optInt(key)) {
                    show(id, "stock-" + (it.optLong("variant_id") > 0 ? it.optLong("variant_id") : it.optLong("id")), "/products/" + it.optLong("id"),
                        strings.optString("lowStock", "Low stock"),
                        strings.optString("lowStockBody", "{name}: {count} left").replace("{name}", it.optString("name")).replace("{count}", String.valueOf(qty)));
                    shown = true;
                }
                next.put(key, qty);
            }
            cursor.put("low", next);
            cursor.put("lowAt", System.currentTimeMillis());
        }
        return shown;
    }

    private boolean inbox(String id, String api, String token, JSONObject settings, JSONObject cursor) throws Exception {
        boolean shown = false;
        JSONArray kinds = settings.optJSONArray("kinds");
        List<String> want = new ArrayList<>();
        for (int i = 0; kinds != null && i < kinds.length(); i++) want.add(kinds.optString(i));
        Collections.sort(want);
        String wantKey = new JSONArray(want).toString();
        if (!wantKey.equals(cursor.optString("kinds", "[]"))) {
            JSONObject map = new JSONObject();
            for (String k : want) map.put(k, true);
            send(api, token, "PUT", "push/inbox", new JSONObject().put("kinds", map).toString());
            cursor.put("kinds", wantKey);
        }
        if (want.isEmpty()) {
            cursor.remove("inbox");
        } else {
            boolean first = !cursor.has("inbox");
            JSONObject inbox = get(api, token, first ? "push/inbox" : "push/inbox?since=" + cursor.optLong("inbox")).optJSONObject("data");
            JSONArray items = inbox == null ? null : inbox.optJSONArray("items");
            for (int i = 0; !first && items != null && i < items.length(); i++) {
                JSONObject a = items.optJSONObject(i);
                if (a == null) continue;
                String tag = a.optString("tag");
                show(id, tag.isEmpty() ? a.optString("kind") + "-" + a.optLong("id") : tag, a.optString("path", "/"), a.optString("title"), a.optString("body"));
                shown = true;
            }
            if (inbox != null) cursor.put("inbox", inbox.optLong("last", cursor.optLong("inbox", 0)));
        }
        return shown;
    }

    private JSONObject get(String api, String token, String path) throws Exception {
        return send(api, token, "GET", path, null);
    }

    private JSONObject send(String api, String token, String method, String path, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(api + "/" + path).openConnection();
        try {
            c.setRequestMethod(method);
            c.setConnectTimeout(TIMEOUT_MS);
            c.setReadTimeout(TIMEOUT_MS);
            c.setUseCaches(false);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = c.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new IllegalStateException("HTTP " + code);
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) > 0) {
                    buf.write(chunk, 0, n);
                    if (buf.size() > 4 * 1024 * 1024) throw new IllegalStateException("too large");
                }
                return new JSONObject(buf.toString("UTF-8"));
            }
        } finally {
            c.disconnect();
        }
    }

    private boolean mayNotify() {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    private void channels() {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, strings.optString("channel", "Notifications"), NotificationManager.IMPORTANCE_HIGH));
    }

    private void show(String storeId, String tag, String path, String title, String body) {
        channels();
        // the same id as the open app gives it, so one alert never shows twice
        int nid = notificationId(tag);
        Intent open = new Intent(context, MainActivity.class)
            .setAction(ACTION_OPEN)
            .setData(Uri.parse("hikashop-alert://" + nid))
            .putExtra(EXTRA_PATH, path.startsWith("/") ? path : "/")
            .putExtra(EXTRA_STORE, storeId)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap = PendingIntent.getActivity(context, nid, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(Color.parseColor("#297EBA"))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setSilent(!sound)
            .setContentIntent(tap)
            .setPriority(NotificationCompat.PRIORITY_HIGH);
        try {
            NotificationManagerCompat.from(context).notify(nid, b.build());
        } catch (SecurityException ignored) {
            // the permission was taken back since the check
        }
    }

    // as notificationId() in src/app/notifier.ts: the same alert keeps one id, open app or not
    static int notificationId(String tag) {
        long h = Math.abs((long) tag.hashCode());
        return (int) (h % 2000000000L);
    }

    static Set<String> ids(JSONArray stores) {
        Set<String> out = new HashSet<>();
        for (int i = 0; stores != null && i < stores.length(); i++) {
            JSONObject s = stores.optJSONObject(i);
            if (s != null) out.add(s.optString("id"));
        }
        return out;
    }
}
