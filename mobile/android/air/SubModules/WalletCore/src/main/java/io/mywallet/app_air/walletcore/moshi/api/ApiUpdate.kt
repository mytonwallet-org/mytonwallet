package io.mywallet.app_air.walletcore.moshi.api

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiConnectionType
import io.mywallet.app_air.walletcore.moshi.ApiDapp
import io.mywallet.app_air.walletcore.moshi.ApiDappTransfer
import io.mywallet.app_air.walletcore.moshi.ApiDerivation
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import io.mywallet.app_air.walletcore.moshi.ApiTonConnectProof
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsLivePrice
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.MSignDataPayload
import io.mywallet.app_air.walletcore.moshi.MUpdateStaking
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.moshi.WcPayAmount
import io.mywallet.app_air.walletcore.moshi.WcPayMerchant
import io.mywallet.app_air.walletcore.moshi.WcPayPaymentInfo
import io.mywallet.app_air.walletcore.moshi.WcPayPaymentOption
import io.mywallet.app_air.walletcore.moshi.adapter.AccountDomainUpdate
import io.mywallet.app_air.walletcore.moshi.adapter.MfaRecoveryUpdate
import io.mywallet.app_air.walletcore.moshi.adapter.MfaUpdate
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Update
import java.math.BigInteger
import org.json.JSONObject

@JsonClass(generateAdapter = false)
enum class ApiTokenUpdateKind {
    @Json(name = "fromCache")
    FROM_CACHE,

    @Json(name = "full")
    FULL,

    @Json(name = "partial")
    PARTIAL;

    val arePricesFresh: Boolean
        get() = this != FROM_CACHE

    val isFull: Boolean
        get() = this != PARTIAL
}

sealed class ApiUpdate {

    @JsonClass(generateAdapter = true)
    data class ApiUpdateAgentV2(val update: AgentV2Update?) : ApiUpdate()

