package io.mywallet.app_air.walletcore.models

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Test

class MintCountdownTest {
    @Test
    fun timeLeftIsSplitIntoYearsMonthsDaysAndTimeOfDay() {
        val expectedByNowAndStart = mapOf(
            ("2026-12-17T15:00:00Z" to "2027-01-17T15:00:00Z") to
                MintCountdown(years = 0, months = 1, days = 0, hours = 0, minutes = 0, seconds = 0),
            ("2026-12-17T15:00:00Z" to "2028-02-20T18:04:05Z") to
                MintCountdown(years = 1, months = 2, days = 3, hours = 3, minutes = 4, seconds = 5),
            ("2026-12-17T00:00:00Z" to "2027-12-22T00:00:00Z") to
                MintCountdown(years = 1, months = 0, days = 5, hours = 0, minutes = 0, seconds = 0),
            // 77 hours
            ("2027-01-01T00:00:00Z" to "2027-01-04T05:00:00Z") to
                MintCountdown(years = 0, months = 0, days = 3, hours = 5, minutes = 0, seconds = 0),
            ("2027-01-01T00:00:00Z" to "2027-01-01T01:01:01Z") to
                MintCountdown(years = 0, months = 0, days = 0, hours = 1, minutes = 1, seconds = 1)
        )
        assertCountdowns(expectedByNowAndStart)
    }

    @Test
    fun monthFromALongerMonthEndsOnTheLastDayOfAShorterOne() {
        val expectedByNowAndStart = mapOf(
            ("2027-01-31T00:00:00Z" to "2027-03-01T00:00:00Z") to
                MintCountdown(years = 0, months = 1, days = 1, hours = 0, minutes = 0, seconds = 0),
            ("2027-01-31T00:00:00Z" to "2027-02-28T00:00:00Z") to
                MintCountdown(years = 0, months = 1, days = 0, hours = 0, minutes = 0, seconds = 0),
            ("2028-02-29T00:00:00Z" to "2029-02-28T00:00:00Z") to
                MintCountdown(years = 1, months = 0, days = 0, hours = 0, minutes = 0, seconds = 0)
        )
        assertCountdowns(expectedByNowAndStart)
    }

    @Test
    fun partOfASecondLeftCountsAsAWholeSecondAndAPassedStartIsZero() {
        val expectedByNowAndStart = mapOf(
            ("2027-01-01T00:00:00.800Z" to "2027-01-01T00:01:00Z") to
                MintCountdown(years = 0, months = 0, days = 0, hours = 0, minutes = 1, seconds = 0),
            ("2027-01-02T00:00:00Z" to "2027-01-01T00:00:00Z") to
                MintCountdown(years = 0, months = 0, days = 0, hours = 0, minutes = 0, seconds = 0)
        )
        assertCountdowns(expectedByNowAndStart)
    }

    private fun assertCountdowns(expectedByNowAndStart: Map<Pair<String, String>, MintCountdown>) {
        for ((nowAndStart, expected) in expectedByNowAndStart) {
            val (now, startsAt) = nowAndStart
            assertEquals(
                "$now until $startsAt",
                expected,
                MintCountdown.between(
                    Instant.parse(now).toEpochMilli(),
                    Instant.parse(startsAt).toEpochMilli()
                )
            )
        }
    }
}
