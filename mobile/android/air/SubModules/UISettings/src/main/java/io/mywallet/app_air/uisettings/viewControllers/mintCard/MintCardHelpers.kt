package io.mywallet.app_air.uisettings.viewControllers.mintCard

import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.localization.WLanguage
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.models.MCardInfo
import io.mywallet.app_air.walletcore.models.MCardsInfo
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.MintCardPayment
import io.mywallet.app_air.walletcore.models.MintCountdown
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.NftStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger
import java.util.Locale

object MintCardHelpers {

    fun cardsInfo(accountId: String): MCardsInfo? =
        MCardsInfo.fromJson(WGlobalStorage.getCardsInfo(accountId))

    fun shouldOpenUpgrade(accountId: String): Boolean = cardsInfo(accountId) != null ||
        NftStore.isCardMinting(accountId) ||
        WGlobalStorage.getActivePromotion(accountId)
            ?.let { ApiPromotion.fromJson(it) }
            ?.cardOverlay
            ?.onClickAction == "openMintCardModal"

    fun payment(cardInfo: MCardInfo): MintCardPayment<MToken>? = MintCardPayment.resolve(
        cardInfo,
        cardInfo.paymentToken?.let { TokenStore.getToken(it.tokenId) }
    )

    fun balance(accountId: String, tokenId: String): BigInteger =
        BalanceStore.getBalances(accountId)?.get(tokenId) ?: BigInteger.ZERO

    /**
     * The time left in its two largest units, so the text keeps its units and its length while it
     * counts down: years and months from a year on (`1y 0mo`), months and days from a month on
     * (`2mo 3d`), days, hours and minutes from a day on (`3d 05h 04m`, hours and minutes in two
     * digits), and `23:45:59` under a day. Arabic and Persian show every digit in their own glyphs,
     * never mixed with Latin ones.
     */
    fun formatCountdown(
        countdown: MintCountdown,
        language: WLanguage = LocaleController.activeLanguage
    ): String {
        val text = when (countdown.stage) {
            MintCountdown.Stage.YEARS -> listOf(
                formatUnit(countdown.years, "\$mint_countdown_years"),
                formatUnit(countdown.months, "\$mint_countdown_months")
            ).joinToString(" ")

            MintCountdown.Stage.MONTHS -> listOf(
                formatUnit(countdown.months, "\$mint_countdown_months"),
                formatUnit(countdown.days, "\$mint_countdown_days")
            ).joinToString(" ")

            MintCountdown.Stage.DAYS -> listOf(
                formatUnit(countdown.days, "\$mint_countdown_days"),
                formatUnit(countdown.hours, "\$mint_countdown_hours", 2),
                formatUnit(countdown.minutes, "\$mint_countdown_minutes", 2)
            ).joinToString(" ")

            MintCountdown.Stage.TIME -> String.format(
                Locale.US,
                "%02d:%02d:%02d",
                countdown.hours,
                countdown.minutes,
                countdown.seconds
            )
        }
        val zeroDigit = when (language) {
            WLanguage.ARABIC -> '\u0660'
            WLanguage.PERSIAN -> '\u06F0'
            else -> return text
        }
        return text.map { if (it in '0'..'9') zeroDigit + (it - '0') else it }.joinToString("")
    }

    /**
     * A number in Latin digits followed by its unit label from the locale, which carries the
     * no-break space of the languages that put one there
     */
    private fun formatUnit(value: Int, key: String, minimumDigits: Int = 1): String =
        value.toString().padStart(minimumDigits, '0') + LocaleController.getString(key)
}
