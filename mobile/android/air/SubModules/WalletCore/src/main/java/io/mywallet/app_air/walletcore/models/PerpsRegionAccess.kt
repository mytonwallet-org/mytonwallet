package io.mywallet.app_air.walletcore.models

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

    companion object {
        fun fromValue(value: String?): PerpsRegionAccess =
            entries.firstOrNull { it.value == value } ?: AVAILABLE
    }
}
