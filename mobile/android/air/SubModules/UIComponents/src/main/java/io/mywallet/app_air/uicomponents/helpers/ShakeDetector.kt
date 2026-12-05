package io.mywallet.app_air.uicomponents.helpers

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.SystemClock
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MShakeAction
import kotlin.math.sqrt

object ShakeDetector {
    var onShake: (() -> Unit)? = null

    /** Whether a shake set to the action does something now, as the app decides; the detector listens only then */
    var handles: (MShakeAction) -> Boolean = { it != MShakeAction.NONE }

    private var sensorManager: SensorManager? = null
    private var accelerometer: Sensor? = null
    private var isListening = false
    private var appPaused = false

    private const val SHAKE_THRESHOLD_GRAVITY = 2.7f

    // A shake swings the phone back and forth: a drop or a knock jolts it once. A jolt is the force rising past the
    // threshold, so the samples of one long impact count once, and the ringing right after an impact doesn't count
    private const val SHAKE_JOLT_COUNT = 3
    private const val SHAKE_WINDOW_MS = 1000L
    private const val MIN_JOLT_INTERVAL_MS = 150L
    private const val MIN_INTERVAL_MS = 1000L

    private var isAboveThreshold = false
    private var lastShakeTime = 0L
    private val joltTimes = ArrayDeque<Long>()

    private val sensorListener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent?) {
            event ?: return
            val x = event.values[0]
            val y = event.values[1]
            val z = event.values[2]
            val gForce = sqrt(x * x + y * y + z * z) / SensorManager.GRAVITY_EARTH
            val wasAboveThreshold = isAboveThreshold
            isAboveThreshold = gForce >= SHAKE_THRESHOLD_GRAVITY
            if (!isAboveThreshold || wasAboveThreshold) return
            val now = SystemClock.elapsedRealtime()
            if (now - lastShakeTime < MIN_INTERVAL_MS) return
            if (joltTimes.isNotEmpty() && now - joltTimes.last() < MIN_JOLT_INTERVAL_MS) return
            joltTimes.addLast(now)
            while (now - joltTimes.first() > SHAKE_WINDOW_MS) joltTimes.removeFirst()
            if (joltTimes.size < SHAKE_JOLT_COUNT) return
            joltTimes.clear()
            lastShakeTime = now
            onShake?.invoke()
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    fun onAppPause() {
        appPaused = true
        stop()
    }

    fun onAppResume() {
        appPaused = false
        refresh()
    }

    /** Stores what a shake does, and listens for shakes only while they do something */
    fun setAction(action: MShakeAction) {
        WGlobalStorage.setShakeAction(action)
        refresh()
    }

    /** Listens for shakes while they do something, and stops once they no longer can */
    fun refresh() {
        if (handles(WGlobalStorage.getShakeAction())) start() else stop()
    }

    private fun start() {
        if (appPaused || isListening || onShake == null) return
        val context = ApplicationContextHolder.applicationContext
        sensorManager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        accelerometer = sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        accelerometer?.let {
            sensorManager?.registerListener(sensorListener, it, SensorManager.SENSOR_DELAY_UI)
            isListening = true
        }
    }

    private fun stop() {
        joltTimes.clear()
        isAboveThreshold = false
        if (!isListening) return
        sensorManager?.unregisterListener(sensorListener)
        isListening = false
    }
}
