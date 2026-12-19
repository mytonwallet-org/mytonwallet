//
//  WalletCoreData.swift
//  WalletCore
//
//  Created by Sina on 3/26/24.
//

import Foundation
import WalletContext
import UIKit
import GRDB
import Dependencies
import WalletCoreTypes

private let log = Log("WalletCoreData")

public protocol StartupContextError: Error {
    var startupContextDescription: String { get }
    var underlyingStartupError: (any Error)? { get }
}

public struct WalletCoreStartupError: StartupContextError, @unchecked Sendable {
    public enum Step: String, Sendable {
        case accountStoreInitialLoad
    }

    public let step: Step
    public let bootstrapAccountCountHint: Int?
    public let underlyingError: any Error

    public init(step: Step, bootstrapAccountCountHint: Int?, underlyingStartupError: any Error) {
        self.step = step
        self.bootstrapAccountCountHint = bootstrapAccountCountHint
        self.underlyingError = underlyingStartupError
    }

    public var startupContextDescription: String {
        let accountCount = bootstrapAccountCountHint.map(String.init) ?? "unknown"
        return "component=walletCoreData step=\(step.rawValue) bootstrapAccountCountHint=\(accountCount)"
    }

    public var underlyingStartupError: (any Error)? {
        underlyingError
    }
}

public struct WalletCoreData {
    public enum Event: @unchecked Sendable {
        case balanceChanged(accountId: String)
        case notActiveAccountBalanceChanged
        case tokensChanged
        case swapTokensChanged
        case baseCurrencyChanged(to: MBaseCurrency)
        
        case nftsChanged(accountId: String)
        case nftFeaturedCollectionChanged(accountId: String)
        
        case activitiesChanged(accountId: String, updatedIds: [String], replacedIds: [String: String])
        /// The rows of a backend-transport snapshot that the account did not hold settled. Without the transport they
        /// would have come as `newActivities`, which the snapshot path does not emit.
        case newSnapshotActivities(accountId: String, activities: [ApiActivity])

        case accountChanged(accountId: String, isNew: Bool)
        case accountNameChanged
        case accountDeleted(accountId: String)
        case savedAddressesChanged(accountId: String)
        case accountsReset
        case stakingAccountData(MStakingData)
        case rawBalancesChanged(accountId: String)
        case assetsAndActivityDataUpdated
        case hideTinyTransfersChanged
        /// Rows already drawn may read differently while their activities stay the same, as an add-on learns more
        case activityTitlesChanged
        case hideUnverifiedNftsChanged
        case hideNoCostTokensChanged
        case homeActivityVisibleItemsLimitChanged
        case homeWalletVisibleTokensLimitChanged
        case cardBackgroundChanged(_ accountId: String, _ nft: ApiNft?)
        case accentColorNftChanged(_ accountId: String, _ nft: ApiNft?)
        case walletVersionsDataReceived
        case updatingStatusChanged
        case applicationDidEnterBackground
        case applicationWillEnterForeground
        
        case updateDapps
        case activeDappLoaded(dapp: ApiDapp)
        case dappsCountUpdated(accountId: String)
        case dappConnect(request: ApiUpdate.DappConnect)
        case dappSendTransactions(ApiUpdate.DappSendTransactions)
        case dappSignData(ApiUpdate.DappSignData)
        case dappDisconnect(accountId: String, origin: String)
        case dappLoading(ApiUpdate.DappLoading)
        case dappCloseLoading(ApiUpdate.DappCloseLoading)
        case dappRequestSettled(ApiUpdate.DappRequestSettled)
        case dappAlreadyConnected(ApiUpdate.DappAlreadyConnected)
        case dappDisconnected(ApiUpdate.DappDisconnected)
        case walletConnectPayLoading(ApiUpdate.WalletConnectPayLoading)
        case walletConnectPayCloseLoading(ApiUpdate.WalletConnectPayCloseLoading)
        case walletConnectPaySignTransaction(ApiUpdate.WalletConnectPaySignTransaction)
        case walletConnectPaySignTransactionComplete(ApiUpdate.WalletConnectPaySignTransactionComplete)
        case walletConnectPaySignData(ApiUpdate.WalletConnectPaySignData)
        case walletConnectPaySignDataComplete(ApiUpdate.WalletConnectPaySignDataComplete)
        case walletConnectPayDataCollection(ApiUpdate.WalletConnectPayDataCollection)
        case walletConnectPayDataCollectionComplete(ApiUpdate.WalletConnectPayDataCollectionComplete)
        case walletConnectPayOptionSelection(ApiUpdate.WalletConnectPayOptionSelection)
        case walletConnectPayOptionSelectionComplete(ApiUpdate.WalletConnectPayOptionSelectionComplete)
        case walletConnectPayProcessing(ApiUpdate.WalletConnectPayProcessing)
        case walletConnectPayPaymentComplete(ApiUpdate.WalletConnectPayPaymentComplete)
        case lockdownModeChanged(isEnabled: Bool)

