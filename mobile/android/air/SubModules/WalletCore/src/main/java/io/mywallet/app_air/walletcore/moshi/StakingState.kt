package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.DateUtils
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger
import java.math.RoundingMode

sealed class StakingState {
    abstract val stakingType: String
    abstract val id: String
    abstract val tokenId: String
    abstract val annualYield: Float
    abstract val yieldType: YieldType
    abstract val balance: BigInteger
    abstract val pool: String
    abstract val isUnstakeRequested: Boolean?
    abstract val unstakeRequestAmount: BigInteger?

    @JsonClass(generateAdapter = true)
    data class Liquid(
        @Transient override val stakingType: String = "liquid",
        override val id: String,
        override val tokenId: String,
        override val annualYield: Float,
        override val yieldType: YieldType,
        override val balance: BigInteger,
        override val pool: String,
        override val isUnstakeRequested: Boolean?,
        override val unstakeRequestAmount: BigInteger?,
        val tokenBalance: String,
        /** Accrued loyalty bonus. Held outside the STAKED jetton and paid as a separate transfer on unstake. */
        val loyaltyBalance: BigInteger?,
        val instantAvailable: BigInteger,
        val end: Long,
        val totalStakers: Int?,
        val tvl: BigInteger?
    ) : StakingState()

    @JsonClass(generateAdapter = true)
    data class Jetton(
        @Transient override val stakingType: String = "jetton",
        override val id: String,
        override val tokenId: String,
        override val annualYield: Float,
        override val yieldType: YieldType,
        override val balance: BigInteger,
        override val pool: String,
        override val isUnstakeRequested: Boolean?,
        override val unstakeRequestAmount: BigInteger? = null,
        val tokenAddress: String,
        val unclaimedRewards: BigInteger,
        val stakeWalletAddress: String,
        val tokenAmount: String,
        val period: Double,
        val tvl: String,
        val dailyReward: String,
        val poolWallets: List<String>?
    ) : StakingState()

    @JsonClass(generateAdapter = true)
    data class Ethena(
        @Transient override val stakingType: String = "ethena",
        override val id: String,
        override val tokenId: String,
        override val annualYield: Float,
        override val yieldType: YieldType,
        override val balance: BigInteger,
        override val pool: String,
        override val isUnstakeRequested: Boolean?,
        override val unstakeRequestAmount: BigInteger?,
        val tokenBalance: BigInteger?,
        val tsUsdeWalletAddress: String?,
        val lockedBalance: BigInteger?,
        val unlockTime: Long?,
        val annualYieldStandard: Float,
        val annualYieldVerified: Float?
    ) : StakingState()

    @JsonClass(generateAdapter = true)
    data class Nominators(
        @Transient override val stakingType: String = "nominators",
        override val id: String,
        override val tokenId: String,
        override val annualYield: Float,
        override val yieldType: YieldType,
        override val balance: BigInteger,
        override val pool: String,
        override val isUnstakeRequested: Boolean?,
        override val unstakeRequestAmount: BigInteger?,
        val end: Long
    ) : StakingState()

    @JsonClass(generateAdapter = false)
    enum class YieldType {
        @Json(name = "APY")
        APY,

        @Json(name = "APR")
        APR
    }

    fun getRequestedAmount(): String? {
        return when (this) {
            is Ethena -> {
                if (unstakeRequestAmount == BigInteger.ZERO) return null
                val token = TokenStore.getToken(USDE_TOKEN_ID) ?: return null
                unstakeRequestAmount?.toString(
                    decimals = token.decimals,
                    currency = token.symbol,
                    currencyDecimals = unstakeRequestAmount.balanceDecimalsCount(token),
                    showPositiveSign = false,
                    rounding = RoundingMode.DOWN
                )
            }

            is Jetton -> {
                null
            }

            is Liquid -> {
                if (unstakeRequestAmount == BigInteger.ZERO) {
                    return null
                } else {
                    val token = TokenStore.getToken(TONCOIN_TOKEN_ID) ?: return null
                    unstakeRequestAmount?.toString(
                        decimals = token.decimals,
                        currency = token.symbol,
                        currencyDecimals = unstakeRequestAmount.balanceDecimalsCount(token),
                        showPositiveSign = false,
                        rounding = RoundingMode.DOWN
                    )
                }
            }

            is Nominators -> {
                if (unstakeRequestAmount == BigInteger.ZERO) {
                    return null
                } else {
                    val token = TokenStore.getToken(TONCOIN_TOKEN_ID) ?: return null
                    unstakeRequestAmount?.toString(
                        decimals = token.decimals,
                        currency = token.symbol,
                        currencyDecimals = unstakeRequestAmount.balanceDecimalsCount(token),
                        showPositiveSign = false,
                        rounding = RoundingMode.DOWN
                    )
                }
            }
        }
    }

    val endTime: Long?
        get() = when (this) {
            is Ethena -> unlockTime
            is Jetton -> null
            is Liquid -> end
            is Nominators -> end
        }

    fun getRemainingToEndTime(): Long? = endTime?.minus(System.currentTimeMillis())

    fun getEstimatedUnstakePayoutAt(amount: BigInteger): Long? = when (this) {
        is Liquid -> end.takeIf { instantAvailable.signum() == 0 || amount > instantAvailable }
        is Nominators -> end
        else -> null
    }?.takeIf { it > System.currentTimeMillis() }

    fun getRemainingToEndTimeString(): String? {
        val remaining = getRemainingToEndTime()
        return when (this) {
            is Ethena -> remaining?.let {
                DateUtils.formatTimeToWait(it)
            } ?: LocaleController.getPlural(7, "\$in_days")

            is Jetton -> null

            else -> remaining?.let { DateUtils.formatTimeToWait(it) }
        }
    }

    val shouldShowWithdrawButton: Boolean
        get() {
            return when (this) {
                is Ethena -> {
                    totalBalance > BigInteger.ZERO
                }

                else -> {
                    balance > BigInteger.ZERO
                }
            }
        }

    /** Ethena and jetton balances never include a pending request */
    val unstakeableBalance: BigInteger
        get() = when (this) {
            is Liquid, is Nominators -> balance - (unstakeRequestAmount ?: BigInteger.ZERO)
            else -> balance
        }

    val isUnstakeable: Boolean
        get() = unstakeableBalance.signum() > 0

    val totalBalance: BigInteger
        get() {
            return when (this) {
                is Ethena -> {
                    balance + (unstakeRequestAmount ?: BigInteger.ZERO)
                }

                is Jetton -> {
                    balance + unclaimedRewards
                }

                is Liquid -> {
                    balance + (loyaltyBalance ?: BigInteger.ZERO)
                }

                else -> {
                    balance
                }
            }
        }

    /** Ethena's `balance` leaves out its unstake request, so the request counts on its own */
    val hasStakingPosition: Boolean
        get() = balance.signum() > 0 ||
            (unstakeRequestAmount ?: BigInteger.ZERO).signum() > 0 ||
            (this is Jetton && unclaimedRewards.signum() > 0)

    val isUnstakeRequestAmountUnlocked: Boolean
        get() {
            return (unstakeRequestAmount ?: BigInteger.ZERO) > BigInteger.ZERO &&
                (getRemainingToEndTime() ?: 0) <= 0
        }

    val amountToClaim: BigInteger?
        get() {
            return when (this) {
                is Ethena -> {
                    unstakeRequestAmount ?: BigInteger.ZERO
                }

                is Jetton -> {
                    unclaimedRewards
                }

                else -> {
                    null
                }
            }
        }
}
