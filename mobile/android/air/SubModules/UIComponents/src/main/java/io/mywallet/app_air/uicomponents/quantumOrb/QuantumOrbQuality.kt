package io.mywallet.app_air.uicomponents.quantumOrb

import android.os.SystemClock
import androidx.annotation.VisibleForTesting
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** Picks the share of the full resolution the orb is drawn at from how long its frames take. */
internal class QuantumOrbQuality(private val now: () -> Long = SystemClock::elapsedRealtime) {
    // The first frames are drawn at the lowest resolution, so a weak device does not start with a full one
    var value = MIN
        private set

    /** The device cannot animate the orb even at the lowest resolution, so the orb stays a still picture. */
    @Volatile var isStill = now() < slowUntil
        private set

    private var isProbing = true
    private var skippedLeft = 1
    private var longProbeFrames = 0
    private var longRun = 0
    private var shortRun = 0
    private var probeStalls = 0
    private var frames = 0
    private var seconds = 0f
    private var longest = 0f
    private var forgiven = 0f
    private var calmWindows = 0
    private var slowWindows = 0
    private var raiseAfter = RAISE_AFTER
    private var raisedFrom = 0f
    private var meanBeforeRaises = 0f
    private var steppedFrom = 0f
    private var meanBeforeStep = 0f
    private var canStepDown = true
    private var failedAt = 0f

    /** [elapsed] is the time since the previous animated frame, in seconds, and 0 for the first one. */
    fun onFrame(elapsed: Float) {
        if (isStill || elapsed <= 0f) return
        // The interval after a start or a change of resolution holds work the next frames do not repeat
        if (skippedLeft > 0) {
            skippedLeft--
            return
        }
        if (isProbing && elapsed > LONG_FRAME) {
            longProbeFrames++
            if (longProbeFrames >= LONG_PROBE_FRAMES) {
                giveUp()
                return
            }
        }
        if (!isProbing && countLongRun(elapsed)) return
        frames++
        seconds += elapsed
        longest = max(longest, elapsed)
        if (frames < WINDOW_FRAMES) return
        if (isProbing) {
            judgeProbe(closeWindow())
        } else if (seconds >= (if (raisedFrom > 0) TRIAL else WINDOW)) {
            judge(closeWindow())
        }
    }

    // Long frames in a row are a stall that a whole window would take seconds to see
    private fun countLongRun(elapsed: Float): Boolean {
        if (elapsed <= LONG_FRAME) {
            if (++shortRun >= LONG_RUN_BREAK) longRun = 0
            return false
        }
        shortRun = 0
        longRun++
        if (value > MIN) {
            if (longRun < LONG_RUN_FRAMES) return false
            failedAt = value
            delayRaise()
            slowWindows = 0
            raisedFrom = 0f
            steppedFrom = 0f
            change(MIN)
            return true
        }
        if (longRun < LONG_PROBE_FRAMES) return false
        giveUp()
        return true
    }

    /** Measures anew after a pause: frames from before it say nothing about the ones after. */
    fun restart() {
        resetWindow()
        skippedLeft = max(skippedLeft, 1)
        longRun = 0
        shortRun = 0
        meanBeforeRaises = 0f
        raisedFrom = 0f
        steppedFrom = 0f
        slowWindows = 0
        calmWindows = 0
    }

    // A frame often pays for the one before it, so frames are judged by their mean over a window. One long
    // frame is a hiccup or a pause and is left out; long frames that keep coming back count in full.
    private fun closeWindow(): Float {
        var mean = seconds / frames
        if (isProbing) {
            // The first frames share the device with the opening of the screen, so the longest one is left out
            mean = (seconds - longest) / (frames - 1)
        } else if (longest <= LONG_FRAME) {
            forgiven = max(0f, forgiven - FORGIVEN_DECAY)
        } else if (forgiven < FORGIVEN_MAX) {
            forgiven++
            mean = (seconds - longest) / (frames - 1)
        }
        resetWindow()
        return mean
    }

    private fun judgeProbe(mean: Float) {
        if (mean > STALL_FRAME) {
            // The first frames share the device with the opening of the screen, so they are looked at twice
            if (++probeStalls >= PROBE_STALLS) giveUp()
            return
        }
        isProbing = false
        if (mean <= SLOW_FRAME) change(1f)
    }

