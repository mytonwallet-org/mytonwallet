package io.mywallet.app_air.walletcore.moshi.explainedFee

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.moshi.IApiToken
import java.math.BigInteger
import java.math.RoundingMode

@JsonClass(generateAdapter = true)
class MFee(
    var precision: MFeePrecision,
    val terms: MFeeTerms,
    /** The sum of `terms` measured in the native token */
    val nativeSum: BigInteger?,

    /** SwapOnly! Only the network fee terms (like `terms` but excluding our fee) */
    val networkTerms: MFeeTerms? = null
) {

    companion object {
        private const val ZERO_COUNT_SUBSCRIPT_MIN_COUNT = 6
    }

    val isNativeOnly: Boolean
        get() = (terms.token ?: BigInteger.ZERO) == BigInteger.ZERO &&
            (terms.stars ?: BigInteger.ZERO) == BigInteger.ZERO

    fun toString(token: IApiToken, appendNonNative: Boolean): String {
        var result = ""
        val nativeToken = token.nativeToken

        networkTerms?.native?.takeIf { it > BigInteger.ZERO }?.let { native ->
            if (nativeToken != null) {
                result += native.toString(
                    nativeToken.decimals,
                    nativeToken.symbol,
                    native.balanceDecimalsCount(nativeToken),
                    false,
                    rounding = RoundingMode.HALF_UP,
                    zeroCountSubscriptMinCount = ZERO_COUNT_SUBSCRIPT_MIN_COUNT
                )
            }
        } ?: terms.native?.takeIf { it > BigInteger.ZERO }?.let { native ->
            if (nativeToken != null) {
                result += native.toString(
                    nativeToken.decimals,
                    nativeToken.symbol,
                    native.balanceDecimalsCount(nativeToken),
                    false,
                    rounding = RoundingMode.HALF_UP,
                    zeroCountSubscriptMinCount = ZERO_COUNT_SUBSCRIPT_MIN_COUNT
                )
            }
        }

        if (appendNonNative) {
            terms.token?.takeIf { it > BigInteger.ZERO }?.let { tokenAmount ->
                if (result.isNotEmpty()) {
                    result = " + $result"
                }
                result = tokenAmount.toString(
                    token.decimals,
                    token.symbol ?: "",
                    tokenAmount.balanceDecimalsCount(token),
                    false,
                    rounding = RoundingMode.HALF_UP,
                    zeroCountSubscriptMinCount = ZERO_COUNT_SUBSCRIPT_MIN_COUNT
                ) + result
            }

            terms.stars?.takeIf { it > BigInteger.ZERO }?.let { stars ->
                if (result.isNotEmpty()) {
                    result = " + $result"
                }
                result = stars.toString(
                    1,
                    "⭐️",
                    stars.smartDecimalsCount(1),
                    false
                ) + result
            }
        }

        if (result.isEmpty()) {
            result += BigInteger.ZERO.toString(
                0,
                nativeToken?.symbol ?: token.symbol ?: "",
                0,
                false
            )
        }

        return precision.prefix + result
    }
}
