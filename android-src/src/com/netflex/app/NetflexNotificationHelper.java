package com.netflex.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.AlertDialog;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

public final class NetflexNotificationHelper {

    public static final String CHANNEL_ID = "netflex_updates";
    public static final String ACTION_CHECK = "com.netflex.app.ACTION_CHECK_NOTIFICATIONS";
    private static final String PREFS_NAME = "netflex_meta";
    private static final String KEY_LAST_NOTIF_ID = "last_seen_push_notif_id_v1";
    private static final String STATUS_API_URL =
        (BuildConfig.STATUS_API_URL != null && !BuildConfig.STATUS_API_URL.trim().isEmpty())
            ? BuildConfig.STATUS_API_URL.trim()
            : "https://ais-pre-e555zdiile66ph4kp6j4eg-297340517305.asia-southeast1.run.app/api/app/status";
    private static final String DEFAULT_DOWNLOAD_URL =
        "https://netflexappq.blogspot.com/?m=1";

    private NetflexNotificationHelper() {}

    public static void ensureChannel(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
            if (existing != null) return;
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Netflex Updates & Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            ch.setDescription("App updates, new releases, and announcements from Netflex");
            ch.enableVibration(true);
            nm.createNotificationChannel(ch);
        } catch (Throwable ignored) {}
    }

    public static boolean hasPermission(Context context) {
        if (context == null) return false;
        if (Build.VERSION.SDK_INT >= 33) {
            return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    public static String getInstalledVersionName(Context context) {
        try {
            String name = context.getPackageManager()
                .getPackageInfo(context.getPackageName(), 0).versionName;
            if (name != null && !name.trim().isEmpty()) {
                return name.trim();
            }
        } catch (Throwable ignored) {}
        return "3.0.0";
    }

    public static String sanitizeActionUrl(String rawUrl) {
        if (rawUrl == null) return "";
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty()) return "";
        String lower = trimmed.toLowerCase();
        if (lower.startsWith("https://") || lower.startsWith("http://") || lower.startsWith("tg:")) {
            return trimmed;
        }
        return "";
    }

    public static int compareSemver(String a, String b) {
        int[] pa = parseSemver(a);
        int[] pb = parseSemver(b);
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int va = i < pa.length ? pa[i] : 0;
            int vb = i < pb.length ? pb[i] : 0;
            if (va != vb) return va - vb;
        }
        return 0;
    }

    private static int[] parseSemver(String raw) {
        int[] out = new int[] { 0, 0, 0 };
        if (raw == null) return out;
        String clean = raw.trim().replaceFirst("(?i)^v", "");
        int dash = clean.indexOf('-');
        if (dash >= 0) clean = clean.substring(0, dash);
        String[] parts = clean.split("\\.");
        for (int i = 0; i < Math.min(3, parts.length); i++) {
            try {
                out[i] = Integer.parseInt(parts[i].replaceAll("[^0-9]", ""));
            } catch (Throwable ignored) {
                out[i] = 0;
            }
        }
        return out;
    }

    public static boolean showSystemNotification(
        Context context,
        String id,
        String title,
        String message,
        String rawUrl
    ) {
        if (context == null || !hasPermission(context)) return false;
        String safeId = (id != null && !id.trim().isEmpty()) ? id.trim() : "";
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!safeId.isEmpty()) {
            String prev = prefs.getString(KEY_LAST_NOTIF_ID, "");
            if (safeId.equals(prev)) {
                return false;
            }
            prefs.edit().putString(KEY_LAST_NOTIF_ID, safeId).apply();
        }

        ensureChannel(context);

        String safeTitle = (title != null && !title.trim().isEmpty())
            ? title.trim()
            : "Netflex Update";
        String safeMessage = message != null ? message.trim() : "";
        String safeUrl = sanitizeActionUrl(rawUrl);

        Intent tapIntent;
        if (!safeUrl.isEmpty()) {
            tapIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
        } else {
            tapIntent = new Intent(context, MainActivity.class);
            tapIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        }
        tapIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            safeId.isEmpty() ? 7001 : (safeId.hashCode() & 0x7fffffff),
            tapIntent,
            piFlags
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(safeTitle)
            .setContentText(safeMessage)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeMessage))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        try {
            int notifNum = safeId.isEmpty()
                ? (int) (System.currentTimeMillis() & 0x7fffffff)
                : (safeId.hashCode() & 0x7fffffff);
            NotificationManagerCompat.from(context).notify(notifNum, builder.build());
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static void schedulePeriodicCheck(Context context) {
        if (context == null) return;
        try {
            AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            Intent intent = new Intent(context, NetflexNotificationReceiver.class);
            intent.setAction(ACTION_CHECK);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(context, 7099, intent, flags);
            long intervalMs = 15L * 60L * 1000L; // every 15 minutes
            am.setInexactRepeating(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + 60_000L,
                intervalMs,
                pi
            );
        } catch (Throwable ignored) {}
    }

    private static java.lang.ref.WeakReference<AlertDialog> activeUpdateDialog =
        new java.lang.ref.WeakReference<>(null);

    public static void checkRemoteStatusAsync(final Context appContext, final Activity activityOrNull) {
        if (appContext == null) return;
        final Context ctx = appContext.getApplicationContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(STATUS_API_URL + "?t=" + System.currentTimeMillis());
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(8000);
                    conn.setUseCaches(false);
                    if (conn.getResponseCode() != 200) return;

                    BufferedReader reader = new BufferedReader(
                        new InputStreamReader(conn.getInputStream(), "UTF-8")
                    );
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line);
                    }
                    reader.close();

                    JSONObject root = new JSONObject(sb.toString());

                    // 1. Show real Android phone notification if admin broadcasted a new one
                    if (root.has("pushNotification") && !root.isNull("pushNotification")) {
                        JSONObject pn = root.optJSONObject("pushNotification");
                        if (pn != null) {
                            String id = pn.optString("id", "");
                            String title = pn.optString("title", "Netflex Update");
                            String msg = pn.optString("message", "");
                            String link = pn.optString("url", "");
                            if (!id.isEmpty()) {
                                showSystemNotification(ctx, id, title, msg, link);
                            }
                        }
                    }

                    // 2. Native Update Required lock for older APKs (works even if WebView cache is old)
                    if (activityOrNull != null && !activityOrNull.isFinishing()) {
                        JSONObject up = root.optJSONObject("updatePopup");
                        if (up != null && up.optBoolean("enabled", false)) {
                            String installed = getInstalledVersionName(ctx);
                            String latestVer = up.optString("version", installed);
                            String minVer = up.optString("minVersion", "").trim();
                            boolean force = up.optBoolean("forceUpdate", false);
                            boolean belowMin = !minVer.isEmpty() && compareSemver(installed, minVer) < 0;
                            boolean belowLatestForce = force && compareSemver(installed, latestVer) < 0;
                            if (belowMin || belowLatestForce) {
                                final String dlgTitle = up.optString("title", "Update Required");
                                final String dlgMsg = up.optString(
                                    "message",
                                    "This older version of Netflex is no longer supported. Please download the latest APK to continue."
                                );
                                String rawDl = sanitizeActionUrl(up.optString("downloadUrl", ""));
                                final String dlUrl = rawDl.isEmpty() ? DEFAULT_DOWNLOAD_URL : rawDl;
                                activityOrNull.runOnUiThread(new Runnable() {
                                    @Override
                                    public void run() {
                                        if (activityOrNull.isFinishing()) return;
                                        try {
                                            AlertDialog existing = activeUpdateDialog.get();
                                            if (existing != null && existing.isShowing()) {
                                                return;
                                            }
                                            final AlertDialog dlg = new AlertDialog.Builder(activityOrNull)
                                                .setTitle(dlgTitle)
                                                .setMessage(dlgMsg)
                                                .setCancelable(false)
                                                .setPositiveButton("Update Now", null)
                                                .create();
                                            dlg.setCanceledOnTouchOutside(false);
                                            activeUpdateDialog = new java.lang.ref.WeakReference<>(dlg);
                                            dlg.show();
                                            dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(
                                                new android.view.View.OnClickListener() {
                                                    @Override
                                                    public void onClick(android.view.View v) {
                                                        try {
                                                            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(dlUrl));
                                                            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                                            activityOrNull.startActivity(i);
                                                        } catch (Throwable ignored) {}
                                                    }
                                                }
                                            );
                                        } catch (Throwable ignored) {}
                                    }
                                });
                            }
                        }
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) {
                        try { conn.disconnect(); } catch (Throwable ignored) {}
                    }
                }
            }
        }).start();
    }
}
