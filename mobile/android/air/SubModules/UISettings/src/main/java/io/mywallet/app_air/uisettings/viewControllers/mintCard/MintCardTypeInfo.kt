package io.mywallet.app_air.uisettings.viewControllers.mintCard

import android.graphics.Color
import androidx.core.graphics.toColorInt
import io.mywallet.app_air.walletbasecontext.theme.DEFAULT_TINT_DARK
import io.mywallet.app_air.walletbasecontext.theme.DEFAULT_TINT_LIGHT
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager.isDark
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType

enum class MintCardTypeInfo(
    val type: ApiMwCardType,
    val tokenId: String,
    val displayNameKey: String
) {
    STANDARD(ApiMwCardType.STANDARD, "standard", "Standard Card"),
    SILVER(ApiMwCardType.SILVER, "silver", "Silver Card"),
    GOLD(ApiMwCardType.GOLD, "gold", "Gold Card"),
    PLATINUM(ApiMwCardType.PLATINUM, "platinum", "Platinum Card"),
    BLACK(ApiMwCardType.BLACK, "black", "Black Card");

    companion object {
        val ordered = listOf(STANDARD, SILVER, GOLD, PLATINUM, BLACK)

        fun accentColor(type: ApiMwCardType): Int = when (type) {
            ApiMwCardType.STANDARD -> if (isDark) DEFAULT_TINT_DARK else DEFAULT_TINT_LIGHT

            ApiMwCardType.SILVER -> "#929395".toColorInt()

            ApiMwCardType.GOLD -> "#DF9B23".toColorInt()

            ApiMwCardType.PLATINUM ->
                if (isDark) "#D7DEE9".toColorInt() else "#2A2C39".toColorInt()

            ApiMwCardType.BLACK -> Color.WHITE
        }

        /** The card's glow, which rings the discount notice */
        fun glowColor(type: ApiMwCardType): Int = when (type) {
            ApiMwCardType.STANDARD -> "#5B82FF".toColorInt()
            ApiMwCardType.SILVER -> "#9EA2A9".toColorInt()
            ApiMwCardType.GOLD -> "#F0B13A".toColorInt()
            ApiMwCardType.PLATINUM -> "#AAB6CC".toColorInt()
            ApiMwCardType.BLACK -> Color.WHITE
        }
    }
}
