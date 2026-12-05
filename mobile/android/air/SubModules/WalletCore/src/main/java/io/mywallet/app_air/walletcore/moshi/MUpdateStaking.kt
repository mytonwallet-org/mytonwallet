package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.STAKED_MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.STAKED_USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.STAKE_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger

@JsonClass(generateAdapter = true)
data class MUpdateStaking(
    val accountId: String,
    val states: List<StakingState?>,
    val totalProfit: BigInteger,
    val shouldUseNominators: Boolean?
) {

    /**
     * An account gets a nominators position only when the API builds one for it, so the position's own
     * presence answers whether this account stakes through nominators - `shouldUseNominators` is derived
     * separately and can contradict the list. An active liquid stake wins the tie, nominators being legacy.
     */
    val tonStakingState: StakingState? by lazy {
        val matching = states.filterNotNull().filter { it.tokenId == TONCOIN_TOKEN_ID }
        if (matching.size < 2) {
            matching.firstOrNull()
        } else {
            val liquid = matching.firstOrNull { it is StakingState.Liquid }
            if (liquid != null && liquid.hasStakingPosition) {
                liquid
            } else {
                matching.firstOrNull { it is StakingState.Nominators } ?: matching.first()
            }
        }
    }

    val mycoinStakingState: StakingState? by lazy {
        states.firstOrNull {
            it is StakingState.Jetton && it.tokenId == MYCOIN_TOKEN_ID
        }
    }

    val usdeStakingState: StakingState? by lazy {
        states.firstOrNull {
            it is StakingState.Ethena && it.tokenId == USDE_TOKEN_ID
        }
    }

    val totalTonBalance: BigInteger?
        get() {
            return tonStakingState?.totalBalance
        }

    val totalMycoinBalance: BigInteger?
        get() {
            return mycoinStakingState?.totalBalance
        }

    val totalUSDeBalance: BigInteger?
        get() {
            return usdeStakingState?.totalBalance
        }

    fun stakingState(tokenId: String?): StakingState? = when (tokenId) {
        TONCOIN_TOKEN_ID, STAKE_TOKEN_ID -> {
            tonStakingState
        }

        MYCOIN_TOKEN_ID, STAKED_MYCOIN_TOKEN_ID -> {
            mycoinStakingState
        }

        USDE_TOKEN_ID, STAKED_USDE_TOKEN_ID -> {
            usdeStakingState
        }

        else -> {
            null
        }
    }

    fun hasActiveStaking(tokenId: String?): Boolean =
        (stakingState(tokenId)?.totalBalance?.signum() ?: 0) > 0

    fun hasActiveStaking(): Boolean = states.any { (it?.totalBalance?.signum() ?: 0) > 0 }

    fun activeStakingTokenId(): String? = states.firstOrNull {
        (it?.totalBalance?.signum() ?: 0) > 0
    }?.tokenId

    private fun balanceInBaseCurrency(
        tokenId: String,
        balance: BigInteger?,
        selector: MTokenBalance.() -> Double?
    ): Double = MTokenBalance.fromParameters(TokenStore.getToken(tokenId), balance)
        ?.let(selector) ?: 0.0

    fun totalBalanceInBaseCurrency(): Double =
        balanceInBaseCurrency(TONCOIN_TOKEN_ID, totalTonBalance) {
            toBaseCurrency
        } +
            balanceInBaseCurrency(MYCOIN_TOKEN_ID, totalMycoinBalance) { toBaseCurrency } +
            balanceInBaseCurrency(USDE_TOKEN_ID, totalUSDeBalance) { toBaseCurrency }

    fun totalBalanceInUSD(): Double = balanceInBaseCurrency(TONCOIN_TOKEN_ID, totalTonBalance) {
        toUsdBaseCurrency
    } +
        balanceInBaseCurrency(MYCOIN_TOKEN_ID, totalMycoinBalance) { toUsdBaseCurrency } +
        balanceInBaseCurrency(USDE_TOKEN_ID, totalUSDeBalance) { toUsdBaseCurrency }

    fun totalBalanceInBaseCurrency24h(): Double =
        balanceInBaseCurrency(TONCOIN_TOKEN_ID, totalTonBalance) {
            toBaseCurrency24h
        } +
            balanceInBaseCurrency(MYCOIN_TOKEN_ID, totalMycoinBalance) { toBaseCurrency24h } +
            balanceInBaseCurrency(USDE_TOKEN_ID, totalUSDeBalance) { toBaseCurrency24h }
}
