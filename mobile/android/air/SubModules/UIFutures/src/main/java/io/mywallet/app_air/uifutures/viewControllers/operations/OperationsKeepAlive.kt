package io.mywallet.app_air.uifutures.viewControllers.operations

import android.app.Notification
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.OPERATION_RUNNING
import io.mywallet.app_air.walletcore.stores.OperationsStore

/**
 * Keeps the app running while an operation the user started or resumed runs on its own, such as a deposit on its way
 * before its buy, and shows it in an ongoing notification. Android freezes an app soon after it leaves the screen, and
 * a user-initiated job is what lets the SDK's runner carry on. Google Play allows the job only for a transfer the user
 * asked for, and only for as long as it needs, so the job ends once the operation stops or waits, and an operation the
 * SDK resumes by itself gets none. It is scheduled while the app is on screen, when the operation starts, since Android
 * refuses one scheduled from the background. Android 13 and lower have no such job, so there an operation continues
 * only while the app runs, and the next time the app is on screen otherwise.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
object OperationsKeepAlive : WalletCore.EventObserver {
    private const val CHANNEL_ID = "operations"
    private const val NOTIFICATION_ID = 2_401

    // WorkManager numbers the jobs it schedules up from 0
    private const val JOB_ID = Int.MAX_VALUE

    private var context: Context? = null

    // The job while it runs in this process
    private var job: Pair<JobService, JobParameters>? = null

    // The operations the user started or resumed, until each stops running
    private val followedIds = mutableSetOf<String>()

    /** Follows the operations from now on, registering anew since `WalletCore.destroyBridge` drops observers */
    fun start(context: Context) {
        this.context = context.applicationContext
        WalletCore.unregisterObserver(this)
        WalletCore.registerObserver(this)
        update()
    }

    /** Keeps the app running while the stored operation runs, as the user has just started or resumed it */
    fun follow(operationId: String) {
        followedIds.add(operationId)
        update()
    }

    /** Shows the notification of the job, or returns `false` when this process has no operation for it to keep running */
    internal fun onJobStarted(service: JobService, params: JobParameters): Boolean {
        val context = context
        val operation = followed()
        // A process the job started itself runs no SDK, and neither does one whose SDK has gone
        if (context == null || !WalletCore.isBridgeReady || operation == null) return false
        job = service to params
        showNotification(context, operation)
        return true
    }

    internal fun onJobStopped() {
        job = null
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.OperationsUpdated -> {
                // The one a confirmation is starting is the user's from when the SDK stores it, before it sends anything
                for (operation in OperationsStore.allOperations()) {
                    if (OperationsPresentation.isStarting(operation)) followedIds.add(operation.id)
                }
                update()
            }

            WalletEvent.AddonsChanged,
            WalletEvent.FuturesAvailabilityChanged,
            WalletEvent.AppForeground -> update()

            // The operations stopped with the SDK, and the next SDK resumes them by itself
            WalletEvent.BridgeDestroyed -> {
                followedIds.clear()
                update()
            }

            else -> {}
        }
    }

    // The newest operation the user started or resumed that still runs and that the app shows, across every account
    private fun followed(): MApiOperation? = followedIds.mapNotNull(OperationsStore::operation)
        .filter { it.state == OPERATION_RUNNING && OperationDisplayAdapter.make(it) != null }
        .maxByOrNull { it.createdAt }

    private fun update() {
        // One that stopped running is no longer followed, even once the SDK resumes it by itself, as after a wait, and
        // neither is one the SDK deleted
        followedIds.removeAll { OperationsStore.operation(it)?.state != OPERATION_RUNNING }
        val context = context ?: return
        val operation = followed()
        val scheduler = context.getSystemService(JobScheduler::class.java)
        when {
            operation == null -> scheduler.cancel(JOB_ID)

            // Scheduling again would replace the job, stopping it if it runs; one left by an earlier process counts too
            scheduler.getPendingJob(JOB_ID) == null -> schedule(context, scheduler)

            else -> showNotification(context, operation)
        }
    }

    private fun schedule(context: Context, scheduler: JobScheduler) {
        val info = JobInfo.Builder(JOB_ID, ComponentName(context, OperationsJobService::class.java))
            .setUserInitiated(true)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build()
        val result = try {
            scheduler.schedule(info)
        } catch (e: Exception) {
            Logger.w(Logger.LogTag.ACCOUNT, "operations job: ${e.message}")
            return
        }
        if (result == JobScheduler.RESULT_SUCCESS) return
        // Refused in the background; the next time the app is on screen tries again
        Logger.w(Logger.LogTag.ACCOUNT, "operations job: refused")
    }

    // Posted through the job, so it stays the job's notification and goes away when the job ends
    private fun showNotification(context: Context, operation: MApiOperation) {
        val (service, params) = job ?: return
        service.setNotification(
            params,
            NOTIFICATION_ID,
            makeNotification(context, operation),
            JobService.JOB_END_NOTIFICATION_POLICY_REMOVE
        )
    }

    private fun makeNotification(context: Context, operation: MApiOperation): Notification {
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(LocaleController.getString("In Progress"))
                .setShowBadge(false)
                .build()
        )
        val data = OperationDisplayAdapter.make(operation)
        return NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(smallIcon(context))
            .setContentTitle(data?.title ?: LocaleController.getString("In Progress"))
            .setContentText(data?.let { listOf(it.status, it.subtitle).joinToString(" · ") })
            .setProgress(100, ((data?.progress ?: 0.0) * 100).toInt(), data == null)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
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

/** The user-initiated job [OperationsKeepAlive] runs while an operation continues by itself */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
class OperationsJobService : JobService() {
    override fun onStartJob(params: JobParameters) = OperationsKeepAlive.onJobStarted(this, params)

    // A job that lost the network runs again once it is back; after any other stop the operation waits for the app
    override fun onStopJob(params: JobParameters): Boolean {
        OperationsKeepAlive.onJobStopped()
        return params.stopReason == JobParameters.STOP_REASON_CONSTRAINT_CONNECTIVITY
    }
}
