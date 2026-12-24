package com.netflex.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class NetflexNotificationReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        String action = intent != null ? intent.getAction() : "";
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            NetflexNotificationHelper.schedulePeriodicCheck(context);
        }
        NetflexNotificationHelper.checkRemoteStatusAsync(context, null);
    }
}
