
import UIKit
import SwiftUI
import WalletContext
import WalletCoreTypes

@MainActor
public struct ActivityDetailsPresentation {
    public let viewController: UIViewController
    public let animateAlongside: () -> Void

    public init(
        viewController: UIViewController,
        animateAlongside: @escaping () -> Void
    ) {
        self.viewController = viewController
        self.animateAlongside = animateAlongside
    }
}

public enum StakePrefilledAmount: Equatable, Sendable {
    case exact(String)
    case all
}

public enum AssetListInitialPosition: Hashable, Sendable {
    case token(TokenID)
    case nft(String)

    public var tokenID: TokenID? {
        if case .token(let tokenID) = self { tokenID } else { nil }
    }

    public var nftID: String? {
        if case .nft(let nftID) = self { nftID } else { nil }
    }
}

// Please keep methods in alphabetical order

@MainActor public protocol AppActionsProtocol {
    static func canRepeatActivity(accountContext: AccountContext, _ activity: ApiActivity) -> Bool
    static func copyString(_ string: String?, toastMessage: String)
    static func hideAndReportNft(accountId: String, nft: ApiNft, onConfirmed: (() -> Void)?)
    static func hideNft(accountId: String, nft: ApiNft, onHidden: (() -> Void)?)
    static func lockApp(animated: Bool)
    static func makeProtectedActionActivityDetailsPresentation(accountId: String, activity: ApiActivity, context: ActivityDetailsContext) async throws -> ActivityDetailsPresentation
    static func openAgentFuturesTrade(_ url: URL)
    static func openBannerInBrowser(_ url: URL)
    static func openInBrowser(_ url: URL, title: String?, injectDappConnect: Bool, historyTag: String?, traceId: String?)
    static func openTipsChannel()
    static func repeatActivity(accountContext: AccountContext, _ activity: ApiActivity)
    static func reportNft(accountId: String, nft: ApiNft, onConfirmed: (() -> Void)?)
    static func saveTemporaryViewAccount(accountId: String)
    static func scanAndHandleQR(accountContext: AccountContext)
    static func scanAndHandleQR(accountContext: AccountContext, sourceViewProvider: @escaping () -> UIView?)
    static func scanQR() async -> ScanResult?
    static func setSensitiveDataIsHidden(_ newValue: Bool)
    static func shareUrl(_ url: URL)
    static func showActivityDetails(accountId: String, activity: ApiActivity, context: ActivityDetailsContext)
    static func showActivityDetailsById(chain: ApiChain, txId: String, showError: Bool)
    static func showAddToken()
    static func showAddWallet(network: ApiNetwork, sourceView: UIView?)
    static func showAnyAccountTx(accountId: String, chain: ApiChain, txId: String, showError: Bool)
    static func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?)
    static func showAgentNewsChat(eventId: Int)
    static func showAgentDigestChat(digestId: String)
    static func showAgentNewsFeed(digestId: String)
    /// Opens the chat of `threadId` in the Agent's tab, as a push of support's reply does
    static func showAgentThread(threadId: String)
    /// Asks whether to call an operator, as the Agent's Contact Support does, in the Agent's list
    static func showAgentSupportRequest()
    static func showAgentTab()
    static func showAssets(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter, initialPosition: AssetListInitialPosition?)
    static func showAssetsAndActivity()
    static func showBuyWithCard(accountContext: AccountContext, chain: ApiChain?, push: Bool?)
    static func showConnectedDapps(push: Bool)
    static func showCrossChainSwapVC(_ transaction: ApiActivity, accountId: String?)
    static func showCustomizeWallet(accountId: String?)
    static func showDebugView()
    static func showDeleteAccount(accountId: String)
    static func showEarn(accountContext: AccountContext, tokenId: String?, prefilledAmount: StakePrefilledAmount?)
    static func showAddStake(accountContext: AccountContext, tokenId: String)
    static func showError(error: Error?)
    static func showExplore()
    static func showExploreSite(siteHost: String)
    static func showExploreSite(siteUrl: String) async -> Bool
    static func showHiddenNfts(accountSource: AccountSource) -> ()
    static func showHome(popToRoot: Bool)
    static func showRootAfterAccountSwitch()
    static func showLinkDomain(accountSource: AccountSource, nftAddress: String)
    static func showLinkDomain(accountSource: AccountSource, nftAddress: String, nft: ApiNft?)
    static func showUnlinkDomain(accountSource: AccountSource, nftAddress: String, nft: ApiNft?)
    static func showPerps(accountId: String, positionId: String?, showsAllPositions: Bool)
    /// Pushes the market, or the account's position in it, onto the current navigation stack
    static func showPerpsMarket(accountId: String, assetId: String)
    /// Pushes the account's position onto the current navigation stack, as Home opens its positions, so going back returns
    /// there
    static func showPerpsPosition(accountId: String, positionId: String)
    static func showMarket()
    /// Opens the mint on `initialType`, or the first tier. Until `awaitedSwapUntil`, the button of every tier still short
    /// of its payment token waits for the tokens of a top-up swap the mint sent.
    static func showMintCard(accountContext: AccountContext, initialType: ApiMwCardType?, awaitedSwapUntil: Date?)
    /// Shows the toast that follows an operation the user just started, until it completes or the user puts it away
    static func followOperation(_ operation: ApiOperation)
    /// What a long operation's toast or card opens: its details, or the authorization it waits for
    static func showOperation(id: String)
    /// A card's button: finishes an operation that waits for authorization, or clears one that stopped
    static func continueOperation(id: String)
    /// A banner's Retry: opens where the funds of an operation that stopped can be put to use again, and clears it
    static func retryOperation(id: String)
    static func showNft(accountContext: AccountContext, nft: ApiNft, isExpanded: Bool)
    static func showNftByAddress(_ nftAddress: String)
    static func showPromotion(_ promotion: ApiPromotion)
    static func showSystemUpdate()
    static func showPortfolio(accountContext: AccountContext)
    static func showReceive(accountContext: AccountContext, chain: ApiChain?, buyingToken: String?)
    static func showRenewDomain(accountSource: AccountSource, nftsToRenew: [String])
    static func showRenameAccount(accountId: String)
    static func showSaveAddressDialog(accountContext: AccountContext, chain: ApiChain, address: String)
    static func showMfaRecovery(accountContext: AccountContext)
    static func showQuantumProtection(accountContext: AccountContext)
    static func showSettings(section: AppSettingsSection?)
    static func showSend(accountContext: AccountContext, prefilledValues: SendPrefilledValues)
    static func showSendForm(accountContext: AccountContext, prefilledValues: SendPrefilledValues)
    static func showSell(accountContext: AccountContext, tokenId: String?)
    static func showTokenTrade(accountContext: AccountContext, token: ApiToken, isBuying: Bool, onDismiss: (() -> Void)?) async
    static func showTokenTradeOfframp(accountContext: AccountContext, amount: TokenAmount, currency: MBaseCurrency)
    /// Whether the swap form came up.
    /// `notice` is a line the swap shows under its token fields. `onDismiss` runs once the swap's sheet is dismissed,
    /// telling whether the swap was sent; it needs `push` other than `true`, which leaves no sheet of its own.
    @discardableResult
    static func showSwap(accountContext: AccountContext, defaultSellingToken: String?, defaultBuyingToken: String?, defaultSellingAmount: Double?, defaultBuyingAmount: Double?, push: Bool?, isAccountSwitchingAllowed: Bool, notice: String?, onDismiss: ((_ isSent: Bool) -> Void)?) async -> Bool
    static func showTemporaryViewAccount(network: ApiNetwork, addressOrDomainByChain: [String: String])
    static func showToast(_ config: ToastConfig)
    static func showSearch(query: String)
    static func showToken(accountSource: AccountSource, token: ApiToken, isInModal: Bool)
    static func showTokenByAddress(chain: ApiChain, tokenAddress: String)
    static func showTokenByTokenId(_ tokenId: String)
    static func showUpgradeCard(accountContext: AccountContext)
    static func preloadUpgradeCard()
    static func showWalletSettings()
    static func transitionToRootState(_ rootState: AppRootState, animationDuration: Double?)
}

