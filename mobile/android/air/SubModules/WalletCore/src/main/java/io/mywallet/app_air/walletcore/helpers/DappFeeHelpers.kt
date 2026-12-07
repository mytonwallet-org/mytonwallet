package io.mywallet.app_air.walletcore.helpers

import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFee
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeePrecision
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeeTerms
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger
import java.math.RoundingMode

class DappFeeHelpers {
    companion object {
        fun calculateDappTransferFee(
            operationChain: String,
            fullFee: BigInteger,
            received: BigInteger
        ): String {
            val chain = MBlockchain.valueOfOrNull(operationChain) ?: return ""
            val nativeToken = TokenStore.getToken(chain.nativeTokenId) ?: return ""
            if (received == BigInteger.ZERO) {
                return MFee(
                    precision = MFeePrecision.EXACT,
                    terms = MFeeTerms(
                        token = null,
                        native = fullFee,
                        stars = null
                    ),
                    nativeSum = fullFee
                ).toString(nativeToken, appendNonNative = true)
            }

            if (fullFee >= received) {
                val realFee = fullFee - received
                return MFee(
                    precision = MFeePrecision.APPROXIMATE,
                    terms = MFeeTerms(
                        native = realFee,
                        token = null,
                        stars = null
                    ),
                    nativeSum = realFee
                ).toString(nativeToken, appendNonNative = true)
            }

            val realReceived = received - fullFee
            return LocaleController.getStringWithKeyValues(
                "%amount% will be returned",
                listOf(
                    "%amount%" to realReceived.toString(
                        nativeToken.decimals,
                        nativeToken.symbol,
                        realReceived.balanceDecimalsCount(nativeToken),
                        false,
                        rounding = RoundingMode.HALF_UP
                    )
                )
            )
        }
    }
}
