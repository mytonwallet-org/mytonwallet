package io.mywallet.app_air.walletcore.models

import android.net.Uri
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.DNSHelpers
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiDerivation
import io.mywallet.app_air.walletcore.moshi.inject.ApiDappSessionChain
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.OnRampCurrencyPolicy
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.utils.sortedByBalance
import java.math.BigInteger
import org.json.JSONObject

// A Telegram Wallet cannot publish reserve keys, and a V1 wallet sends nothing from the transfer the SDK signs
private val RESERVE_KEY_UNSUPPORTED_VERSIONS = setOf("telegram", "simpleR1", "simpleR2", "simpleR3")

@JsonClass(generateAdapter = true)
class MAccount(
    var accountId: String,
    var byChain: Map<String, AccountChain>,
    var name: String,
    var accountType: AccountType,
    var importedAt: Long?,
    var isTemporary: Boolean
) {

    override fun equals(other: Any?): Boolean =
        other is MAccount && other.accountId == this.accountId

    override fun hashCode(): Int = accountId.hashCode()

    @JsonClass(generateAdapter = true)
    data class AccountChain(
        val address: String,
        val domain: String? = null,
        val isMultisig: Boolean? = null,
        val derivation: ApiDerivation? = null,
        val mfa: AccountMfa? = null,
        val mfaRecovery: MfaRecoveryState? = null,
        val version: String? = null,
    ) {
        val jsonObject: JSONObject
            get() {
                return JSONObject().apply {
                    put("address", address)
                    put("domain", domain)
                    put("isMultisig", isMultisig)
                    derivation?.let { put("derivation", it.toJSONObject()) }
                    mfa?.let { put("mfa", it.jsonObject) }
                    mfaRecovery?.let { put("mfaRecovery", it.jsonObject) }
                    version?.let { put("version", it) }
                }
            }
    }

    @JsonClass(generateAdapter = false)
    enum class AccountType(val value: String) {
        MNEMONIC("mnemonic"),
        HARDWARE("hardware"),
        VIEW("view");

        companion object {
            fun fromValue(value: String): AccountType? = entries.find { it.value == value }
        }
    }

    data class ChainDisplaySnapshot(
        val visibleChains: List<Map.Entry<String, AccountChain>>,
        val orderedChains: List<Map.Entry<String, AccountChain>>
    )

    val supportsSend: Boolean
        get() = !isViewOnly && byChain["ton"]?.mfaRecovery?.isRunning != true

    val isViewOnly: Boolean
        get() {
            return accountType == AccountType.VIEW
        }

    @JsonClass(generateAdapter = true)
    data class Ledger(val driver: Driver, val index: Int) {
        @JsonClass(generateAdapter = false)
        enum class Driver(val value: String) {
            HID("HID")
        }

        constructor(json: JSONObject) : this(
            Driver.valueOf(json.optString("driver")),
            json.optInt("index")
        )
    }

    val network: MBlockchainNetwork = MBlockchainNetwork.ofAccountId(accountId)

    init {
        if (name.isEmpty()) {
            name = WGlobalStorage.getAccountName(accountId) ?: ""
        }
        byChain = normalizeByChain(byChain)
    }

    constructor(accountId: String, globalJSON: JSONObject) : this(
        accountId,
        parseByChain(globalJSON.optJSONObject("byChain")),
        globalJSON.optString("title"),
        AccountType.fromValue(globalJSON.optString("type")) ?: AccountType.MNEMONIC,
        globalJSON.optLong("importedAt"),
        globalJSON.optBoolean("isTemporary")
    )

    companion object {
        fun parseByChain(byChainJson: JSONObject?): Map<String, AccountChain> {
            val result = mutableMapOf<String, AccountChain>()
            byChainJson?.keys()?.forEach { chain ->
                val chainData = byChainJson.getJSONObject(chain)
                result[chain] = AccountChain(
                    address = normalizeAddress(chain, chainData.getString("address")),
                    domain = chainData.optString("domain").takeIf { it.isNotEmpty() },
                    isMultisig = chainData.optBoolean("isMultisig")
                        .takeIf { chainData.has("isMultisig") },
                    derivation = chainData.optJSONObject("derivation")?.let {
                        ApiDerivation.fromJSONObject(it)
                    },
                    mfa = chainData.optJSONObject("mfa")?.let { AccountMfa.fromJson(it) },
                    mfaRecovery = chainData.optJSONObject("mfaRecovery")?.let {
                        MfaRecoveryState.fromJson(it)
                    },
                    version = chainData.optString("version").takeIf { it.isNotEmpty() },
                )
            }
            return result
        }

        fun normalizeAddress(chain: String, address: String): String =
            MBlockchain.valueOfOrNull(chain)?.normalizeAddress(address) ?: address

        fun normalizeByChain(byChain: Map<String, AccountChain>): Map<String, AccountChain> =
            byChain.mapValues { (chain, accountChain) ->
                val address = normalizeAddress(chain, accountChain.address)
                if (address == accountChain.address) {
                    accountChain
                } else {
                    accountChain.copy(address = address)
                }
            }

        fun byChainToJson(byChain: Map<String, AccountChain>): JSONObject {
            val json = JSONObject()
            byChain.forEach { (chainName, accountChain) ->
                val chain = JSONObject().apply {
                    put("address", accountChain.address)
                    accountChain.domain?.let { put("domain", it) }
                    accountChain.isMultisig?.let { put("isMultisig", it) }
                    accountChain.derivation?.let { put("derivation", it.toJSONObject()) }
                    accountChain.mfa?.let { put("mfa", it.jsonObject) }
                    accountChain.mfaRecovery?.let { put("mfaRecovery", it.jsonObject) }
                }
                json.put(chainName, chain)
            }
            return json
        }
    }

    val isHardware: Boolean
        get() {
            return accountType == AccountType.HARDWARE
        }

    val tonAddress: String?
        get() {
            return byChain["ton"]?.address
        }

    val telegramAvatarUrl: String?
        get() {
            val tonChain = byChain["ton"]
            return DNSHelpers.telegramAvatarUrl(tonChain?.domain)
                ?: DNSHelpers.telegramAvatarUrl(tonChain?.address)
        }

    val tronAddress: String?
        get() {
            return byChain["tron"]?.address
        }

    val firstAddress: String?
        get() {
            return if (tonAddress != null) {
                tonAddress
            } else {
                try {
                    byChain.entries.first().value.address
                } catch (_: Exception) {
                    null
                }
            }
        }

    val isMultichain: Boolean
        get() {
            return byChain.keys.size > 1
        }

    val isMultisig: Boolean
        get() {
            return byChain.values.any { it.isMultisig == true }
        }

    val isMainnet: Boolean
        get() {
            return network.isMainnet
        }

    val addressByChain: Map<String, String>
        get() = byChain.mapValues { (chain, accountChain) ->
            normalizeAddress(chain, accountChain.address)
        }

    val supportsReceiveScreen: Boolean
        get() {
            return true
        }

    val supportsSwap: Boolean
        get() {
            return isMainnet && accountType == AccountType.MNEMONIC && supportsSend &&
                !ConfigStore.shouldRestrictSwaps
        }

    /** Reserve keys are derived from a recovery phrase, so only a phrase-based TON wallet can publish them */
    val supportsReserveKeys: Boolean
        get() {
            if (accountType != AccountType.MNEMONIC || !isChainSupported("ton")) return false
            if (AccountStore.isReserveKeyUnsupported(this)) return false
            // A wallet under the multisig scam warning is not invited to pay for anything
            if (isMultisig) return false
            // The record is a transfer, so a wallet that cannot send during 2FA removal cannot publish it
            if (!supportsSend) return false
            // A wallet whose version is not known yet waits, since some versions cannot publish them
            val version = AccountStore.walletVersionsData?.takeIf { it.accountId == accountId }
                ?.currentVersion?.takeIf { it.isNotEmpty() }
                ?: byChain["ton"]?.version
                ?: return false
            return version !in RESERVE_KEY_UNSUPPORTED_VERSIONS
        }

    val supportsEarn: Boolean
        get() {
            return isMainnet && supportsSend
        }

    val supportsWalletConnectPay: Boolean
        get() {
            return accountType == AccountType.MNEMONIC && isMultichain
        }

    val supportsBuyWithCard: Boolean
        get() {
            return isMainnet && accountType != AccountType.VIEW
        }

    val supportsSellOnCard: Boolean
        get() {
            return isMainnet && supportsSend
        }

    val supportsBuyWithCrypto: Boolean
        get() {
            return supportsSwap
        }

    val supportsCommentEncryption: Boolean
        get() {
            return accountType == AccountType.MNEMONIC
        }

    val isNew: Boolean
        get() = BalanceStore.isAccountNew(accountId)

    val firstChain: MBlockchain?
        get() {
            val firstSorted = sortedChains().firstOrNull()?.key ?: return null
            return MBlockchain.supportedChains.firstOrNull { it.name == firstSorted }
        }

    // A chain of the account that the card ramp serves with a currency still open
    private fun onRampChainOrNull(chainName: String): MBlockchain? =
        MBlockchain.valueOfOrNull(chainName)?.takeIf {
            it.isOnrampSupported && OnRampCurrencyPolicy.supportedCurrencies(chainName).isNotEmpty()
        }

    /** Whether a Buy that names no chain has anything to offer: not with rubles alone and no TON chain */
    val supportsOnRamp: Boolean
        get() = byChain.keys.any { onRampChainOrNull(it) != null }

    /** The chain such a Buy buys on: the first by balance that the card ramp serves */
    val onRampChain: MBlockchain?
        get() = sortedChains().firstNotNullOfOrNull { onRampChainOrNull(it.key) }

    val shareLink: String
        get() {
            val chainDisplay = chainDisplaySnapshot()
            val visibleChains = chainDisplay.visibleChains.map { it.key }.toSet()
            val evmAddress = collapsedEvmAddress(chainDisplay.orderedChains)
            var didAddEvm = false

            return Uri.Builder()
                .scheme("https")
                .authority(ApplicationContextHolder.universalShortUrlHost)
                .path("view/")
                .apply {
                    chainDisplay.orderedChains.forEach { (chain, chainAccount) ->
                        if (!visibleChains.contains(chain)) return@forEach

                        if (evmAddress != null && MBlockchain.isEvmChain(chain)) {
                            if (!didAddEvm) {
                                appendQueryParameter(MBlockchain.VIEW_ACCOUNT_EVM_PARAM, evmAddress)
                                didAddEvm = true
                            }
                            return@forEach
                        }

                        appendQueryParameter(chain, chainAccount.address)
                    }

                    if (network.isTestnet) {
                        appendQueryParameter("testnet", "true")
                    }
                }
                .build()
                .toString()
        }

    private fun collapsedEvmAddress(chains: List<Map.Entry<String, AccountChain>>): String? {
        val addressByChain = chains.associate { it.key to it.value.address }
        val evmAddresses = MBlockchain.evmChains.map { addressByChain[it.name] }
        val firstAddress = evmAddresses.firstOrNull() ?: return null
        return if (evmAddresses.all { it == firstAddress }) firstAddress else null
    }

    fun isChainSupported(chain: String): Boolean = byChain.containsKey(chain)

    fun supports(requiredChains: List<ApiDappSessionChain>): Boolean {
        if (requiredChains.isEmpty()) return true
        return requiredChains.all { isChainSupported(it.chain) }
    }

    fun dappChain(chain: String): ApiDappSessionChain? {
        val address = byChain[chain]?.address ?: return null
        return ApiDappSessionChain(
            chain = chain,
            address = address,
            network = network.value
        )
    }

    fun sortedChains(): List<Map.Entry<String, AccountChain>> {
        val perChainBalance = BalanceStore.totalBalanceInBaseCurrencyPerChain(accountId)
        return byChain.sortedByBalance(perChainBalance)
    }

    fun defaultChains(): List<Map.Entry<String, AccountChain>> =
        byChain.entries.sortedBy { (chainName, _) ->
            MBlockchain.supportedChainIndexes[chainName] ?: Int.MAX_VALUE
        }

    private fun calculateChainsShownInValueMode(accountChainOrder: List<String>): Set<String> {
        var hasTokenBalance = false
        val chainsWithBalance = mutableSetOf<String>()

        BalanceStore.getBalances(accountId)?.forEach { (tokenId, balance) ->
            if (balance > BigInteger.ZERO) {
                hasTokenBalance = true
                TokenStore.getToken(tokenId)?.chain?.let { chainsWithBalance.add(it) }
            }
        }

        val stakingState = StakingStore.getStakingState(accountId)
        val hasStakingBalance = listOfNotNull(
            stakingState?.totalTonBalance,
            stakingState?.totalMycoinBalance,
            stakingState?.totalUSDeBalance
        ).any { it > BigInteger.ZERO }
        if (hasStakingBalance) {
            hasTokenBalance = true
            chainsWithBalance.add(MBlockchain.ton.name)
        }

        return MChainDisplayConfiguration.chainsShownInValueMode(
            accountChainOrder = accountChainOrder,
            chainsWithBalance = chainsWithBalance,
            hasTokenBalance = hasTokenBalance,
            isGramWallet = ApplicationContextHolder.isGramApp
        )
    }

    fun displayedChains(
        includingChain: MBlockchain? = null
    ): List<Map.Entry<String, AccountChain>> = chainDisplaySnapshot(includingChain).visibleChains

    fun chainDisplaySnapshot(includingChain: MBlockchain? = null): ChainDisplaySnapshot {
        val defaultChains = defaultChains()
        if (defaultChains.size <= 1) return ChainDisplaySnapshot(defaultChains, defaultChains)

        val accountChainOrder = defaultChains.map { it.key }
        val chainsByName = defaultChains.associateBy { it.key }
        val configuration = if (AccountStore.activeAccountId == accountId) {
            AccountStore.assetsAndActivityData.chainDisplayConfiguration
        } else {
            MAssetsAndActivityData(accountId).chainDisplayConfiguration
        } ?: MChainDisplayConfiguration()
        val isValueMode = configuration.displayMode == MChainDisplayMode.VALUE
        val chainsSortedByValue = if (isValueMode || configuration.manualOrder.isEmpty()) {
            sortedChains().map { it.key }
        } else {
            emptyList()
        }
        val chainsShownInValueMode = if (isValueMode) {
            calculateChainsShownInValueMode(accountChainOrder)
        } else {
            emptySet()
        }
        val orderedChains = configuration.orderedChains(
            accountChainOrder = accountChainOrder,
            chainsSortedByValue = chainsSortedByValue,
            chainsShownInValueMode = chainsShownInValueMode
        )
        val visibleChains = configuration.visibleChains(
            accountChainOrder = accountChainOrder,
            orderedChains = orderedChains,
            chainsShownInValueMode = chainsShownInValueMode,
            includingChain = includingChain?.name
        )
        return ChainDisplaySnapshot(
            visibleChains = visibleChains.mapNotNull { chainsByName[it] },
            orderedChains = orderedChains.mapNotNull { chainsByName[it] }
        )
    }
}
