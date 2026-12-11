package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.ALL_DEFAULT_TOKENS
import io.mywallet.app_air.walletcore.STAKE_TOKEN_ID
import io.mywallet.app_air.walletcore.STAKING_TOKEN_IDS
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import java.math.BigInteger
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject

/** The balances of an account once the complete set of a chain ([chainBalances]) replaces what it held of the chain */
internal fun replaceChainBalances(
    current: Map<String, BigInteger>?,
    chain: MBlockchain,
    chainBalances: Map<String, BigInteger>
): Map<String, BigInteger> = current.orEmpty().filterKeys {
    MBlockchain.valueOfOrNull(it.substringBefore(':')) != chain
} + chainBalances

object BalanceStore : IStore {

    // Observable Flow
    private val _balancesFlow = MutableStateFlow<Map<String, Map<String, BigInteger>>>(emptyMap())
    val balancesFlow = _balancesFlow.asStateFlow()
    // ///

    fun loadFromCache() {
        processorQueue.execute {
            for (accountId in WGlobalStorage.accountIds()) {
                val updatedBalancesDict = WGlobalStorage.getBalancesDict(accountId) ?: continue
                val accountBalances = ConcurrentHashMap<String, BigInteger>()
                for (key in updatedBalancesDict.keys()) {
                    val amountValueString: String =
                        updatedBalancesDict.optString(key).substringAfter("bigint:")
                    accountBalances[key] = if (amountValueString.isNotEmpty()) {
                        amountValueString.toBigInteger()
                    } else {
                        BigInteger.ZERO
                    }
                }
                balances[accountId] = accountBalances
                _balancesFlow.value = _balancesFlow.value.toMutableMap().apply {
                    put(accountId, accountBalances.toMap())
                }
            }
            resetBalanceInBaseCurrency()
        }
    }

    fun removeBalances(accountId: String) {
        balances.remove(accountId)
        totalBalanceInBaseCurrency.remove(accountId)
        totalBalanceInBaseCurrencyPerChain.remove(accountId)
        totalBalance24hInBaseCurrency.remove(accountId)
    }

    override fun wipeData() {
        clearCache()
    }

    override fun clearCache() {
        _balancesFlow.value = emptyMap()
        balances.clear()
        totalBalanceInBaseCurrency.clear()
        totalBalanceInBaseCurrencyPerChain.clear()
        totalBalance24hInBaseCurrency.clear()
    }

    private val processorQueue = Executors.newSingleThreadExecutor()

    private val balances = ConcurrentHashMap<String, ConcurrentHashMap<String, BigInteger>>()
    private val totalBalanceInBaseCurrency = ConcurrentHashMap<String, Double>()
    private val totalBalanceInBaseCurrencyPerChain =
        ConcurrentHashMap<String, Map<MBlockchain, Double>>()
    private val totalBalance24hInBaseCurrency = ConcurrentHashMap<String, Double>()

    fun getBalances(accountId: String?): ConcurrentHashMap<String, BigInteger>? {
        if (accountId == null) return null
        return balances[accountId]
    }

    fun hasTokenInBalances(accountId: String?, vararg tokenIds: String): Boolean {
        val balances = getBalances(accountId) ?: return false
        return tokenIds.any { balances.get(it) != null }
    }

    fun isAccountNew(accountId: String?): Boolean {
        val balances = getBalances(accountId) ?: return false
        val network = MBlockchainNetwork.ofAccountId(accountId ?: return false)
        val allDefaultTokens = ALL_DEFAULT_TOKENS[network] ?: emptyList()
        return balances.keys.all { allDefaultTokens.contains(it) } &&
            balances.none {
                if (it.value == BigInteger.ZERO) return@none false
                val token = TokenStore.getToken(it.key) ?: return@none false
                return@none token.priceUsd *
                    it.value.doubleAbsRepresentation(token.decimals) >= 0.01
            }
    }

    /** Replaces the balances of the account's tokens of [chain] with [accountBalances], or of all its tokens if null */
    fun setBalances(
        accountId: String,
        accountBalances: Map<String, BigInteger>,
        chain: MBlockchain?,
        onCompletion: (() -> Unit)? = null
    ) {
        processorQueue.execute {
            val existingBalances = balances[accountId]
            val newBalances = ConcurrentHashMap(
                if (chain == null) {
                    accountBalances
                } else {
                    replaceChainBalances(existingBalances, chain, accountBalances)
                }
            )
            _balancesFlow.value = _balancesFlow.value.toMutableMap().apply {
                put(accountId, newBalances.toMap())
            }
            balances[accountId] = newBalances
            calcTotalBalanceInBaseCurrency(accountId)?.let { result ->
                totalBalanceInBaseCurrency[accountId] = result.total
                totalBalanceInBaseCurrencyPerChain[accountId] = result.perChain
            }
            calcTotalBalance24hInBaseCurrency(accountId)?.let { balance ->
                totalBalance24hInBaseCurrency[accountId] = balance
            }
            if (newBalances != existingBalances) {
                val jsonObject = JSONObject()
                for (key in newBalances.keys) {
                    jsonObject.put(key, "bigint:${newBalances[key]}")
                }
                WGlobalStorage.setBalancesDict(accountId, jsonObject)
            }
            onCompletion?.invoke()
        }
    }

