package io.mywallet.app_air.airasframework;

import android.app.Application;

import io.mywallet.app_air.airasframework.airLauncher.AirLauncher;
import io.mywallet.app_air.walletcore.pushNotifications.AirPushNotifications;

public abstract class MWApplicationBase extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        AirPushNotifications.disableNotificationDelegation(this);
        AirLauncher.scheduleWidgetUpdates(getApplicationContext());
    }
}
