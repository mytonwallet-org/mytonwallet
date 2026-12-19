package io.mywallet.app_air.uisettings.viewControllers.mintCard

import io.mywallet.app_air.walletcore.models.MintCardPayment
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType

/**
 * Whether the answer of a gasless check may go on to the payment it was started for. A swipe, an
 * account switch or the screen closing meanwhile drops it: with a remembered passcode nothing asks
 * again, so the previous tier would be paid for while another is on screen, or once the screen is
 * gone. A closing screen counts as gone from the start of its close animation, not only once destroyed.
 * A config update meanwhile that changes the price or token, or ends the sale, drops it too: the
 * button already shows the new price, and a remembered passcode shows no header with the old one.
 * [currentPayment] is `null` once the tier can no longer be paid for.
 */
internal fun isGaslessCheckCurrent(
    checkedType: ApiMwCardType,
    boundType: ApiMwCardType,
    pageType: ApiMwCardType,
    isAccountActive: Boolean,
    isScreenShown: Boolean,
    checkedPayment: MintCardPayment<*>,
    currentPayment: MintCardPayment<*>?
): Boolean =
    isScreenShown && isAccountActive && boundType == checkedType && pageType == checkedType &&
        currentPayment != null &&
        currentPayment.amount == checkedPayment.amount &&
        currentPayment.tokenAddress == checkedPayment.tokenAddress &&
        currentPayment.token.tokenId == checkedPayment.token.tokenId