@MainActor public var AppActions: any AppActionsProtocol.Type = DummyAppActionProtocolImpl.self

/// Actions of add-ons, which the add-on that knows an action performs
@MainActor public enum AddonActions {
    public typealias Handler = @MainActor @Sendable (any Sendable) -> Bool

    public static let handlers = AddonHooks<Handler>()

    public static func perform(_ action: any Sendable) {
        for handler in handlers.all where handler(action) { return }
    }
}

public extension AppActionsProtocol {
    static func showTokenTrade(accountContext: AccountContext, token: ApiToken, isBuying: Bool) async {
        await showTokenTrade(accountContext: accountContext, token: token, isBuying: isBuying, onDismiss: nil)
    }

    static func showPerps(accountId: String, positionId: String? = nil) {
        showPerps(accountId: accountId, positionId: positionId, showsAllPositions: false)
    }

    static func showPerps(accountId: String, showsAllPositions: Bool) {
        showPerps(accountId: accountId, positionId: nil, showsAllPositions: showsAllPositions)
    }
    static func preloadUpgradeCard() { }

    static func showAddWallet(network: ApiNetwork) {
        showAddWallet(network: network, sourceView: nil)
    }

    static func showUpgradeCard() {
        Self.showUpgradeCard(accountContext: AccountContext(source: .current))
    }