        case configChanged

        // updates matching api definition
        case newActivities(ApiUpdate.NewActivities)
        case newLocalActivity(ApiUpdate.NewLocalActivities)
        case initialActivities(ApiUpdate.InitialActivities)
        case initialAccountActivities(ApiUpdate.InitialAccountActivities)
        case updateAccount(ApiUpdate.UpdateAccount)
        case updateAccountConfig(ApiUpdate.UpdateAccountConfig)
        case updateAccountBanners(ApiUpdate.UpdateAccountBanners)
        case updateAccountDomainData(ApiUpdate.UpdateAccountDomainData)
        case updateBalances(ApiUpdate.UpdateBalances)
        case updatePerpsPositions(ApiUpdate.UpdatePerpsPositions)
        case updatePerpsPositionsUnavailable(ApiUpdate.UpdatePerpsPositionsUnavailable)
        case updatePerpsAssets(ApiUpdate.UpdatePerpsAssets)
        case updatePerpsPrices(ApiUpdate.UpdatePerpsPrices)
        case perpsOperationUpdated(ApiUpdate.PerpsOperationUpdated)
        case updateOperations(ApiUpdate.UpdateOperations)
        case addonUpdate(any Sendable)
        case updateCurrencyRates(ApiUpdate.UpdateCurrencyRates)
        case updateStaking(ApiUpdate.UpdateStaking)
        case updateSwapTokens(ApiUpdate.UpdateSwapTokens)
        case updateTokens([String: Any])
        case updateNfts(ApiUpdate.UpdateNfts)
        case agentV2(ApiAgentV2ClientUpdate)
        case agentThreadDeleted(threadId: String)
        case nftReceived(ApiUpdate.NftReceived)
        case nftChanged(ApiUpdate.NftChanged)
        case nftSent(ApiUpdate.NftSent)
        case nftPutUpForSale(ApiUpdate.NftPutUpForSale)
        case exchangeWithLedger(apdu: String, callback: @MainActor (String?) async -> ())
        case isLedgerJettonIdSupported(callback: @MainActor (Bool?) async -> ())
        case isLedgerUnsafeSupported(callback: @MainActor (Bool?) async -> ())
        case getLedgerDeviceModel(callback: @MainActor (ApiLedgerDeviceModel?) async -> ())
        
    }
    
    public protocol EventsObserver: AnyObject {
        @MainActor func walletCore(event: Event)
    }

    private init() {}
    
    @MainActor private static var hasStartedMinimal = false
    @MainActor private static var hasStartedRemaining = false
    @MainActor public private(set) static var isLockdownModeEnabled = false

    // ability to observe events
    final class WeakEventsObserver {
        weak var value: EventsObserver?
        init(value: EventsObserver?) {
            self.value = value
        }
    }
    @MainActor private(set) static var eventObservers = [WeakEventsObserver]()
    public static func add(eventObserver: EventsObserver & Sendable) {
        Task { @MainActor in
            addImmediately(eventObserver: eventObserver)
        }
    }
    @MainActor public static func addImmediately(eventObserver: EventsObserver & Sendable) {
        WalletCoreData.eventObservers.append(WeakEventsObserver(value: eventObserver))
    }
    @MainActor public static func remove(observer: EventsObserver) {
        WalletCoreData.eventObservers.removeAll { $0.value === nil || $0.value === observer }
    }
    @MainActor public static func removeObservers() {
        eventObservers.removeAll { it in
            (it.value is UIViewController) ||
            (it.value is UIView)
        }
    }

