package com.hikashop.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.util.Date;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

// The store monitor: while the merchant keeps it on, the alerts round runs about every minute
// instead of every 15, with a notification saying so. An alarm wakes the phone for each round.
public class MonitorService extends Service {

    static final String ACTION_TICK = "com.hikashop.app.MONITOR_TICK";
    static final String ACTION_STOP = "com.hikashop.app.MONITOR_STOP";
    private static final String CHANNEL = "hk_monitor";
    private static final int NID = 7301;
    private static final long EVERY_MS = 60_000;
    // a start that comes sooner (the app's sync) only refreshes the notification
    private static final long MIN_GAP_MS = 20_000;

    private final ExecutorService exec = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private long lastRound;
    private long lastCheck;
    static volatile boolean running;

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
    }

    static void start(Context context) {
        ContextCompat.startForegroundService(context, new Intent(context, MonitorService.class));
    }

    static void stop(Context context) {
        context.stopService(new Intent(context, MonitorService.class));
        alarms(context).cancel(tick(context));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // started as a foreground service, so it must say so first, even to stop at once
        foreground();
        AlertsStore store = new AlertsStore(this);
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_STOP.equals(action)) store.setMonitor(false);
        if (!store.monitor() || !store.config().optBoolean("enabled", false)) {
            alarms(this).cancel(tick(this));
            stopSelf();
            return START_NOT_STICKY;
        }
        long now = SystemClock.elapsedRealtime();
        if (ACTION_TICK.equals(action) || lastRound == 0 || now - lastRound >= MIN_GAP_MS) round();
        next();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        alarms(this).cancel(tick(this));
        exec.shutdownNow();
        super.onDestroy();
    }

    private void round() {
        if (!busy.compareAndSet(false, true)) return;
        lastRound = SystemClock.elapsedRealtime();
        exec.execute(() -> {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            PowerManager.WakeLock lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hikashop:monitor");
            lock.acquire(EVERY_MS);
            try {
                new AlertsPoller(this).run();
                lastCheck = System.currentTimeMillis();
                refresh();
            } catch (Exception ignored) {
                // the next round tries again
            } finally {
                if (lock.isHeld()) lock.release();
                busy.set(false);
            }
        });
    }

    // setAndAllowWhileIdle: about every minute, less often while the phone dozes
    private void next() {
        alarms(this).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + EVERY_MS, tick(this));
    }

    private static AlarmManager alarms(Context context) {
        return (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
    }

    private static PendingIntent tick(Context context) {
        Intent i = new Intent(context, MonitorService.class).setAction(ACTION_TICK);
        return PendingIntent.getForegroundService(context, 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void foreground() {
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
        ServiceCompat.startForeground(this, NID, notification(), type);
    }

    private void refresh() {
        try {
            NotificationManagerCompat.from(this).notify(NID, notification());
        } catch (SecurityException ignored) {
            // no notification permission: the monitor runs all the same
        }
    }

    private Notification notification() {
        JSONObject config = new AlertsStore(this).config();
        JSONObject strings = config.optJSONObject("strings");
        if (strings == null) strings = new JSONObject();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.createNotificationChannel(new NotificationChannel(CHANNEL, strings.optString("monitorChannel", "Store monitor"), NotificationManager.IMPORTANCE_LOW));
        JSONArray stores = config.optJSONArray("stores");
        String text = strings.optString("monitorText", "{count} · {time}")
            .replace("{count}", String.valueOf(stores == null ? 0 : stores.length()))
            .replace("{time}", lastCheck == 0 ? "-" : android.text.format.DateFormat.getTimeFormat(this).format(new Date(lastCheck)));
        PendingIntent open = PendingIntent.getActivity(this, NID, new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stop = PendingIntent.getService(this, 2, new Intent(this, MonitorService.class).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setColor(Color.parseColor("#297EBA"))
            .setContentTitle(strings.optString("monitorTitle", "Store monitor on"))
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(open)
            .addAction(0, strings.optString("monitorStop", "Stop"), stop)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }
}