    static func openInBrowser(_ url: URL) {
        Self.openInBrowser(url, title: nil, injectDappConnect: true, historyTag: nil)
    }

    static func openInBrowser(_ url: URL, title: String?, injectDappConnect: Bool) {
        Self.openInBrowser(url, title: title, injectDappConnect: injectDappConnect, historyTag: nil)
    }

    static func openInBrowser(_ url: URL, title: String?, injectDappConnect: Bool, historyTag: String?) {
        Self.openInBrowser(url, title: title, injectDappConnect: injectDappConnect, historyTag: historyTag, traceId: nil)
    }

    static func openInBrowser(_ url: URL, traceId: String?) {
        Self.openInBrowser(url, title: nil, injectDappConnect: true, historyTag: nil, traceId: traceId)
    }

    static func showThirdPartyProviders() {
        Self.openInBrowser(URL(string: APP_THIRD_PARTY_PROVIDERS_URL)!, title: nil, injectDappConnect: false)
    }

    static func showAgent() {
        showAgent(query: nil, entryPoint: nil)
    }

    static func showAgent(query: String?) {
        showAgent(query: query, entryPoint: nil)
    }

    static func showAssets(
        accountSource: AccountSource,
        selectedTab: DisplayAssetTab,
        collectionsFilter: NftCollectionFilter
    ) {
        showAssets(
            accountSource: accountSource,
            selectedTab: selectedTab,
            collectionsFilter: collectionsFilter,
            initialPosition: nil
        )
    }

    static func showReceive(accountContext: AccountContext, chain: ApiChain?) {
        showReceive(accountContext: accountContext, chain: chain, buyingToken: nil)
    }

    static func showEarn(accountContext: AccountContext, tokenId: String?) {
        showEarn(accountContext: accountContext, tokenId: tokenId, prefilledAmount: nil)
    }

    static func showToast(icon: ToastIcon? = nil, message: String, duration: Double? = nil, actionTitle: String? = nil,
                          action: (() -> ())? = nil) {
        showToast(.init(icon: icon, message: message, duration: duration, actionTitle: actionTitle, action: action))
    }

    @discardableResult
    static func showSwap(accountContext: AccountContext, defaultSellingToken: String?, defaultBuyingToken: String?, defaultSellingAmount: Double?, defaultBuyingAmount: Double?, push: Bool?, isAccountSwitchingAllowed: Bool) async -> Bool {
        await showSwap(
            accountContext: accountContext,
            defaultSellingToken: defaultSellingToken,
            defaultBuyingToken: defaultBuyingToken,
            defaultSellingAmount: defaultSellingAmount,
            defaultBuyingAmount: defaultBuyingAmount,
            push: push,
            isAccountSwitchingAllowed: isAccountSwitchingAllowed,
            notice: nil,
            onDismiss: nil
        )
    }