    public static func notify(event: WalletCoreData.Event) {
        let traceID = HomeTrace.isEnabled
            ? event.homeTraceDescription.flatMap { HomeTrace.record("core.enqueue", $0) }
            : nil
        let queuedAt = HomeTrace.isEnabled ? HomeTrace.now : 0
        let cause = traceID ?? HomeTrace.cause
        DispatchQueue.main.async {
            HomeTrace.$cause.withValue(cause) {
                let startedAt = HomeTrace.isEnabled ? HomeTrace.now : 0
                if traceID != nil {
                    HomeTrace.record("core.deliver", "queue_ms=\(HomeTrace.milliseconds(since: queuedAt)) \(event.homeTraceDescription ?? "")")
                }
                WalletCoreData.eventObservers = WalletCoreData.eventObservers.compactMap { observer in
                    if let observerInstance = observer.value {
                        observerInstance.walletCore(event: event)
                        return observer
                    }
                    return nil
                }
                if traceID != nil {
                    HomeTrace.record("core.delivered", "observers_ms=\(HomeTrace.milliseconds(since: startedAt))")
                }
            }
        }
    }

    @MainActor public static func setLockdownModeEnabled(_ isEnabled: Bool) {
        guard isLockdownModeEnabled != isEnabled else { return }
        isLockdownModeEnabled = isEnabled
        notify(event: .lockdownModeChanged(isEnabled: isEnabled))
    }

    public static func notifyAccountChanged(to account: MAccount, isNew: Bool) {
        Task { @MainActor in
            AccountStore.walletVersionsData = nil
            DappsStore.updateDappCount()
            // Account selection does not change the global privacy setting. Only
            // temporary reveals need resetting; loaded screens observe account data separately.
            UIApplication.shared.sceneKeyWindow?.resetSensitiveDataReveals()
            for observer in WalletCoreData.eventObservers {
                observer.value?.walletCore(event: .accountChanged(accountId: account.id, isNew: isNew))
            }
        }
    }

    @MainActor public static func startMinimal(db: any DatabaseWriter, bootstrapAccountCountHint: Int? = nil) async throws {
        guard !hasStartedMinimal else { return }
        _ = LogStore.shared
        log.info("**** WalletCoreData.startMinimal() **** \(Date().formatted(.iso8601), .public)")
        StartupTrace.beginInterval("walletCoreData.startMinimal")
        StartupTrace.mark("walletCoreData.startMinimal.begin")
        hasStartedMinimal = true
        var didSucceed = false
        defer {
            if didSucceed {
                StartupTrace.mark("walletCoreData.startMinimal.end")
                StartupTrace.endInterval("walletCoreData.startMinimal", details: "result=done")
            } else {
                hasStartedMinimal = false
                StartupTrace.endInterval("walletCoreData.startMinimal", details: "result=failed")
            }
        }
        SettingsStore.liveValue.use(db: db)
        StartupTrace.mark("walletCoreData.settings.ready")
        do {
            try AccountStore.use(db: db)
        } catch {
            let details = "step=accountStoreInitialLoad bootstrapAccountCountHint=\(bootstrapAccountCountHint.map(String.init) ?? "unknown") error=\(String(reflecting: error))"
            log.fault("wallet core minimal startup failed \(details, .public)")
            StartupTrace.mark("walletCoreData.accountStore.failed", details: details)
            throw WalletCoreStartupError(
                step: .accountStoreInitialLoad,
                bootstrapAccountCountHint: bootstrapAccountCountHint,
                underlyingStartupError: error
            )
        }
        let accountIds = Set(AccountStore.accountsById.keys)
        log.info("AccountStore loaded \(accountIds.count) accounts")
        StartupTrace.mark("walletCoreData.accountStore.ready", details: "accounts=\(accountIds.count)")
        async let perpsRestore: Void = PerpsStore.shared.loadFromCache(accountIds: accountIds)
        async let addonsRestore: Void = WalletCoreAddons.restoreCaches(accountIds: accountIds)
        _ = await (perpsRestore, addonsRestore)
        StartupTrace.mark("walletCoreData.displayCaches.ready")
        await AccountSettingsStore.liveValue.use(db: db)
        StartupTrace.mark("walletCoreData.accountSettings.ready")
        await AccountConfigStore.liveValue.use()
        StartupTrace.mark("walletCoreData.accountConfig.ready")
        didSucceed = true
    }

