package io.mywallet.app_air.walletcore

import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.moshi.ApiDapp
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiPromotion
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import org.json.JSONObject

/** Addons extend it with events of their own */
abstract class WalletEvent {
    data object UpdatingStatusChanged : WalletEvent()
    data object BalanceChanged : WalletEvent()
    data object NotActiveAccountBalanceChanged : WalletEvent()

    data object TokensChanged : WalletEvent()

    data object MarketAssetsUpdated : WalletEvent()
    data object PerpsUpdated : WalletEvent()
    data object PerpsAssetsUpdated : WalletEvent()

    /** Streamed market prices replaced the catalogue's in [io.mywallet.app_air.walletcore.stores.PerpsStore] */
    data object PerpsPricesUpdated : WalletEvent()

    /** Rows already drawn may be named differently, as an addon learned more about the transfers it names */
    data object ActivityNamesChanged : WalletEvent()
    data object OperationsUpdated : WalletEvent()

    /**
     * The WebView the SDK ran in closed, was replaced or crashed, so the SDK and every operation it ran stopped. On close,
     * observers hear it before they are dropped.
     */
    data object BridgeDestroyed : WalletEvent()

    data object BaseCurrencyChanged : WalletEvent()

    data class ReceivedNewActivities(
        val accountId: String? = null,
        val newActivities: List<MApiTransaction>? = null,
        val eventType: EventType = EventType.UPDATE
    ) : WalletEvent() {
        enum class EventType {
            ACCOUNT_INITIALIZE,
            UPDATE,
            PAGINATE
        }
    }

    data class NewLocalActivities(
        val accountId: String? = null,
        val localActivities: List<MApiTransaction>? = null
    ) : WalletEvent()

    data class ReceivedPendingActivities(
        val accountId: String? = null,
        val pendingActivities: List<MApiTransaction>? = null
    ) : WalletEvent()

    data object NftsUpdated : WalletEvent()
    data class CollectionNftsReceived(
        val accountId: String,
        val collectionAddress: String,
        val nfts: List<ApiNft>
    ) : WalletEvent()

    data object ReceivedNewNFT : WalletEvent()

    // TODO:: Merge these 2 account change events
    data class AccountChanged(
        val accountId: String? = null,
        val fromHome: Boolean = false,
        val isSavingTemporaryAccount: Boolean = false
    ) : WalletEvent()

    data class AccountChangedInApp(val persistedAccountsModified: Boolean) : WalletEvent()

    data class AccountRemoved(val accountId: String) : WalletEvent()
    data object AccountsReset : WalletEvent()

    data class AccountNameChanged(val accountId: String, val accountName: String) : WalletEvent()
    data object AccountsReordered : WalletEvent()
    data object AccountSavedAddressesChanged : WalletEvent()
    data object AddNewWalletCompletion : WalletEvent()
    data class TemporaryAccountSaved(val accountId: String) : WalletEvent()
    data class AccountWillChange(val fromHome: Boolean) : WalletEvent()
    data object AccountChangeAborted : WalletEvent()
    data object DappsCountUpdated : WalletEvent()
    data class DappRemoved(val dapp: ApiDapp) : WalletEvent()
    data class DappDisconnect(val accountId: String, val origin: String) : WalletEvent()
    data object StakingDataUpdated : WalletEvent()
    data object AssetsAndActivityDataUpdated : WalletEvent()
    data object HideTinyTransfersChanged : WalletEvent()
    data object HomeAssetsTopLimitChanged : WalletEvent()
    data object NetworkConnected : WalletEvent()
    data object NetworkDisconnected : WalletEvent()

    data object WideLayoutChanged : WalletEvent()
    data object SideGuttersChanged : WalletEvent()
    data object FuturesAvailabilityChanged : WalletEvent()

    /** An addon was turned on or off, so its tabs, rows and sections come or go */
    data object AddonsChanged : WalletEvent()
    data object AppTabsChanged : WalletEvent()
    data object WalletCardTopLineChanged : WalletEvent()
    data object ToolbarSettingsChanged : WalletEvent()
    data object CardEffectsChanged : WalletEvent()

    data class OpenUrl(
        val url: String,
        val isExternal: Boolean = false,
        val source: DeeplinkOpenSource = DeeplinkOpenSource.INTERNAL_UI
    ) : WalletEvent()

    data class OpenUrlWithConfig(val config: InAppBrowserConfig? = null) : WalletEvent()

    data class OpenActivity(
        val accountId: String,
        val activity: MApiTransaction,
        val titleOverride: String? = null,
        val estimatedUnstakePayoutAt: Long? = null,
        val isUnstakeResult: Boolean = false
    ) : WalletEvent()

    data class OpenToken(val tokenId: String) : WalletEvent()

    data class OpenNft(val accountId: String, val nft: ApiNft) : WalletEvent()

    data class OpenNftCollection(val accountId: String, val nft: ApiNft) : WalletEvent()

    data class OpenNftList(val name: String?, val accountId: String, val nfts: List<ApiNft>) :
        WalletEvent()

    data object NftCardUpdated : WalletEvent()
    data object NftDomainDataUpdated : WalletEvent()
    data class CardMintingStateChanged(val accountId: String) : WalletEvent()
    data class LedgerDeviceModelRequest(val onResponse: (response: JSONObject?) -> Unit) :
        WalletEvent()

    data class LedgerWriteRequest(val apdu: String, val onResponse: (response: String?) -> Unit) :
        WalletEvent()

    data class ShowPromotion(val promotion: ApiPromotion) : WalletEvent()

    data object ConfigReceived : WalletEvent()
    data object AccountConfigReceived : WalletEvent()
    data object SeasonalThemeChanged : WalletEvent()
    data object AgentThreadCreated : WalletEvent()

    data object NftsReordered : WalletEvent()
    data object HomeNftCollectionsUpdated : WalletEvent()
    data class NftDomainExpirationDismissed(val accountId: String) : WalletEvent()
    data class ByChainUpdated(val accountId: String) : WalletEvent()
    data class WalletVersionsChanged(val accountId: String) : WalletEvent()

    data object AppForeground : WalletEvent()
    data object AppBackground : WalletEvent()

    data class AgentThreadDeleted(val threadId: String) : WalletEvent()
}