    static func showMintCard(accountContext: AccountContext) {
        showMintCard(accountContext: accountContext, initialType: nil, awaitedSwapUntil: nil)
    }

    @discardableResult
    static func showSwap(accountContext: AccountContext, defaultSellingToken: String?, defaultBuyingToken: String?, defaultSellingAmount: Double?, defaultBuyingAmount: Double? = nil, push: Bool?) async -> Bool {
        await showSwap(
            accountContext: accountContext,
            defaultSellingToken: defaultSellingToken,
            defaultBuyingToken: defaultBuyingToken,
            defaultSellingAmount: defaultSellingAmount,
            defaultBuyingAmount: defaultBuyingAmount,
            push: push,
            isAccountSwitchingAllowed: true
        )
    }
    
    static func showMultisend() {
        guard let url = URL(string: MYWALLET_MULTISEND_DAPP_URL) else {
            assertionFailure()
            return
        }
        Self.openInBrowser(url, title: lang("Multisend"), injectDappConnect: true)
    }
}

private class DummyAppActionProtocolImpl: AppActionsProtocol {
    static func canRepeatActivity(accountContext: AccountContext, _ activity: ApiActivity) -> Bool { true }
    static func showAgentThread(threadId: String) { }
    static func copyString(_ string: String?, toastMessage: String) { }
    static func hideAndReportNft(accountId: String, nft: ApiNft, onConfirmed: (() -> Void)?) { onConfirmed?() }
    static func hideNft(accountId: String, nft: ApiNft, onHidden: (() -> Void)?) { onHidden?() }
    static func lockApp(animated: Bool) { }
    static func makeProtectedActionActivityDetailsPresentation(accountId: String, activity: ApiActivity, context: ActivityDetailsContext) async throws -> ActivityDetailsPresentation {
        ActivityDetailsPresentation(viewController: UIViewController(), animateAlongside: {})
    }
    static func openBannerInBrowser(_ url: URL) { }
    static func openInBrowser(_ url: URL, title: String?, injectDappConnect: Bool, historyTag: String?, traceId: String?) { }
    static func openTipsChannel() { }
    static func repeatActivity(accountContext: AccountContext, _ activity: ApiActivity) { }
    static func reportNft(accountId: String, nft: ApiNft, onConfirmed: (() -> Void)?) { onConfirmed?() }
    static func scanAndHandleQR(accountContext: AccountContext) { }
    static func scanAndHandleQR(accountContext: AccountContext, sourceViewProvider: @escaping () -> UIView?) {
        scanAndHandleQR(accountContext: accountContext)
    }
    static func scanQR() async -> ScanResult? { nil }
    static func saveTemporaryViewAccount(accountId: String) { }
    static func setSensitiveDataIsHidden(_ newValue: Bool) { }
    static func shareUrl(_ url: URL) { }
    static func showActivityDetails(accountId: String, activity: ApiActivity, context: ActivityDetailsContext) { }
    static func showActivityDetailsById(chain: ApiChain, txId: String, showError: Bool) { }
    static func showAddToken() { }
    static func showAddWallet(network: ApiNetwork, sourceView: UIView?) { }
    static func showAnyAccountTx(accountId: String, chain: ApiChain, txId: String, showError: Bool) { }
    static func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?) { }
    static func showAgentNewsChat(eventId: Int) { }
    static func showAgentDigestChat(digestId: String) { }
    static func showAgentNewsFeed(digestId: String) { }
    static func showAgentSupportRequest() { }
    static func showAgentTab() { }
    static func showAssets(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter, initialPosition: AssetListInitialPosition?) { }
    static func showAssetsAndActivity() { }
    static func showBuyWithCard(accountContext: AccountContext, chain: ApiChain?, push: Bool?) { }
    static func showConnectedDapps(push: Bool) { }
    static func showCrossChainSwapVC(_ transaction: ApiActivity, accountId: String?) { }
    static func showCustomizeWallet(accountId: String?) { }
    static func showDebugView() { }
    static func showDeleteAccount(accountId: String) { }
    static func showEarn(accountContext: AccountContext, tokenId: String?, prefilledAmount: StakePrefilledAmount?) { }
    static func showAddStake(accountContext: AccountContext, tokenId: String) { }
    static func showError(error: Error?) { }
    static func showExplore() { }
    static func showExploreSite(siteHost: String) { }
    static func showExploreSite(siteUrl: String) async -> Bool { false }
    static func showHiddenNfts(accountSource: AccountSource) -> () { }
    static func showHome(popToRoot: Bool) { }
    static func showRootAfterAccountSwitch() { }
    static func showLinkDomain(accountSource: AccountSource, nftAddress: String) { }
    static func showLinkDomain(accountSource: AccountSource, nftAddress: String, nft: ApiNft?) { }
    static func showUnlinkDomain(accountSource: AccountSource, nftAddress: String, nft: ApiNft?) { }
    static func openAgentFuturesTrade(_ url: URL) { }
    static func showPerps(accountId: String, positionId: String?, showsAllPositions: Bool) { }
    static func showPerpsMarket(accountId: String, assetId: String) { }
    static func showPerpsPosition(accountId: String, positionId: String) { }
    static func showMarket() { }
    static func showMintCard(accountContext: AccountContext, initialType: ApiMwCardType?, awaitedSwapUntil: Date?) { }
    static func followOperation(_ operation: ApiOperation) { }
    static func showOperation(id: String) { }
    static func continueOperation(id: String) { }
    static func retryOperation(id: String) { }
    static func showNft(accountContext: AccountContext, nft: ApiNft, isExpanded: Bool) { }
    static func showNftByAddress(_ nftAddress: String) { }
    static func showPromotion(_ promotion: ApiPromotion) { }
    static func showSystemUpdate() { }
    static func showPortfolio(accountContext: AccountContext) { }
    static func showReceive(accountContext: AccountContext, chain: ApiChain?, buyingToken: String?) { }
    static func showRenewDomain(accountSource: AccountSource, nftsToRenew: [String]) { }
    static func showRenameAccount(accountId: String) { }
    static func showSaveAddressDialog(accountContext: AccountContext, chain: ApiChain, address: String) { }
    static func showMfaRecovery(accountContext: AccountContext) { }
    static func showQuantumProtection(accountContext: AccountContext) { }
    static func showSettings(section: AppSettingsSection?) { }
    static func showSend(accountContext: AccountContext, prefilledValues: SendPrefilledValues) { }
    static func showSendForm(accountContext: AccountContext, prefilledValues: SendPrefilledValues) { }
    static func showSell(accountContext: AccountContext, tokenId: String?) { }
    static func showTokenTrade(accountContext: AccountContext, token: ApiToken, isBuying: Bool, onDismiss: (() -> Void)?) async { }
    static func showTokenTradeOfframp(accountContext: AccountContext, amount: TokenAmount, currency: MBaseCurrency) { }
    static func showSwap(accountContext: AccountContext, defaultSellingToken: String?, defaultBuyingToken: String?, defaultSellingAmount: Double?, defaultBuyingAmount: Double?, push: Bool?, isAccountSwitchingAllowed: Bool, notice: String?, onDismiss: ((_ isSent: Bool) -> Void)?) async -> Bool { false }
    static func showTemporaryViewAccount(network: ApiNetwork, addressOrDomainByChain: [String: String]) { }
    static func showToast(_ config: ToastConfig) { }
    static func showSearch(query: String) { }
    static func showToken(accountSource: AccountSource, token: ApiToken, isInModal: Bool) { }
    static func showTokenByAddress(chain: ApiChain, tokenAddress: String) { }
    static func showTokenByTokenId(_ tokenId: String) { }
    static func showUpgradeCard(accountContext: AccountContext) { }
    static func showWalletSettings() { }
    static func transitionToRootState(_ rootState: AppRootState, animationDuration: Double?) { }
}
