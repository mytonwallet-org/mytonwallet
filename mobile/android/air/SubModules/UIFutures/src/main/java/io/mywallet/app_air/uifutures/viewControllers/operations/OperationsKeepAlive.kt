package io.mywallet.app_air.uifutures.viewControllers.operations

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.stores.OperationsStore

/**
 * Keeps the app running while an operation continues on its own, such as a deposit on its way before its buy, and
 * shows it in an ongoing notification. Android freezes an app soon after it leaves the screen, and a foreground
 * service is what lets the SDK's runner carry on. It starts while the app is on screen, when the operation does,
 * since Android refuses to start one from the background.
 */
object OperationsKeepAlive : WalletCore.EventObserver {
    private const val CHANNEL_ID = "operations"
    internal const val NOTIFICATION_ID = 2_401

    private var context: Context? = null
    private var isRunning = false

    /** Follows the operations from now on, registering anew since `WalletCore.destroyBridge` drops observers */
    fun start(context: Context) {
        this.context = context.applicationContext
        WalletCore.unregisterObserver(this)
        WalletCore.registerObserver(this)
        update()
    }

    /** Android may stop the service on its own; the next update while the app is on screen starts it again */
    internal fun onServiceStopped() {
        isRunning = false
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.OperationsUpdated,
            WalletEvent.AddonsChanged,
            WalletEvent.FuturesAvailabilityChanged,
            WalletEvent.AppForeground -> update()

            else -> {}
        }
    }

    // The newest operation that continues by itself and that the app shows, across every account
    private fun unattended(): MApiOperation? = OperationsStore.allOperations()
        .filter { it.canContinueUnattended && OperationDisplayAdapter.make(it) != null }
        .maxByOrNull { it.createdAt }

    private fun update() {
        val context = context ?: return
        val operation = unattended()
        val intent = Intent(context, OperationsService::class.java)
        when {
            operation == null && isRunning -> {
                isRunning = false
                context.stopService(intent)
            }

            operation != null && !isRunning -> try {
                ContextCompat.startForegroundService(context, intent)
                isRunning = true
            } catch (e: Exception) {
                // Refused in the background; the next time the app is on screen tries again
                Logger.w(Logger.LogTag.ACCOUNT, "operations service: ${e.message}")
            }

            operation != null -> notify(context, makeNotification(context, operation))
        }
    }

    @SuppressLint("MissingPermission")
    private fun notify(context: Context, notification: Notification) {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return
        try {
            manager.notify(NOTIFICATION_ID, notification)
        } catch (_: SecurityException) {
        }
    }

    internal fun makeNotification(context: Context): Notification =
        makeNotification(context, unattended())

    private fun makeNotification(context: Context, operation: MApiOperation?): Notification {
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(LocaleController.getString("In Progress"))
                .setShowBadge(false)
                .build()
        )
        val data = operation?.let(OperationDisplayAdapter::make)
        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(data?.title ?: LocaleController.getString("In Progress"))
            .setContentText(data?.let { listOf(it.status, it.subtitle).joinToString(" · ") })
            .setProgress(100, ((data?.progress ?: 0.0) * 100).toInt(), data == null)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openAppIntent(context))
            .build()
    }

    // The app's own notification icon, as push notifications use it
    private fun smallIcon(context: Context): Int = try {
        context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
            .metaData?.getInt("com.google.firebase.messaging.default_notification_icon")
            ?.takeIf { it != 0 }
    } catch (_: Exception) {
        null
    } ?: context.applicationInfo.icon

    private fun openAppIntent(context: Context): PendingIntent? {
        val intent = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            ?: return null
        return PendingIntent.getActivity(
            context,
            NOTIFICATION_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}

/** The foreground service [OperationsKeepAlive] runs while an operation continues by itself */
class OperationsService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            ServiceCompat.startForeground(
                this,
                OperationsKeepAlive.NOTIFICATION_ID,
                OperationsKeepAlive.makeNotification(this),
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                } else {
                    0
                }
            )
        } catch (e: Exception) {
            // A data sync that used up its time is refused until the app is on screen again
            Logger.w(Logger.LogTag.ACCOUNT, "operations service: ${e.message}")
            stopSelf()
        }
        return START_NOT_STICKY
    }

    // Android limits how long a data sync runs; past it, the operation waits for the app as before
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun onDestroy() {
        OperationsKeepAlive.onServiceStopped()
        super.onDestroy()
    }
}