    // Smooth frames come first: a stall at the lowest resolution ends the animation, anything less can be undone
    private fun judge(mean: Float) {
        val raised = raisedFrom
        val stepped = steppedFrom
        raisedFrom = 0f
        steppedFrom = 0f
        if (raised > 0) {
            // A higher resolution stays unless frames are slow at it and were faster below
            if (mean > SLOW_FRAME && GAIN * mean > meanBeforeRaises) {
                failedAt = value
                delayRaise()
                change(raised)
            } else {
                raiseAfter = RAISE_AFTER
                if (value >= failedAt) failedAt = 0f
                if (value == 1f) {
                    // Frames that are no faster at a lower resolution are not slow because of the resolution
                    if (mean > SLOW_FRAME) canStepDown = false
                    meanBeforeRaises = 0f
                }
            }
            return
        }
        if (mean > STALL_FRAME) {
            calmWindows = 0
            slowWindows = 0
            if (value > MIN) {
                failedAt = value
                delayRaise()
                change(MIN)
            } else {
                giveUp()
            }
            return
        }
        if (stepped > 0 && mean > GAIN * meanBeforeStep) {
            // A step that did not make frames faster is undone and never tried again
            canStepDown = false
            failedAt = 0f
            change(stepped)
            return
        }
        if (mean > SLOW_FRAME && canStepDown && value > MIN && meanBeforeRaises == 0f) {
            calmWindows = 0
            if (++slowWindows >= SLOW_WINDOWS) {
                slowWindows = 0
                delayRaise()
                steppedFrom = value
                failedAt = value
                meanBeforeStep = mean
                // The step aims at the resolution the frames need, since a frame costs at most its share of the pixels
                change(max(MIN, value * min(STEP, sqrt(SLOW_FRAME / mean))))
            }
            return
        }
        slowWindows = 0
        calmWindows++
        if (value < 1f && calmWindows >= raiseAfter) {
            calmWindows = 0
            val next = getRaised(mean)
            if (next < 1f && next < value * RAISE_MIN) return

            raisedFrom = value
            // A run of raises is held to the frames it started from, so it cannot creep up one small loss at a time
            if (meanBeforeRaises == 0f) meanBeforeRaises = mean
            change(next)
        }
    }

    // A raise stops halfway to the resolution that was too much, so the search closes in on the one that holds
    private fun getRaised(mean: Float): Float {
        val next = if (mean <= SLOW_FRAME) 1f else min(1f, value / STEP)
        if (failedAt <= value) return next

        val halfway = min(next, sqrt(value * failedAt))

        // Right under it, with fast frames, that resolution itself gets another try
        return if (halfway < value * RAISE_MIN && mean <= SLOW_FRAME) failedAt else halfway
    }

    private fun delayRaise() {
        calmWindows = 0
        meanBeforeRaises = 0f
        raiseAfter = min(raiseAfter * 2, RAISE_AFTER_MAX)
    }

    private fun change(next: Float) {
        longRun = 0
        value = next
        skippedLeft = 1
        resetWindow()
    }

    private fun resetWindow() {
        frames = 0
        seconds = 0f
        longest = 0f
    }

    private fun giveUp() {
        value = MIN
        isStill = true
        slowUntil = now() + VERDICT_HOLD
    }

    companion object {
        private const val MIN = 0.5f
        private const val STEP = 0.8f
        private const val GAIN = 0.9f
        private const val WINDOW = 1f
        private const val TRIAL = 0.25f
        private const val WINDOW_FRAMES = 4
        private const val SLOW_FRAME = 0.024f

        // Frame times are whole refreshes: 30 fps on a 60 Hz screen and 24 on a 120 Hz one pass, 20 fps does not
        private const val STALL_FRAME = 0.047f

        private const val LONG_FRAME = 0.25f
        private const val LONG_PROBE_FRAMES = 3
        private const val LONG_RUN_FRAMES = 2
        private const val LONG_RUN_BREAK = 2
        private const val PROBE_STALLS = 2
        private const val FORGIVEN_MAX = 2f
        private const val FORGIVEN_DECAY = 0.125f
        private const val SLOW_WINDOWS = 2
        private const val RAISE_AFTER = 1
        private const val RAISE_AFTER_MAX = 64
        private const val RAISE_MIN = 1.05f
        private const val VERDICT_HOLD = 600_000L

        // A device that failed an orb shows the next ones still, and is tried again after a while
        @Volatile private var slowUntil = 0L

        val isDeviceTooSlow: Boolean get() = SystemClock.elapsedRealtime() < slowUntil

        @VisibleForTesting
        fun forgetDevice() {
            slowUntil = 0
        }
    }
}
