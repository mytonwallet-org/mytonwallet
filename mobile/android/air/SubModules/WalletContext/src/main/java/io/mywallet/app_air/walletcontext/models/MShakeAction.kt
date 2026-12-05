package io.mywallet.app_air.walletcontext.models

/** What a shake of the phone does: Security turns reporting on and off, the debug menu chooses among all three */
enum class MShakeAction(val value: String, val title: String) {
    REPORT_PROBLEM("report", "Report a Problem"),
    OPEN_DEBUG_MENU("debugMenu", "Open Debug Menu"),
    NONE("none", "Nothing");

    companion object {
        fun fromValue(value: String?): MShakeAction =
            entries.firstOrNull { it.value == value } ?: REPORT_PROBLEM
    }
}