    fun resetBalanceInBaseCurrency() {
        val totals = HashMap<String, Double>()
        val totalsPerChain = HashMap<String, Map<MBlockchain, Double>>()
        val totals24h = HashMap<String, Double>()
        val canCalculate = TokenStore.tokens.isNotEmpty() &&
            balances.isNotEmpty() &&
            !TokenStore.currencyRates.isNullOrEmpty()
        if (canCalculate) {
            WGlobalStorage.accountIds().forEach {
                calcTotalBalanceInBaseCurrency(it)?.let { result ->
                    totals[it] = result.total
                    totalsPerChain[it] = result.perChain
                }
                calcTotalBalance24hInBaseCurrency(it)?.let { balance ->
                    totals24h[it] = balance
                }
            }
        }
        totalBalanceInBaseCurrency.keys.retainAll(totals.keys)
        totalBalanceInBaseCurrency.putAll(totals)
        totalBalanceInBaseCurrencyPerChain.keys.retainAll(totalsPerChain.keys)
        totalBalanceInBaseCurrencyPerChain.putAll(totalsPerChain)
        totalBalance24hInBaseCurrency.keys.retainAll(totals24h.keys)
        totalBalance24hInBaseCurrency.putAll(totals24h)
    }

    fun totalBalanceInBaseCurrency(accountId: String): Double? =
        totalBalanceInBaseCurrency.get(accountId)
            ?: calcTotalBalanceInBaseCurrency(accountId)?.total

    fun totalBalanceInBaseCurrencyPerChain(accountId: String): Map<MBlockchain, Double>? =
        totalBalanceInBaseCurrencyPerChain.get(accountId)
            ?: calcTotalBalanceInBaseCurrency(accountId)?.perChain

    fun totalBalance24hInBaseCurrency(accountId: String): Double? =
        totalBalance24hInBaseCurrency.get(accountId)
            ?: calcTotalBalance24hInBaseCurrency(accountId)

    data class TotalBalanceResult(val total: Double, val perChain: Map<MBlockchain, Double>)

    fun calcTotalBalanceInBaseCurrency(
        accountId: String,
        baseCurrency: MBaseCurrency = WalletCore.baseCurrency
    ): TotalBalanceResult? {
        if (isAccountNew(accountId)) {
            return TotalBalanceResult(total = 0.0, perChain = emptyMap())
        }
        val currencyRate = TokenStore.currencyRates?.get(baseCurrency.currencyCode) ?: return null
        val accountBalances = balances[accountId] ?: return null

        val perChain = mutableMapOf<MBlockchain, Double>()

        val walletUsd = accountBalances
            .filter { !STAKING_TOKEN_IDS.contains(it.key) }
            .entries
            .sumOf { (tokenId, balance) ->
                val token =
                    TokenStore.getToken(
                        if (tokenId ==
                            STAKE_TOKEN_ID
                        ) {
                            TONCOIN_TOKEN_ID
                        } else {
                            tokenId
                        }
                    )
                        ?: return@sumOf 0.0
                val usd = MTokenBalance.fromParameters(token, balance)?.toUsdBaseCurrency
                    ?: return@sumOf 0.0
                val blockchain = MBlockchain.supportedChains.find { it.name == token.chain }
                if (blockchain != null) {
                    perChain[blockchain] = (perChain[blockchain] ?: 0.0) + usd
                }
                usd
            }

        val stakingUsd = StakingStore.getStakingState(accountId)?.totalBalanceInUSD() ?: 0.0
        if (stakingUsd != 0.0) {
            perChain[MBlockchain.ton] = (perChain[MBlockchain.ton] ?: 0.0) + stakingUsd
        }

        val totalUsd = walletUsd + stakingUsd
        return TotalBalanceResult(
            total = totalUsd * currencyRate,
            perChain = perChain.mapValues { it.value * currencyRate }
        )
    }

    fun calcTotalBalance24hInBaseCurrency(accountId: String): Double? {
        val accountBalances = balances[accountId]
        val walletTokens = accountBalances?.filter { !STAKING_TOKEN_IDS.contains(it.key) }
            ?.mapNotNull { (tokenId, balance) ->
                val token =
                    TokenStore.getToken(if (tokenId == STAKE_TOKEN_ID) "ton:native" else tokenId)
                if (token != null) MTokenBalance.fromParameters(token, balance) else null
            } ?: return null
        val stakingBalance =
            StakingStore.getStakingState(accountId)?.totalBalanceInBaseCurrency24h() ?: 0.0

        return (walletTokens.sumOf { it.toBaseCurrency24h ?: 0.0 } + stakingBalance)
    }
}
