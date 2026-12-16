package io.mywallet.app_air.uicomponents.quantumOrb

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class QuantumOrbQualityTest {
    private var now = 1_000_000L

    @Before
    fun forgetDevice() = QuantumOrbQuality.forgetDevice()

    private fun start(): QuantumOrbQuality {
        val quality = QuantumOrbQuality { now }
        quality.feed(0f, 0.4f)
        return quality
    }

    private fun startFast(): QuantumOrbQuality {
        val quality = start()
        repeat(5) { quality.onFrame(FRAME) }
        return quality
    }

    private fun QuantumOrbQuality.feed(vararg frames: Float) = frames.forEach { onFrame(it) }

    private fun QuantumOrbQuality.windows(elapsed: Float, count: Int, skipped: Int = 0) {
        repeat(skipped) { onFrame(elapsed) }
        repeat(count) {
            var frames = 0
            var seconds = 0f
            while (frames < 4 || seconds < 1f) {
                onFrame(elapsed)
                frames++
                seconds += elapsed
            }
        }
    }

    @Test
    fun aFastPhoneStartsAtTheLowestResolutionAndTakesTheFullOneAfterFourFrames() {
        val quality = start()
        quality.feed(FRAME, FRAME, FRAME)
        assertEquals(0.5f, quality.value, 0f)
        quality.onFrame(FRAME)
        assertEquals(1f, quality.value, 0f)
        assertFalse(quality.isStill)
    }

    @Test
    fun framesOfAWeakPhoneAtTheLowestResolutionTurnTheOrbStillOnTheEighthFrame() {
        val quality = start()
        repeat(7) { quality.onFrame(WEAK_PHONE_FRAME) }
        assertFalse(quality.isStill)
        quality.onFrame(WEAK_PHONE_FRAME)
        assertTrue(quality.isStill)
        assertEquals(0.5f, quality.value, 0f)
    }

    @Test
    fun twentyFramesPerSecondAtTheLowestResolutionTurnTheOrbStill() {
        val quality = start()
        repeat(8) { quality.onFrame(0.05f) }
        assertTrue(quality.isStill)
    }

    @Test
    fun threeFirstFramesOverAQuarterOfASecondTurnTheOrbStill() {
        val quality = start()
        quality.feed(0.6f, FRAME, 0.6f)
        assertFalse(quality.isStill)
        quality.onFrame(0.6f)
        assertTrue(quality.isStill)
    }

    @Test
    fun oneSlowGroupOfFirstFramesIsTakenForTheOpeningOfTheScreen() {
        val quality = start()
        repeat(4) { quality.onFrame(0.1f) }
        repeat(4) { quality.onFrame(FRAME) }
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun aPhoneHeldAtThirtyFramesPerSecondReachesTheFullResolutionAndStaysThere() {
        val quality = start()
        repeat(4) { quality.onFrame(HALF_RATE_FRAME) }
        repeat(4) { quality.windows(HALF_RATE_FRAME, 2, 1) }
        assertEquals(1f, quality.value, 0f)
        repeat(6) {
            quality.windows(HALF_RATE_FRAME, 1)
            assertEquals(1f, quality.value, 0f)
        }
    }

    @Test
    fun oneStallOnAFastPhoneChangesNothing() {
        val quality = startFast()
        quality.feed(FRAME, FRAME, 0.9f)
        quality.windows(FRAME, 2)
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun twoSlowSecondsLowerTheResolutionToWhatTheFramesNeed() {
        val quality = startFast()
        quality.windows(0.045f, 1)
        assertEquals(1f, quality.value, 0f)
        quality.windows(0.045f, 1)
        assertEquals(0.7303f, quality.value, 0.001f)
    }

    @Test
    fun aStepWithoutGainIsUndoneAndNoOtherIsTaken() {
        val quality = startFast()
        quality.windows(HALF_RATE_FRAME, 2)
        assertEquals(0.8f, quality.value, 0.001f)
        quality.windows(HALF_RATE_FRAME, 1, 1)
        assertEquals(1f, quality.value, 0f)
        quality.windows(HALF_RATE_FRAME, 3, 1)
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun aStalledSecondDropsToTheLowestResolutionAndTheNextOneTurnsTheOrbStill() {
        val quality = startFast()
        quality.windows(0.1f, 1)
        assertEquals(0.5f, quality.value, 0f)
        assertFalse(quality.isStill)
        quality.windows(0.1f, 1, 1)
        assertTrue(quality.isStill)
    }

    @Test
    fun theFullResolutionComesBackOnceFramesAreFastAgain() {
        val quality = startFast()
        quality.windows(0.1f, 1)
        quality.windows(FRAME, 2, 1)
        assertEquals(0.7071f, quality.value, 0.001f)
        quality.windows(FRAME, 8)
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun twoLongFramesAmongFastFirstOnesAreTheOpeningOfTheScreen() {
        val quality = start()
        quality.feed(FRAME, 0.4f, FRAME, 0.4f, FRAME, FRAME, FRAME, FRAME)
        assertFalse(quality.isStill)
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun theResolutionSettlesUnderTheOneThatStallsInsteadOfGoingBackToIt() {
        val quality = startFast()
        var highestAfterDrop = 0f
        var hasDropped = false
        repeat(4000) {
            // A frame costs its share of the pixels: 60 ms at the full resolution, 15 ms at half of it
            quality.onFrame(0.06f * quality.value * quality.value)
            if (quality.value == 0.5f) hasDropped = true
            if (hasDropped) highestAfterDrop = maxOf(highestAfterDrop, quality.value)
        }
        assertFalse(quality.isStill)
        assertTrue(highestAfterDrop < 0.75f)
        assertTrue(quality.value > 0.55f && quality.value < 0.66f)
    }

    @Test
    fun framesFromBeforeAPauseAreNotCountedAfterIt() {
        val quality = startFast()
        quality.windows(0.03f, 1)
        quality.restart()
        quality.windows(0.03f, 1, 1)
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun theSecondLongFrameAfterAFastStartDropsToTheLowestResolutionAndThreeMoreTurnTheOrbStill() {
        val quality = startFast()
        quality.onFrame(0.5f)
        assertEquals(1f, quality.value, 0f)
        quality.onFrame(0.5f)
        assertEquals(0.5f, quality.value, 0f)
        quality.feed(0.5f, 0.5f, 0.5f)
        assertFalse(quality.isStill)
        quality.onFrame(0.5f)
        assertTrue(quality.isStill)
    }

    @Test
    fun longFramesWithAShortOneBetweenThemAreOneStall() {
        val quality = startFast()
        quality.feed(0.9f, 0.1f, 0.9f)
        assertEquals(0.5f, quality.value, 0f)
    }

    @Test
    fun theResolutionIsLoweredAfterAPauseThatCameDuringARaise() {
        val quality = start()
        repeat(4) { quality.onFrame(HALF_RATE_FRAME) }
        quality.windows(FRAME, 1)
        assertEquals(1f, quality.value, 0f)
        quality.restart()
        quality.windows(HALF_RATE_FRAME, 2, 1)
        assertTrue(quality.value < 1f)
    }

    @Test
    fun oneSlowFrameInEachGroupOfFastFirstOnesIsTheOpeningOfTheScreen() {
        val quality = start()
        quality.feed(0.15f, FRAME, FRAME, FRAME, 0.15f, FRAME, FRAME, FRAME)
        assertFalse(quality.isStill)
        assertEquals(1f, quality.value, 0f)
    }

    @Test
    fun theNextOrbsStayStillForTenMinutesAfterOneWasGivenUp() {
        start().feed(0.3f, 0.3f, 0.3f)
        assertTrue(QuantumOrbQuality { now }.isStill)
        now += 600_000L
        assertFalse(QuantumOrbQuality { now }.isStill)
    }

    private companion object {
        const val FRAME = 0.016f
        const val HALF_RATE_FRAME = 0.033f
        const val WEAK_PHONE_FRAME = 0.14f
    }
}
