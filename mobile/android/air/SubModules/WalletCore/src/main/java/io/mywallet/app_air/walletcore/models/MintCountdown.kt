package io.mywallet.app_air.walletcore.models

import java.util.Calendar
import java.util.GregorianCalendar
import java.util.TimeZone

/** The time left until a mint starts, split into calendar units of the Gregorian calendar in UTC */
data class MintCountdown(
    val years: Int,
    val months: Int,
    val days: Int,
    /** 0–23 */
    val hours: Int,
    val minutes: Int,
    val seconds: Int
) {
    /** Which units the countdown shows, from the largest unit that is not zero */
    enum class Stage { YEARS, MONTHS, DAYS, TIME }

    val stage: Stage
        get() = when {
            years > 0 -> Stage.YEARS
            months > 0 -> Stage.MONTHS
            days > 0 -> Stage.DAYS
            else -> Stage.TIME
        }

    companion object {
        private const val MILLIS_PER_SECOND = 1000L
        private const val SECONDS_PER_MINUTE = 60L
        private const val SECONDS_PER_HOUR = 3600L
        private const val SECONDS_PER_DAY = 86_400L
        private const val MONTHS_PER_YEAR = 12
        private val UTC = TimeZone.getTimeZone("UTC")

        /**
         * Rounds the time left up to whole seconds, then counts whole months from the moment that
         * many seconds before [startsAtMillis]. All units are zero once [startsAtMillis] has passed.
         */
        fun between(nowMillis: Long, startsAtMillis: Long): MintCountdown {
            val remainingSeconds =
                ((startsAtMillis - nowMillis + MILLIS_PER_SECOND - 1) / MILLIS_PER_SECOND)
                    .coerceAtLeast(0)
            val fromMillis = startsAtMillis - remainingSeconds * MILLIS_PER_SECOND
            var totalMonths = countCalendarMonths(fromMillis, startsAtMillis)
            while (addMonths(fromMillis, totalMonths) > startsAtMillis) {
                totalMonths--
            }
            val restSeconds =
                (startsAtMillis - addMonths(fromMillis, totalMonths)) / MILLIS_PER_SECOND
            return MintCountdown(
                years = totalMonths / MONTHS_PER_YEAR,
                months = totalMonths % MONTHS_PER_YEAR,
                days = (restSeconds / SECONDS_PER_DAY).toInt(),
                hours = (restSeconds % SECONDS_PER_DAY / SECONDS_PER_HOUR).toInt(),
                minutes = (restSeconds % SECONDS_PER_HOUR / SECONDS_PER_MINUTE).toInt(),
                seconds = (restSeconds % SECONDS_PER_MINUTE).toInt()
            )
        }

        private fun countCalendarMonths(fromMillis: Long, toMillis: Long): Int {
            val from = utcCalendar(fromMillis)
            val to = utcCalendar(toMillis)
            return MONTHS_PER_YEAR * (to.get(Calendar.YEAR) - from.get(Calendar.YEAR)) +
                to.get(Calendar.MONTH) - from.get(Calendar.MONTH)
        }

        // `Calendar.add` keeps the time of day and clamps the day to the last one of a shorter
        // month, so Jan 31 plus one month is Feb 28
        private fun addMonths(millis: Long, months: Int): Long =
            utcCalendar(millis).apply { add(Calendar.MONTH, months) }.timeInMillis

        // `Calendar.getInstance` gives a Buddhist or Japanese calendar in some locales
        private fun utcCalendar(millis: Long): Calendar =
            GregorianCalendar(UTC).apply { timeInMillis = millis }
    }
}