    @MainActor public static func startDeferred(db: any DatabaseWriter) async throws {
        guard hasStartedMinimal else { return }
        guard !hasStartedRemaining else { return }
        hasStartedRemaining = true
        StartupTrace.beginInterval("walletCoreData.startDeferred")
        StartupTrace.mark("walletCoreData.startDeferred.begin")
        do {
            try await discardLegacyTokenCaches(db: db)
        } catch {
            hasStartedRemaining = false
            StartupTrace.endInterval("walletCoreData.startDeferred", details: "result=failed")
            throw error
        }
        let accountIds = Set(AccountStore.accountsById.keys)
        await runDeferredStartupStep("activityStore") {
            await ActivityStore.use(db: db)
        }
        await runDeferredStartupStep("savedAddresses") {
            await SavedAddressesStore.liveValue.use(db: db)
        }
        await runDeferredStartupStep("tokenStore") {
            await TokenStore.start()
        }
        await runDeferredStartupStep("assetsAndActivity") {
            await AssetsAndActivityDataStore.use(db: db)
        }
        await runDeferredStartupStep("staking") {
            await StakingStore.use(db: db)
        }
        await runDeferredStartupStep("balances") {
            await BalancesStore.use(db: db)
        }
        await runDeferredStartupStep("balanceData") {
            await BalanceDataStore.use()
            let prewarmAccountIds = Array(AccountStore.orderedAccountIds)
            Task {
                await BalanceDataStore.prewarm(accountIds: prewarmAccountIds)
            }
        }
        await runDeferredStartupStep("nftStore") {
            await restoreNfts(db: db, accountIds: accountIds)
        }
        await runDeferredStartupStep("domains") {
            await DomainsStore.liveValue.use(db: db)
        }
        await runDeferredStartupStep("autolock") {
            _ = AutolockStore.shared
        }
        await runDeferredStartupStep("accountTheme") {
            _ = AccountThemeObserver.shared
        }
        StartupTrace.mark("walletCoreData.startDeferred.end")
        StartupTrace.endInterval("walletCoreData.startDeferred", details: "result=done")
    }

    /// A card or refund that came while the app was closed is in the restored history, and a launch without a
    /// connection brings no activities to find it in. A card found joins the NFTs, so they are restored first.
    @MainActor static func restoreNfts(
        db: any DatabaseWriter,
        accountIds: Set<String>,
        nftStore: _NftStore = NftStore,
        activityStore: _ActivityStore = ActivityStore
    ) async {
        await nftStore.use(db: db, accountIds: accountIds)
        await activityStore.applyMintedCardsFromRestoredActivities()
    }

    @MainActor private static func runDeferredStartupStep(_ name: String, operation: @MainActor () async -> Void) async {
        StartupTrace.beginInterval("walletCoreData.deferred.\(name)")
        StartupTrace.mark("walletCoreData.deferred.begin", details: "step=\(name) essential=false")
        await operation()
        log.info("wallet core deferred startup step ready step=\(name, .public)")
        StartupTrace.mark("walletCoreData.deferred.ready", details: "step=\(name) essential=false")
        StartupTrace.endInterval("walletCoreData.deferred.\(name)", details: "result=done")
    }

    @MainActor public static func clean() async {
        await ActivityStore.clean()
        await AssetsAndActivityDataStore.clean()
        await StakingStore.clean()
        await BalancesStore.clean()
        await BalanceDataStore.clean()
        TokenStore.clean()
        NftStore.clean()
        SettingsStore.liveValue.clean()
        SavedAddressesStore.liveValue.clean()
        AccountSettingsStore.liveValue.clean()
        AccountConfigStore.liveValue.clean()
        DomainsStore.liveValue.clean()
        AccountStore.clean()
        ConfigStore.shared.clean()
        hasStartedMinimal = false
        hasStartedRemaining = false
    }
}
