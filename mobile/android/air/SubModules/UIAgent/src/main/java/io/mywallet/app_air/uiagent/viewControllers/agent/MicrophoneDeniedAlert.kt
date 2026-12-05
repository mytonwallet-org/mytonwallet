package io.mywallet.app_air.uiagent.viewControllers.agent

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

/** Asks for the microphone a recording needs; a denial shows [showMicrophoneDeniedAlert] */
internal suspend fun WViewController.requestMicrophonePermission(): Boolean {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
        PackageManager.PERMISSION_GRANTED
    ) {
        return true
    }
    val currentWindow = window ?: return false
    return suspendCancellableCoroutine { continuation ->
        currentWindow.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) {
                _,
                results
            ->
            val granted = results.firstOrNull() == PackageManager.PERMISSION_GRANTED
            // The request's own activity pauses the screen, which may cancel the recording before it learns this
            if (!granted && !isDestroyed && !isDisappeared) showMicrophoneDeniedAlert()
            if (continuation.isActive) continuation.resume(granted)
        }
    }
}

/** Dictation needs the microphone, which only the app's page in the device settings gives back once denied */
internal fun WViewController.showMicrophoneDeniedAlert() {
    showAlert(
        title = null,
        text = LocaleController.getString("\$agent_dictation_microphone_denied_device"),
        button = LocaleController.getString("Open Settings"),
        buttonPressed = { openAppSettings() },
        secondaryButton = LocaleController.getString("Cancel")
    )
}

private fun WViewController.openAppSettings() {
    val currentWindow = window ?: return
    try {
        currentWindow.startActivity(
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)
            )
        )
    } catch (_: ActivityNotFoundException) {
        try {
            currentWindow.startActivity(Intent(Settings.ACTION_SETTINGS))
        } catch (_: ActivityNotFoundException) {
        }
    }
}
