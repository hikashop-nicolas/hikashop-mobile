package com.hikashop.app;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

// The bridge of the background alerts: the app hands over its shops, settings and cursors while
// open, takes back the cursors the background moved, and hears which alert was tapped.
@CapacitorPlugin(name = "Alerts")
public class AlertsPlugin extends Plugin {

    private JSObject pending;

    @Override
    public void load() {
        Intent intent = getActivity() != null ? getActivity().getIntent() : null;
        pending = opened(intent);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject o = opened(intent);
        if (o != null) notifyListeners("alertOpened", o, true);
    }

    // the app left the screen: its page is paused before it can say so, so the monitor and the
    // job take the open shop back from now
    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        try {
            AlertsStore store = new AlertsStore(getContext());
            org.json.JSONObject config = store.config();
            if (config.length() > 0 && config.optLong("foregroundUntil", 0) != 0) {
                config.put("foregroundUntil", 0);
                store.saveConfig(config);
            }
        } catch (Exception ignored) {
            // the next sync from the app sets it again
        }
    }

    private static JSObject opened(Intent intent) {
        if (intent == null || !AlertsPoller.ACTION_OPEN.equals(intent.getAction())) return null;
        JSObject o = new JSObject();
        o.put("path", intent.getStringExtra(AlertsPoller.EXTRA_PATH));
        o.put("store", intent.getStringExtra(AlertsPoller.EXTRA_STORE));
        // read once
        intent.setAction(null);
        return o;
    }

    // The alert that started the app, once.
    @PluginMethod
    public void pending(PluginCall call) {
        JSObject o = pending != null ? pending : new JSObject();
        pending = null;
        call.resolve(o);
    }

    // {enabled, stores: [{id, api, token}], settings, strings, active, foregroundUntil, cursors: {id: {...}}}
    @PluginMethod
    public void sync(PluginCall call) {
        try {
            JSONObject data = call.getData();
            JSONObject cursors = data.optJSONObject("cursors");
            data.remove("cursors");
            AlertsStore store = new AlertsStore(getContext());
            store.saveConfig(data);
            JSONArray stores = data.optJSONArray("stores");
            store.keepOnly(AlertsPoller.ids(stores));
            if (cursors != null) {
                java.util.Iterator<String> it = cursors.keys();
                while (it.hasNext()) {
                    String id = it.next();
                    JSONObject theirs = cursors.optJSONObject(id);
                    if (theirs != null) store.mergeCursor(id, theirs);
                }
            }
            boolean on = data.optBoolean("enabled", false) && stores != null && stores.length() > 0;
            if (on) AlertsWorker.schedule(getContext());
            else AlertsWorker.cancel(getContext());
            if (!on) MonitorService.stop(getContext());
            else if (store.monitor() && !MonitorService.running) startMonitor();
            call.resolve();
        } catch (Exception e) {
            call.reject("The alerts could not be saved.", "save_failed");
        }
    }

    // The store monitor: {on}, and whether this phone may run it.
    @PluginMethod
    public void monitor(PluginCall call) {
        JSObject o = new JSObject();
        o.put("on", new AlertsStore(getContext()).monitor());
        call.resolve(o);
    }

    @PluginMethod
    public void setMonitor(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        new AlertsStore(getContext()).setMonitor(on);
        if (!on) MonitorService.stop(getContext());
        else if (!startMonitor()) {
            new AlertsStore(getContext()).setMonitor(false);
            call.reject("The store monitor could not start.", "start_failed");
            return;
        }
        call.resolve();
    }

    private boolean startMonitor() {
        try {
            MonitorService.start(getContext());
            return true;
        } catch (Exception e) {
            // Android refuses a foreground service started from the background
            return false;
        }
    }

    // What the background knows of a shop: the open app takes the furthest of both.
    @PluginMethod
    public void cursor(PluginCall call) {
        String id = call.getString("store", "");
        JSObject out = new JSObject();
        JSONObject c = new AlertsStore(getContext()).cursor(id);
        if (c.has("order")) out.put("order", c.optLong("order"));
        if (c.has("inbox")) out.put("inbox", c.optLong("inbox"));
        if (c.has("low")) out.put("low", c.optJSONObject("low"));
        if (c.has("lowAt")) out.put("lowAt", c.optLong("lowAt"));
        call.resolve(out);
    }

    // the open app's progress right after its own poll, so the job never alerts what it showed
    @PluginMethod
    public void put(PluginCall call) {
        try {
            String id = call.getString("store", "");
            JSONObject c = call.getObject("cursor");
            if (!id.isEmpty() && c != null) new AlertsStore(getContext()).mergeCursor(id, c);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        AlertsWorker.cancel(getContext());
        new AlertsStore(getContext()).clear();
        call.resolve();
    }

    // furthest order and inbox, the newer low stock list
    static JSONObject merge(JSONObject mine, JSONObject theirs) throws Exception {
        JSONObject out = new JSONObject(mine.toString());
        if (theirs.has("order")) out.put("order", Math.max(mine.optLong("order", 0), theirs.optLong("order", 0)));
        if (theirs.has("inbox")) out.put("inbox", Math.max(mine.optLong("inbox", 0), theirs.optLong("inbox", 0)));
        if (theirs.has("low") && theirs.optLong("lowAt", 0) >= mine.optLong("lowAt", 0)) {
            out.put("low", theirs.optJSONObject("low"));
            out.put("lowAt", theirs.optLong("lowAt", 0));
        }
        // the open app told the shop its kinds already
        if (theirs.has("kinds")) out.put("kinds", theirs.optString("kinds"));
        return out;
    }
}
