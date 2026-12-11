package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE

/**
 * What Futures allows in the user's region. Withdrawing stays open everywhere. The backend refuses
 * the rest with [refusalCode], so a value this build can't read only loses the explanation.
 */
enum class PerpsRegionAccess(val value: String, val refusalCode: String?) {
    AVAILABLE("available", null),

    /** Closing and reducing positions and withdrawing */
    CLOSE_ONLY("close_only", "PerpsRegionCloseOnly"),

    /** Withdrawing only */
    RESTRICTED("restricted", "PerpsRegionRestricted");

    /** Opening, adding to a position, changing leverage and depositing */
    val allowsEntry get() = this == AVAILABLE

    val allowsClose get() = this != RESTRICTED

    /** The SDK returns a separate quote kind for a leverage change, and refuses combining it with a reduction. */
    fun tradeRefusalCode(kind: String): String? {
        val isExit = kind == PERPS_QUOTE_CLOSE || kind == PERPS_QUOTE_REDUCE
        val isAllowed = if (isExit) allowsClose else allowsEntry
        return if (isAllowed) null else refusalCode
    }

    companion object {
        fun fromValue(value: String?): PerpsRegionAccess =
            entries.firstOrNull { it.value == value } ?: AVAILABLE
    }
}
