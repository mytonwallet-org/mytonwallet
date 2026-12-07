package io.mywallet.app_air.uiagent.viewControllers.news

import android.content.Context
import android.text.format.DateFormat
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.formatAgentChatTime
import io.mywallet.app_air.uiagent.viewControllers.threadList.AgentThreadDateFormatting
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * A discussion post's time: today the time, this year the day and time, earlier with the year;
 * short months go as in the chat list, as "20 ноя"
 */
internal fun formatAgentNewsPostTime(context: Context, date: Date, now: Date = Date()): String {
    val time = formatAgentChatTime(context, date)
    val calendar = Calendar.getInstance().apply { this.time = date }
    val today = Calendar.getInstance().apply { this.time = now }
    val isSameYear = calendar.get(Calendar.YEAR) == today.get(Calendar.YEAR)
    val isToday = isSameYear &&
        calendar.get(Calendar.DAY_OF_YEAR) == today.get(Calendar.DAY_OF_YEAR)
    if (isToday) return time
    return "${formatAgentNewsDay(date, withYear = !isSameYear)}, $time"
}

/** A day with a short month, as "20 ноя", and with the year if [withYear] */
internal fun formatAgentNewsDay(date: Date, withYear: Boolean): String {
    val locale = Locale.forLanguageTag(LocaleController.activeLanguage.langCode)
    val skeleton = if (withYear) "yMMMd" else "MMMd"
    val pattern = AgentThreadDateFormatting.removeYearSuffix(
        DateFormat.getBestDateTimePattern(locale, skeleton)
    )
    return AgentThreadDateFormatting.makeShortMonthFormat(pattern, locale).format(date)
}
