package org.mytonwallet.app_air.uiwidgets.configurations

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import io.mywallet.app_air.uiwidgets.configurations.WidgetsConfigurations
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

// WorkManager stores this class name with the scheduled work, so the class stays in the `org.mytonwallet` package
class WidgetUpdateWorker(private val applicationContext: Context, workerParams: WorkerParameters) :
    CoroutineWorker(applicationContext, workerParams) {

    override suspend fun doWork(): Result = try {
        suspendCoroutine { cont ->
            WidgetsConfigurations.reloadPriceWidgets(applicationContext) { widgetExists ->
                if (!widgetExists) {
                    WidgetsConfigurations.cancelWidgetUpdates(applicationContext)
                }
                cont.resume(Result.success())
            }
        }
    } catch (_: Exception) {
        Result.failure()
    }
}
