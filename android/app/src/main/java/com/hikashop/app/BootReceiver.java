package com.hikashop.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// After a restart or an update, the store monitor comes back if it was on.
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String a = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        AlertsStore store = new AlertsStore(context);
        if (!store.monitor() || !store.config().optBoolean("enabled", false)) return;
        try {
            MonitorService.start(context);
        } catch (Exception ignored) {
            // refused by the system: the app starts it when opened
        }
    }
}
