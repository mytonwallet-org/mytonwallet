package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TON_USDT_TESTNET_TOKEN_ID
import io.mywallet.app_air.walletcore.TON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.buildVirtualStakingTokenId
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import java.math.BigInteger
import org.json.JSONObject

data class MTokenBalance(
    val token: String?,
    val amountValue: BigInteger,
    var toBaseCurrency: Double?,
    var toBaseCurrency24h: Double?,
    val toUsdBaseCurrency: Double?,
    val isVirtualStakingRow: Boolean = false,
    val tokenName: String? = null
) {
    val virtualStakingToken: String? = if (isVirtualStakingRow && token != null) {
        buildVirtualStakingTokenId(token)
    } else {
        token
    }

    private val priorityOrder: Int get() = PRIORITY_ORDER.indexOf(token)

    fun compareByDisplayOrder(other: MTokenBalance, ignorePriorities: Boolean = false): Int {
        val thisValue = this.toBaseCurrency ?: this.toUsdBaseCurrency ?: 0.0
        val otherValue = other.toBaseCurrency ?: other.toUsdBaseCurrency ?: 0.0

        if (!ignorePriorities) {
            val thisOrder = this.priorityOrder
            val otherOrder = other.priorityOrder
            if (thisOrder != -1 && otherOrder != -1) {
                if (thisValue == otherValue) {
                    val orderCompare = thisOrder.compareTo(otherOrder)
                    return when {
                        orderCompare != 0 -> orderCompare
                        this.isVirtualStakingRow == other.isVirtualStakingRow -> 0
                        else -> if (this.isVirtualStakingRow) -1 else 1
                    }
                }
            } else if (thisOrder != -1) {
                return -1
            } else if (otherOrder != -1) {
                return 1
            }
        }

        val valueCompare = otherValue.compareTo(thisValue)
        if (valueCompare != 0) {
            return valueCompare
        }

        val thisOrder = this.priorityOrder
        val otherOrder = other.priorityOrder
        if (thisOrder != -1 && otherOrder != -1) {
            val orderCompare = thisOrder.compareTo(otherOrder)
            if (orderCompare != 0) return orderCompare
        } else if (thisOrder != -1) {
            return -1
        } else if (otherOrder != -1) {
            return 1
        }

        val thisTokenId = this.token ?: ""
        val otherTokenId = other.token ?: ""
        val thisName = this.tokenName ?: thisTokenId
        val otherName = other.tokenName ?: otherTokenId
        val nameCompare = thisName.compareTo(otherName)
        if (nameCompare != 0) {
            return nameCompare
        }
        return thisTokenId.compareTo(otherTokenId)
    }

    companion object {
        private val GRAM_PRIORITY_ORDER = listOf(
            TONCOIN_TOKEN_ID,
            TON_USDT_TOKEN_ID,
            TON_USDT_TESTNET_TOKEN_ID
        )

        private val MYWALLET_PRIORITY_ORDER: List<String> by lazy {
            MBlockchain.supportedChains.map { it.nativeTokenId }
        }

        private val PRIORITY_ORDER: List<String> by lazy {
            if (ApplicationContextHolder.isGramApp) {
                GRAM_PRIORITY_ORDER
            } else {
                MYWALLET_PRIORITY_ORDER
            }
        }

        // Factory method to create an instance from JSON
        fun fromJson(json: JSONObject): MTokenBalance {
            val tokenJson = json.optJSONObject("token")
            val token = tokenJson?.optString("tokenId")
            val tokenName = tokenJson?.optString("name")?.ifBlank { null }
            val amountValueString = json.optString("balance").substringAfter("bigint:", "")
            val amountValue = amountValueString.toBigIntegerOrNull() ?: BigInteger.ZERO
            return MTokenBalance(token, amountValue, null, null, null, tokenName = tokenName)
        }

        // Factory method to create an instance from separate parameters
        @JvmName("fromParametersNullable")
        fun fromParameters(token: MToken?, amount: BigInteger?): MTokenBalance? {
            if (token == null || amount == null) return null
            return fromParameters(token, amount)
        }

        fun fromParameters(token: MToken, amount: BigInteger): MTokenBalance {
            val amountDouble = amount.doubleAbsRepresentation(token.decimals)
            val toBaseCurrency =
                when {
                    amount == BigInteger.ZERO -> 0.0

                    else -> {
                        token.price?.let { amountDouble * it }
                            ?.let {
                                if (it.isFinite()) it else null
                            }
                    }
                }
            val priceYesterday =
                token.price?.let { price -> price / (1 + token.percentChange24hReal / 100) }?.let {
                    if (it.isFinite()) it else null
                }
            val toBaseCurrency24h =
                priceYesterday?.let {
                    amountDouble *
                        priceYesterday
                }
                    ?.let {
                        if (it.isFinite()) it else null
                    }
            val toUsdBaseCurrency =
                token.priceUsd.let { amountDouble * it }.let {
                    if (it.isFinite()) it else null
                }
            return MTokenBalance(
                token.tokenId,
                amount,
                toBaseCurrency,
                toBaseCurrency24h,
                toUsdBaseCurrency,
                tokenName = token.name.ifBlank { null }
            )
        }

        fun fromVirtualStakingData(baseToken: MToken, amount: BigInteger): MTokenBalance =
            fromParameters(baseToken, amount).copy(
                token = baseToken.tokenId,
                isVirtualStakingRow = true
            )
    }
}
