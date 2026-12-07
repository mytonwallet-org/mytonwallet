package io.mywallet.app_air.airasframework.airLauncher;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import android.view.ViewGroup;

import io.mywallet.app_air.walletcontext.DeeplinkOpenSource;
import io.mywallet.app_air.walletcore.AttributionDeeplink;
import io.mywallet.app_air.walletcore.ReferrerSanitizerKt;
import io.mywallet.app_air.airasframework.AirAsFrameworkApplication;
import io.mywallet.app_air.airasframework.MainWindow;
import io.mywallet.app_air.airasframework.WidgetConfigurationWindow;
import io.mywallet.app_air.airasframework.splash.SplashVC;
import io.mywallet.app_air.uiwidgets.configurations.WidgetsConfigurations;
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder;
import io.mywallet.app_air.walletcore.deeplink.Deeplink;
import io.mywallet.app_air.walletcore.deeplink.DeeplinkNavigator;
import io.mywallet.app_air.walletcore.deeplink.DeeplinkParser;
import io.mywallet.app_air.walletcore.deeplink.LaunchSender;

abstract class PendingTask {
    private PendingTask() {
    }

    public static final class ToAir extends PendingTask {
        public ToAir() {
        }
    }

    public static final class ToWidgetConfigurations extends PendingTask {
        private final int requestCode;
        private final int appWidgetId;

        public ToWidgetConfigurations(int requestCode, int appWidgetId) {
            this.requestCode = requestCode;
            this.appWidgetId = appWidgetId;
        }

        public int getRequestCode() {
            return requestCode;
        }

        public int getAppWidgetId() {
            return appWidgetId;
        }
    }
}

public class AirLauncher {
    private static AirLauncher airLauncher;
    private final Context applicationContext;
    PendingTask pendingAirTask;
    private Activity pendingTaskActivity;
    private boolean isOnTheAir = false;
    private CapacitorGlobalStorageProvider capacitorGlobalStorageProvider;
    private boolean storageProviderReady = false;

    public AirLauncher(Activity currentActivity) {
        this.applicationContext = currentActivity.getApplicationContext();
        ApplicationContextHolder.INSTANCE.update(applicationContext);
        try {
            System.loadLibrary("native-utils");
        } catch (Throwable ignored) {
        }
        initGlobalStorageProvider(currentActivity);
    }

    public static AirLauncher getInstance() {
        return airLauncher;
    }

    public static void setInstance(AirLauncher instance) {
        airLauncher = instance;
    }

    public static void scheduleWidgetUpdates(Context applicationContext) {
        WidgetsConfigurations.INSTANCE.scheduleWidgetUpdates(applicationContext);
    }

    private void initGlobalStorageProvider(Activity hostActivity) {
        Log.i("MWAirApplication", "Initializing CapacitorGlobalStorageProvider");

        capacitorGlobalStorageProvider = new CapacitorGlobalStorageProvider(applicationContext, success -> {
            Log.i("MWAirApplication", "CapacitorGlobalStorageProvider Initialized");
            storageProviderReady = true;
            AirAsFrameworkApplication.Companion.onCreate(
                applicationContext,
                capacitorGlobalStorageProvider,
                // The bridge will be moved to MainWindow's view after it has been presented.
                (ViewGroup) hostActivity.getWindow().getDecorView().getRootView()
            );
            if (pendingAirTask != null) {
                Activity activity = pendingTaskActivity;
                if (pendingAirTask instanceof PendingTask.ToAir) {
                    soarIntoAir(activity);
                } else if (pendingAirTask instanceof PendingTask.ToWidgetConfigurations) {
                    PendingTask.ToWidgetConfigurations task = (PendingTask.ToWidgetConfigurations) pendingAirTask;
                    presentWidgetConfiguration(activity, task.getRequestCode(), task.getAppWidgetId());
                }
                pendingAirTask = null;
                pendingTaskActivity = null;
            }
        });
    }

    public boolean getIsOnTheAir() {
        return isOnTheAir;
    }

    public void soarIntoAir(Activity currentActivity) {
        if (isOnTheAir)
            return;

        if (!storageProviderReady) {
            pendingAirTask = new PendingTask.ToAir();
            pendingTaskActivity = currentActivity;
            return;
        }
        pendingAirTask = null;

        isOnTheAir = true;

        Log.i("MWAirApplication", "CapacitorGlobalStorageProvider Ready — Opening Air");
        openAir(currentActivity);
    }

    public void presentWidgetConfiguration(Activity currentActivity, int requestCode, int appWidgetId) {
        if (!storageProviderReady) {
            pendingAirTask = new PendingTask.ToWidgetConfigurations(requestCode, appWidgetId);
            pendingTaskActivity = currentActivity;
            return;
        }

        Intent intent = new Intent(currentActivity, WidgetConfigurationWindow.class);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        intent.addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION);
        currentActivity.startActivityForResult(intent, requestCode);
    }

    private void openAir(Activity currentActivity) {
        Intent intent = new Intent(currentActivity, MainWindow.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION);
        currentActivity.startActivity(intent);
        currentActivity.finish();
    }

    private void bringAirToFront(Activity currentActivity) {
        Intent intent = new Intent(currentActivity, MainWindow.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        currentActivity.startActivity(intent);
    }

    /**
     * Whether `handle` may admit the push notification extras of `activity.getIntent()`; see
     * `LaunchSender.isOwnPackage` for when to call it.
     */
    public static boolean isLaunchedByOwnPackage(Activity activity) {
        return LaunchSender.isOwnPackage(activity);
    }

    public boolean handle(Intent intent, boolean allowExtras) {
        return handle(null, intent, allowExtras);
    }

    public boolean handle(Activity currentActivity, Intent intent, boolean allowExtras) {
        AttributionDeeplink attribution = intent.getDataString() != null
            ? ReferrerSanitizerKt.splitAttributionDeeplink(intent.getDataString()) : null;
        Intent businessIntent = attribution != null
            ? new Intent(intent).setData(android.net.Uri.parse(attribution.getUrl())) : intent;
        Deeplink deeplink = attribution != null && attribution.isGet()
            ? null : DeeplinkParser.Companion.parse(businessIntent, allowExtras);
        if (attribution != null) {
            Deeplink dataDeeplink = businessIntent.getData() != null
                ? DeeplinkParser.Companion.parse(businessIntent.getData()) : null;
            attribution.captureIfAdmitted(applicationContext, dataDeeplink, DeeplinkOpenSource.OS_EXTERNAL);
            if (attribution.isGet()) {
                if (isOnTheAir && currentActivity != null) bringAirToFront(currentActivity);
                return true;
            }
        }
        if (deeplink == null)
            return false;
        DeeplinkNavigator deeplinkNavigator = SplashVC.Companion.getSharedInstance();
        if (deeplinkNavigator != null) {
            deeplinkNavigator.handle(deeplink);
        } else {
            SplashVC.Companion.setPendingDeeplink(deeplink);
        }
        if (isOnTheAir && currentActivity != null) {
            // clear any activities stacked above Air in the same task
            // so after handling a deeplink user returns to Air immediately
            bringAirToFront(currentActivity);
        }
        return true;
    }

}