    interface ApiUpdateDappSignRequest {
        val promiseId: String
        val accountId: String
        val dapp: ApiDapp
        val isDangerous: Boolean
    }

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappSendTransactions(
        override val promiseId: String,
        override val accountId: String,
        override val dapp: ApiDapp,
        val operationChain: String,
        val transactions: List<ApiDappTransfer>,
        val vestingAddress: String? = null,
        val validUntil: Long? = null,
        val emulation: Emulation? = null,
        val shouldHideTransfers: Boolean? = null,
        val isLegacyOutput: Boolean? = null
    ) : ApiUpdate(),
        ApiUpdateDappSignRequest {

        override val isDangerous: Boolean = transactions.any { it.isDangerous }

        val hasStateInit: Boolean
            get() = transactions.any { !it.stateInit.isNullOrEmpty() }

        @JsonClass(generateAdapter = true)
        data class Emulation(val activities: List<MApiTransaction>, val realFee: BigInteger)
    }

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappSignData(
        override val promiseId: String,
        override val accountId: String,
        override val dapp: ApiDapp,
        val operationChain: String,
        val payloadToSign: MSignDataPayload,
        val parsedPayloadToSign: ParsedSignDataCellPreview? = null
    ) : ApiUpdate(),
        ApiUpdateDappSignRequest {
        override val isDangerous: Boolean = false

        @JsonClass(generateAdapter = true)
        data class ParsedSignDataCellPreview(
            val title: String,
            val hash: String? = null,
            val bits: Int,
            val refs: Int,
            val fields: List<ParsedSignDataCellField>,
            val error: String? = null,
            val isParsed: Boolean
        )

        @JsonClass(generateAdapter = true)
        data class ParsedSignDataCellField(
            val label: String,
            val value: String,
            val depth: Int,
            val isMuted: Boolean? = null
        )
    }

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappConnect(
        val identifier: String? = null,
        val promiseId: String,
        val accountId: String,
        val dapp: ApiDapp,
        val permissions: Permissions,
        val proof: ApiTonConnectProof? = null,
        val multichainResolution: String? = null
    ) : ApiUpdate() {
        @JsonClass(generateAdapter = true)
        data class Permissions(val address: Boolean, val proof: Boolean)

        val needsNewMultichainWallet: Boolean
            get() = multichainResolution == "needs-new-wallet"
    }

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappAlreadyConnected(val url: String? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappDisconnect(val accountId: String, val url: String) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappLoading(
        val connectionType: ApiConnectionType,
        val isSse: Boolean? = null,
        val accountId: String? = null,
        // Set when a wake deeplink opens the placeholder request modal before the request event arrives
        val isWaitingForRequest: Boolean? = null,
        val returnUrl: String? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateTokens(
        val kind: ApiTokenUpdateKind,
        val tokens: Map<String, ApiTokenWithPrice>,
        val isIncomplete: Boolean? = null,
        val unpricedTokenIds: List<String>? = null,
        val removedTokenIds: List<String>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateUpdatingStatus(
        val kind: String,
        val accountId: String? = null,
        val isUpdating: Boolean? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateShowError(val error: String? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateOpenUrl(val url: String, val isExternal: Boolean? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateAccountConfig(
        val accountId: String,
        val accountConfig: JSONObject? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateAccountBanners(
        val accountId: String,
        val homeBanners: List<ApiPromotion> = emptyList(),
        val stakingBanners: List<ApiPromotion> = emptyList()
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateStaking(
        val accountId: String,
        val states: List<StakingState?>,
        val totalProfit: BigInteger,
        val shouldUseNominators: Boolean? = null
    ) : ApiUpdate() {
        fun toStakingData() = MUpdateStaking(accountId, states, totalProfit, shouldUseNominators)
    }

    @JsonClass(generateAdapter = true)
    data class ApiUpdateConfig(
        val isLimited: Boolean? = null,
        // Read as any JSON, like `restrictedFeatures`, so that a value of another type reads as absent
        val isSwapAndOnRampLimited: Any? = null,
        val isCopyStorageEnabled: Boolean? = null,
        val supportAccountsCount: Double? = null,
        val isFuturesEnabled: Boolean? = null,
        val isAgentSupportEnabled: Boolean? = null,
        /** The entry points that open in-app support, as the SDK resolves them from the backend config */
        val agentSupportEntryPoints: List<String>? = null,
        val countryCode: String? = null,
        val isAppUpdateRequired: Boolean? = null,
        val swapVersion: Int? = null,
        val seasonalTheme: String? = null,
        val allowedOnOffRampCurrencies: List<String>? = null,
        val perpsRegionAccess: String? = null,
        // Read as any JSON so that a value of another type stands for no list instead of failing the update
        val restrictedFeatures: Any? = null,
        /** Whether the SDK loads the account data through the backend transport, which it does only when this says so */
        val isTransportEnabled: Boolean? = null
    ) : ApiUpdate()

    /** The SDK refreshed its perps catalogue cache; the catalogue itself is not read. */
    @JsonClass(generateAdapter = true)
    data class ApiUpdatePerpsAssets(val fetchedAt: Long? = null) : ApiUpdate()

    /** Streamed prices of the markets whose price changed, by asset ID, while `perpsWatchPrices` is on. */
    @JsonClass(generateAdapter = true)
    data class ApiUpdatePerpsPrices(val prices: Map<String, MApiPerpsLivePrice> = emptyMap()) :
        ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdatePerpsOperationUpdated(val operation: MApiPerpsOperation) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateOperations(val accountId: String, val operations: List<MApiOperation>) :
        ApiUpdate()

    /** A close order finished or failed. Native orders follow `perpsOperationUpdated`. */
    @JsonClass(generateAdapter = true)
    data class ApiUpdatePositionClosed(
        val accountId: String,
        val assetId: String,
        val error: String? = null
    ) : ApiUpdate()

    /** A withdrawal of released margin to the wallet finished or failed. */
    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletWithdraw(
        val accountId: String,
        val amount: String? = null,
        val error: String? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateNftSent(val accountId: String, val nftAddress: String) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateNftReceived(val accountId: String, val nft: ApiNft? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateNftChanged(val accountId: String, val chain: MBlockchain, val nft: ApiNft) :
        ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateAccountDomainData(
        val accountId: String,
        val expirationByAddress: Map<String, Long>? = null,
        val linkedAddressByAddress: Map<String, String>? = null,
        /** The domains of the account by address */
        val nfts: Map<String, ApiNft>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateBalances(
        val accountId: String,
        val chain: MBlockchain,
        /** Every balance of the chain the account holds */
        val balances: Map<String, BigInteger>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateNewLocalActivities(
        val accountId: String,
        val activities: List<MApiTransaction>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateNewActivities(
        val accountId: String,
        val chain: MBlockchain? = null,
        val activities: List<MApiTransaction>? = null,
        val pendingActivities: List<MApiTransaction>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateNfts(
        val accountId: String,
        val chain: MBlockchain? = null,
        val nfts: List<ApiNft>? = null,
        val collectionAddress: String? = null,
        val isFullLoading: Boolean? = null,
        val streamedAddresses: List<String>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappConnectComplete(val type: String? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappDisconnected(val url: String? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappCloseLoading(
        val type: String? = null,
        val connectionType: ApiConnectionType? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDappRequestSettled(
        val promiseId: String,
        val returnStrategy: String,
        val error: String? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateDapps(val type: String? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateInitialActivities(
        val accountId: String,
        val chain: MBlockchain,
        val mainActivities: List<MApiTransaction>,
        val byTokenId: Map<String, List<MApiTransaction>>
    ) : ApiUpdate()

    /**
     * The snapshot of a backend transport subscription: one page of the main history, merged for all the wallets.
     * [chains] names those the page covers when the transport serves only some chains of the account: the wallet
     * reads the others itself, and the page concerns these chains alone.
     */
    @JsonClass(generateAdapter = true)
    data class ApiUpdateInitialAccountActivities(
        val accountId: String,
        val activities: List<MApiTransaction>,
        val hasMore: Boolean,
        val chains: List<MBlockchain>? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletVersions(
        val accountId: String,
        val currentVersion: String? = null,
        val versions: List<Version>
    ) : ApiUpdate() {
        @JsonClass(generateAdapter = true)
        data class Version(
            val address: String,
            val balance: BigInteger,
            val isInitialized: Boolean,
            val version: String
        )
    }

    @JsonClass(generateAdapter = true)
    data class ApiUpdateCurrencyRates(val rates: Map<String, Double>) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateUpdateAccount(
        val accountId: String,
        val chain: MBlockchain?,
        val accountType: String?,
        val address: String?,
        /** `false` means that the account has no domain; `undefined` means that the domain has not changed */
        val domain: AccountDomainUpdate?,
        val isMultisig: Boolean?,
        val derivation: ApiDerivation?,
        /** `false` means the MFA was removed; absent means it has not changed */
        val mfa: MfaUpdate?,
        val mfaRecovery: MfaRecoveryUpdate? = null,
        val version: String? = null,
    ) : ApiUpdate()

    /* WalletConnect Pay */

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayLoading(val accountId: String) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayCloseLoading(val type: String? = null) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPaySignTransaction(
        val promiseId: String,
        val accountId: String,
        val merchant: WcPayMerchant,
        val operationChain: String,
        val transactions: List<ApiDappTransfer>,
        val emulation: ApiUpdateDappSendTransactions.Emulation? = null,
        val paymentInfo: WcPayPaymentInfo? = null,
        val paymentOption: WcPayPaymentOption? = null,
        val isSignOnly: Boolean,
        val isLegacyOutput: Boolean? = null,
        val shouldHideTransfers: Boolean? = null,
        val validUntil: Long? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPaySignTransactionComplete(val accountId: String) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPaySignData(
        val promiseId: String,
        val accountId: String,
        val merchant: WcPayMerchant,
        val operationChain: String,
        val payloadToSign: MSignDataPayload,
        val paymentInfo: WcPayPaymentInfo? = null,
        val paymentOption: WcPayPaymentOption? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPaySignDataComplete(val accountId: String) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayDataCollection(val promiseId: String, val url: String) :
        ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayDataCollectionComplete(val type: String? = null) :
        ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayOptionSelection(
        val promiseId: String,
        val paymentLink: String,
        val accountId: String,
        val merchant: WcPayMerchant,
        val paymentInfo: WcPayPaymentInfo? = null,
        val options: List<WcPayPaymentOption>,
        val isLoading: Boolean? = null,
        val shouldSwitchWallet: Boolean? = null
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayOptionSelectionComplete(val type: String? = null) :
        ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayProcessing(
        val accountId: String,
        val merchant: WcPayMerchant,
        val operationChain: String
    ) : ApiUpdate()

    @JsonClass(generateAdapter = true)
    data class ApiUpdateWalletConnectPayPaymentComplete(
        val accountId: String,
        val merchant: WcPayMerchant,
        val operationChain: String,
        val txId: String? = null,
        val paymentAmount: WcPayAmount? = null
    ) : ApiUpdate()

    // NOTICE: Do NOT forget to add new sub-types to MoshiBuilder file to prevent minification issues.
}
