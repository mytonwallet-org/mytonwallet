
import Foundation
import ProtectedAction
import UIKit
import SwiftUI
import UIComponents
import UIAgent
import WalletCore
import WalletContext
import UISwap
import UITransaction
import UIQRScan
import UISend
import UIAssets
import UISettings
import UIPasscode
import UIReceive
import UIEarn
import UIHome
import UIToken
import UIInAppBrowser
import UIPortfolio
import UIProtectedAction
import UniformTypeIdentifiers
import Dependencies

@MainActor func configureAppActions() {
    AppActions = AppActionsImpl.self
    ProtectedActionExecutor = UIProtectedActionExecutor.self
    AppTabsArrangement.arranger = AppTabsArranger.self
    _ = RootStateCoordinator.shared
}

private let log = Log("AppActions")
private let portfolioURL = URL(string: "https://portfolio.mywallet.io/")!

private func isPortfolioHomeURL(_ url: URL) -> Bool {
    url.host == portfolioURL.host && (url.path.isEmpty || url.path == "/")
}

/// The router of the root that shows: the split one where it is available, the tabs otherwise
@MainActor func currentRootContainerRouter() -> any RootContainerRouting {
    let splitRouter = SplitRootContainerRouter()
    if splitRouter.isAvailable {
        return splitRouter
    }
    return TopTabsRootContainerRouter()
}

@MainActor
private class AppActionsImpl: AppActionsProtocol {
    
    @Dependency(\.sensitiveData) private static var sensitiveData
    private static var isShowingSwap = false
    /// The chat a support push opens while it loads; a later push's chat takes its place
    private static var agentThreadOpening: Task<Void, Never>?
    private static var rootContainerRouter: any RootContainerRouting {
        currentRootContainerRouter()
    }

    static func canRepeatActivity(accountContext: AccountContext, _ activity: ApiActivity) -> Bool {
        guard case .transaction(let transaction) = activity, transaction.isStaking else { return true }
        switch transaction.type {
        case .unstake, .unstakeRequest:
            let tokenId = stakingTokenId(for: transaction, accountContext: accountContext)
            return accountContext.stakingData?.byTokenId(tokenId).map(getIsStakingUnstakeable(state:)) ?? false
        default:
            return true
        }
    }

    static func copyString(_ string: String?, toastMessage: String) {
        if let string {
            UIPasteboard.general.setItems([[
                    UTType.plainText.identifier: string
                ]],
                options: [
                    .localOnly: true,
                    .expirationDate: Date(timeIntervalSinceNow: 180.0),
                ]
            )
            AppActions.showToast(icon: .animatedCopy, message: toastMessage)
            Haptics.play(.lightTap)
        }
    }
    
    static func saveTemporaryViewAccount(accountId: String) {
        Task {
            do {
                try await AccountStore.saveTemporaryViewAccount(accountId: accountId)
                AppActions.showToast(message: lang("Account Saved"))
                Haptics.play(.success)
            } catch {
                AppActions.showError(error: error)
            }
        }
    }
    
    static func lockApp(animated: Bool) {
        guard AuthSupport.accountsSupportAppLock else { return }
        AirLauncher.lockApp(animated: animated)
    }
    
    static func openInBrowser(_ url: URL, title: String?, injectDappConnect: Bool, historyTag: String?, traceId: String?) {
        let url = url.isSubproject ? url.appendingSubprojectContext() : url
        if isPortfolioHomeURL(url) {
            showPortfolio(accountContext: AccountContext(source: .current))
            return
        }
        InAppBrowserSupport.shared.openInBrowser(
            url,
            title: title,
            injectDappConnect: injectDappConnect,
            historyTag: historyTag,
            traceId: traceId
        )
    }
    
    static func openBannerInBrowser(_ url: URL) {
        // A campaign link must not receive the current wallet's subproject query parameters.
        InAppBrowserSupport.shared.openInBrowser(url, title: nil, injectDappConnect: false, historyTag: nil, traceId: nil)
    }

    static func openTipsChannel() {
        let channel = Language.current == .ru ? MW_TIPS_CHANNEL_NAME_RU : MW_TIPS_CHANNEL_NAME
        UIApplication.shared.open(URL(string: "https://t.me/\(channel)")!)
    }

    static func repeatActivity(accountContext: AccountContext, _ activity: ApiActivity) {
        let action = {
            switch activity {
            case .transaction(let transaction):
                guard accountContext.account.supportsSend else {
                    AppActions.showError(error: DisplayError(text: lang("Read-only account")))
                    return
                }
                if transaction.isStaking {
                    guard accountContext.account.supportsEarn else {
                        AppActions.showError(error: DisplayError(text: lang("Earn is not supported on this account.")))
                        return
                    }
                    let tokenId = stakingTokenId(for: transaction, accountContext: accountContext)
                    switch transaction.type {
                    case .unstake, .unstakeRequest:
                        showEarn(accountContext: accountContext, tokenId: tokenId, initialAction: .unstake)
                    default:
                        AppActions.showEarn(accountContext: accountContext, tokenId: tokenId)
                    }
                } else if transaction.type == nil && transaction.nft == nil && !transaction.isIncoming {
                    AppActions.showSend(accountContext: accountContext, prefilledValues: .init(
                        address: transaction.toAddress,
                        amount: transaction.amount == 0 ? nil : abs(transaction.amount),
                        token: transaction.tokenId,
                        commentOrMemo: transaction.comment
                    ))
                }
            case .swap(let swap):
                guard accountContext.account.supportsSwap else {
                    AppActions.showError(error: DisplayError(text: lang("Swap is not supported on this account.")))
                    return
                }
                Task {
                    await AppActions.showSwap(
                        accountContext: accountContext,
                        defaultSellingToken: swap.from,
                        defaultBuyingToken: swap.to,
                        defaultSellingAmount: swap.fromAmount.value,
                        push: nil
                    )
                }
            case .perps:
                break
            }
        }
        if let presenting = topWViewController()?.presentingViewController {
            presenting.dismiss(animated: true, completion: action)
        } else {
            action()
        }
    }

    static func hideNft(accountId: String, nft: ApiNft, onHidden: (() -> Void)?) {
        guard let presenter = topViewController(),
              !(presenter is UIAlertController),
              !(presenter.presentedViewController is UIAlertController) else { return }
        let alert = UIAlertController(
            title: lang("Hide NFT"),
            message: lang("Do you also want to report this NFT as inappropriate? It will be then permanently removed on this device."),
            preferredStyle: .alert
        )
        // Use the default style to keep Cancel first in the action list.
        alert.addAction(UIAlertAction(title: lang("Cancel"), style: .default))
        alert.addAction(UIAlertAction(title: lang("Hide and Report"), style: .destructive) { _ in
            performHideAndReportNft(accountId: accountId, nft: nft, onHidden: onHidden)
        })
        let hideAction = UIAlertAction(title: lang("Hide"), style: .default) { _ in
            hideNftLocally(accountId: accountId, nft: nft, onHidden: onHidden)
        }
        alert.addAction(hideAction)
        alert.preferredAction = hideAction
        presenter.present(alert, animated: true)
    }

    static func hideAndReportNft(accountId: String, nft: ApiNft, onConfirmed: (() -> Void)?) {
        topViewController()?.showAlert(
            title: lang("Hide and Report NFT"),
            text: lang("This NFT will be permanently hidden on this device and reported."),
            button: lang("Hide and Report"),
            buttonStyle: .destructive,
            buttonPressed: {
                performHideAndReportNft(accountId: accountId, nft: nft, onHidden: onConfirmed)
            },
            secondaryButton: lang("Cancel"),
            preferPrimary: false
        )
    }

    static func reportNft(accountId: String, nft: ApiNft, onConfirmed: (() -> Void)?) {
        topViewController()?.showAlert(
            title: lang("Report NFT"),
            text: lang("This NFT will remain hidden on this device and be reported."),
            button: lang("Report"),
            buttonStyle: .destructive,
            buttonPressed: {
                submitNftReport(accountId: accountId, nft: nft)
                onConfirmed?()
            },
            secondaryButton: lang("Cancel"),
            preferPrimary: false
        )
    }

    private static func hideNftLocally(accountId: String, nft: ApiNft, onHidden: (() -> Void)?) {
        NftStore.setHiddenByUser(accountId: accountId, nft: nft, isHidden: true)
        onHidden?()
    }

    private static func performHideAndReportNft(accountId: String, nft: ApiNft, onHidden: (() -> Void)?) {
        hideNftLocally(accountId: accountId, nft: nft, onHidden: onHidden)
        submitNftReport(accountId: accountId, nft: nft)
    }

    private static func submitNftReport(accountId: String, nft: ApiNft) {
        let network = AccountContext(accountId: accountId).account.network
        Task {
            do {
                try await Api.reportNft(
                    chain: nft.chain,
                    network: network,
                    nftAddress: nft.address
                )
            } catch {
                log.error("failed to report NFT \(nft.address, .public): \(error, .public)")
            }
        }
    }

    private static func stakingTokenId(for transaction: ApiTransactionActivity, accountContext: AccountContext) -> String {
        if let tokenId = stakingTokenIdMatchingTransactionAddress(for: transaction, stakingData: accountContext.stakingData) {
            return tokenId
        }
        return StakingConfig.config(forTokenId: transaction.tokenId)?.baseTokenId ?? transaction.tokenId
    }

    private static func stakingTokenIdMatchingTransactionAddress(for transaction: ApiTransactionActivity, stakingData: MStakingData?) -> String? {
        guard let stakingData else { return nil }
        let addresses = Set([transaction.fromAddress, transaction.toAddress, transaction.normalizedAddress]
            .compactMap { $0 }
            .filter { !$0.isEmpty })
        guard !addresses.isEmpty else { return nil }
        let states = stakingData.stateById.values
        if let state = states.first(where: { $0.tokenId != TONCOIN_TOKEN_ID && stakingState($0, matchesAny: addresses) }) {
            return state.tokenId
        }
        if StakingConfig.config(forTokenId: transaction.tokenId) == nil,
           let state = states.first(where: { stakingState($0, matchesAny: addresses) }) {
            return state.tokenId
        }
        return nil
    }

    private static func stakingState(_ state: ApiStakingState, matchesAny addresses: Set<String>) -> Bool {
        return switch state {
        case .liquid(let liquid):
            contains(liquid.pool, in: addresses)
        case .nominators(let nominators):
            contains(nominators.pool, in: addresses)
        case .jetton(let jetton):
            contains(jetton.pool, in: addresses) ||
            contains(jetton.stakeWalletAddress, in: addresses) ||
            contains(jetton.tokenAddress, in: addresses) ||
            (jetton.poolWallets?.contains { addresses.contains($0) } ?? false)
        case .ethena(let ethena):
            contains(ethena.pool, in: addresses) ||
            contains(ethena.tsUsdeWalletAddress, in: addresses) ||
            contains(ApiToken.TON_TSUSDE.tokenAddress, in: addresses)
        case .unknown:
            false
        }
    }

    private static func contains(_ address: String?, in addresses: Set<String>) -> Bool {
        address.map { addresses.contains($0) } ?? false
    }
    
    static func scanAndHandleQR(accountContext: AccountContext) {
        scanAndHandleQR(accountContext: accountContext, sourceViewProvider: { nil })
    }

    static func scanAndHandleQR(accountContext: AccountContext, sourceViewProvider: @escaping () -> UIView?) {
        Task {
            if let result = await scanQR(sourceViewProvider: sourceViewProvider) {
                handleScanResult(result, accountContext: accountContext)
            }
        }
    }
    
    static func scanQR() async -> ScanResult? {
        await scanQR(sourceViewProvider: { nil })
    }

    private static func scanQR(sourceViewProvider: @escaping () -> UIView?) async -> ScanResult? {
        return await withCheckedContinuation { continuation in
            guard let topVC = topViewController() else {
                continuation.resume(returning: nil)
                return
            }
            let qrScanVC = QRScanVC(callback: { result in
                continuation.resume(returning: result)
            })
            let navigation = WNavigationController(rootViewController: qrScanVC)
            navigation.view.backgroundColor = .black
            if #available(iOS 18, *), sourceViewProvider() != nil {
                navigation.preferredTransition = .zoom { _ in sourceViewProvider() }
            }
            topVC.present(navigation, animated: true)
        }
    }
    
    private static func handleScanResult(_ result: ScanResult, accountContext: AccountContext) {
        switch result {
        case .url(let url):
            let deeplinkHandled = WalletContextManager.delegate?.handleDeeplink(url: url, source: .qrScan) ?? false
            if !deeplinkHandled {
                AppActions.showError(error: DisplayError(text: lang("This QR Code is not supported")))
            }

        case .address(address: let address, possibleChains: _):
            AppActions.showSend(accountContext: accountContext, prefilledValues: .init(
                address: address
            ))
        }
    }
    
    static func setSensitiveDataIsHidden(_ newValue: Bool) {
        sensitiveData.isHidden = newValue
        let window = UIApplication.shared.sceneKeyWindow
        window?.updateSensitiveData()
    }
    
    static func shareUrl(_ url: URL) {
        guard let topVC = topViewController() else { return }
        let activityViewController = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        topVC.presentActivityViewController(activityViewController)
    }
    
    static func showActivityDetails(accountId: String, activity: ApiActivity, context: ActivityDetailsContext) {
        Task {
            let storedActivity = await ActivityStore.getActivity(accountId: accountId, activityId: activity.id)
            // Details that come after the app locks, as those a tapped toast waited for, would show over the lock screen
            guard AirLauncher.isAppUnlocked else { return }
            let currentActivity = storedActivity ?? activity
            // A perps operation is a trade, and Futures shows its receipt. The details screen knows none.
            if case .perps(let perps) = currentActivity {
                await showFuturesWalletActivity(accountId: accountId, activity: perps, context: context)
                return
            }
            presentActivityDetails(accountId: accountId, activity: currentActivity, context: context)
        }
    }

    /// A perps row with no receipt opens the transfer hidden under it
    private static func showFuturesWalletActivity(accountId: String, activity: ApiFuturesActivity, context: ActivityDetailsContext) async {
        if let presenter = topViewController(),
           PerpsCoordinator(accountId: accountId).showWalletActivity(activity, from: presenter) {
            return
        }
        for transferId in activity.extra?.reconciliation?.hiddenSourceActionIds ?? [] {
            guard let transfer = await ActivityStore.getActivity(accountId: accountId, activityId: transferId),
                  case .transaction = transfer else { continue }
            presentActivityDetails(accountId: accountId, activity: transfer, context: context)
            return
        }
    }

    private static func presentActivityDetails(accountId: String, activity: ApiActivity, context: ActivityDetailsContext) {
        let vc = ActivityDetailsVC(activity: activity, accountSource: .accountId(accountId), context: context)

        if context.isTransactionConfirmation {
            guard let navigationController = topViewController() as? UINavigationController else { return }
            let coordinator = ContentReplaceAnimationCoordinator()
            vc.navigationItem.hidesBackButton = true
            coordinator.replaceNavigationTop(with: vc, in: navigationController) {
                vc.animateToCollapsed()
            }
        } else if let listVC = topWViewController() as? ActivityDetailsListVC {
            listVC.navigationController?.pushViewController(vc, animated: true)
        } else {
            guard let presenter = topViewController() else { return }
            let navigationController = WNavigationController(rootViewController: vc)
            navigationController.isExtraSheetDimmingEnabled = true
            vc.prepareForPresentation(from: presenter)
            presenter.present(navigationController, animated: true)
        }
    }

    static func makeProtectedActionActivityDetailsPresentation(
        accountId: String,
        activity: ApiActivity,
        context: ActivityDetailsContext
    ) async throws -> ActivityDetailsPresentation {
        try Task.checkCancellation()
        let updatedActivity = await ActivityStore.getActivity(accountId: accountId, activityId: activity.id)
        try Task.checkCancellation()
        let viewController = ActivityDetailsVC(
            activity: updatedActivity ?? activity,
            accountSource: .accountId(accountId),
            context: context
        )
        viewController.navigationItem.hidesBackButton = true
        return ActivityDetailsPresentation(
            viewController: viewController,
            animateAlongside: { [weak viewController] in
                viewController?.animateToCollapsed()
            }
        )
    }
    
    static func showActivityDetailsById(chain: ApiChain, txId: String, showError: Bool) {
        Task {
            do {
                guard let account = AccountStore.account else { return }
                let walletAddress = account.getAddress(chain: chain) ?? ""
                let activities = try await Api.fetchTransactionById(chain: chain, network: account.network, txId: txId, walletAddress: walletAddress)
                presentActivities(activities, accountId: account.id, showError: showError)
            } catch {
                if showError {
                    AppActions.showError(error: DisplayError(text: lang("Transfer not found")))
                }
            }
        }
    }

    static func showAnyAccountTx(accountId: String, chain: ApiChain, txId: String, showError: Bool) {
        Task {
            do {
                let account = try await AccountStore.activateAccount(accountId: accountId)
                let normalizedTxId = normalizeNotificationTxId(txId)
                let walletAddress = account.getAddress(chain: chain) ?? ""
                let activities = try await Api.fetchTransactionById(
                    chain: chain,
                    network: account.network,
                    txHash: normalizedTxId,
                    walletAddress: walletAddress
                )
                presentActivities(activities, accountId: account.id, showError: showError)
            } catch {
                if showError {
                    AppActions.showError(error: DisplayError(text: lang("Transfer not found")))
                }
            }
        }
    }

    private static func presentActivities(_ activities: [ApiActivity], accountId: String, showError: Bool) {
        switch activities.count {
        case 0:
            if showError {
                AppActions.showError(error: DisplayError(text: lang("Transfer not found")))
            }
        case 1:
            AppActions.showActivityDetails(accountId: accountId, activity: activities[0], context: .external)
        default:
            guard let presenter = topViewController() else { return }
            let vc = ActivityDetailsListVC(accountContext: AccountContext(source: .accountId(accountId)), activities: activities, context: .external)
            let nc = UINavigationController(rootViewController: vc)
            vc.prepareForPresentation(from: presenter)
            presenter.present(nc, animated: true)
        }
    }
    
    static func showAddToken() {
        let navigationController = topWViewController()?.navigationController
        let add = TokenSelectionVC(
            showMyAssets: false,
            title: lang("Add Token"),
            delegate: nil,
            isModal: navigationController == nil,
            onlySupportedChains: true
        )
        if let navigationController {
            navigationController.pushViewController(add, animated: true)
            return
        }
        let assets = AssetsAndActivityVC()
        _ = assets.view
        let nc = WNavigationController()
        nc.viewControllers = [assets, add]
        topViewController()?.present(nc, animated: true)
    }
    
    static func showAddWallet(network: ApiNetwork, sourceView: UIView?) {
        rootContainerRouter.showAddWallet(network: network, sourceView: sourceView)
    }
    
    static func showAssets(accountSource: AccountSource, selectedTab: DisplayAssetTab, collectionsFilter: NftCollectionFilter, initialPosition: AssetListInitialPosition?) {
        rootContainerRouter.showAssets(
            accountSource: accountSource,
            selectedTab: selectedTab,
            collectionsFilter: collectionsFilter,
            initialPosition: initialPosition
        )
    }

    static func showAssetsAndActivity() {
        pushIfNeeded(AssetsAndActivityVC(), push: true)
    }
    
    static func showBuyWithCard(accountContext: AccountContext, chain: ApiChain?, push: Bool?) {
        guard accountContext.account.network == .mainnet else {
            AppActions.showError(error: DisplayError(text: lang("Buying with card is not supported in Testnet.")))
            return
        }
        // A caller naming no chain gets the account's first servable one, the same answer the split-home
        // button is gated on, so its tap cannot land on a refusal the button did not anticipate
        let chain = chain ?? OnRampCurrencyPolicy.defaultChain(for: accountContext.account)
        guard let chain, chain.isOnrampSupported else {
            AppActions.showError(error: DisplayError(text: lang("Buying with card is not supported for this chain.")))
            return
        }
        // Every buy entry point funnels here, so refusing once covers the split-home button, the
        // Receive row and deeplinks alike. The screen itself decides whether it has a currency to
        // offer, which keeps that question answered in one place.
        guard let buyWithCardVC = BuyWithCardVC(accountContext: accountContext, chain: chain) else {
            AppActions.showError(error: DisplayError(text: lang("Buying with card is not supported for this chain.")))
            return
        }
        pushIfNeeded(buyWithCardVC, push: push, preferredContentSize: buyAndSellSheetSize)
    }
    
    static func showConnectedDapps(push: Bool) {
        let vc = ConnectedAppsVC(isModal: !push)
        pushIfNeeded(vc, push: push)
    }
    
    static func showCrossChainSwapVC(_ transaction: WalletCore.ApiActivity, accountId: String?) {
        if let swap = transaction.swap {
            let vc = CrosschainToWalletVC(swap: swap, accountId: accountId)
            topViewController()?.present(WNavigationController(rootViewController: vc), animated: true)
        }
    }
    
    static func showCustomizeWallet(accountId: String?) {
        pushIfNeeded(CustomizeWalletVC(accountId: accountId), push: true)
    }
    
    static func showDebugView() {
        _showDebugView()
    }

    static func showDeleteAccount(accountId: String) {
        if let account = AccountStore.accountsById[accountId] {
            showDeleteAccountAlert(accountToDelete: account, isCurrentAccount: AccountStore.accountId == account.id)
        }
    }

    static func showAgent(query: String?, entryPoint: ApiAgentV2EntryPoint?) {
        rootContainerRouter.showAgent(query: query, entryPoint: entryPoint)
    }

    /// Opens the news's discussion over the News tab
    static func showAgentNewsChat(eventId: Int) {
        if AppTabManager.shared.contains(.news) { rootContainerRouter.showTab(.news, popToRoot: true) }
        Task {
            do {
                let controller = try await AgentEntryPoint.makeNewsChatViewController(eventId: eventId, fromLink: true)
                rootContainerRouter.showAgentNewsChat(controller)
            } catch {
                if !(error is CancellationError) { showError(error: error) }
            }
        }
    }

    static func showAgentDigestChat(digestId: String) {
        showAgentTab()
        pushIfNeeded(AgentEntryPoint.makeDigestChatViewController(digestId: digestId), push: true)
    }

    static func showAgentNewsFeed(digestId: String) {
        rootContainerRouter.showAgentNewsFeed(digestId: digestId)
    }

    static func showAgentThread(threadId: String) {
        showAgentTab()
        agentThreadOpening?.cancel()
        agentThreadOpening = Task {
            do {
                let controller = try await AgentEntryPoint.makeThreadChatViewController(threadId: threadId)
                guard !Task.isCancelled else { return }
                // A chat that loads after the app locks would show over the lock screen
                guard AirLauncher.isAppUnlocked else { return }
                // A tab the user went to while the chat loaded gives way to the Agent's, whose stack takes the chat
                if AppTabManager.shared.contains(.agent) { rootContainerRouter.showTab(.agent) }
                pushIfNeeded(controller, push: true)
            } catch {
                if !Task.isCancelled, !(error is CancellationError) { showError(error: error) }
            }
        }
    }

    static func showAgentSupportRequest() {
        rootContainerRouter.showAgentSupportRequest(screenshot: nil)
    }

    static func showAgentTab() {
        rootContainerRouter.showTab(.agent, popToRoot: true)
    }
    
    static func showEarn(accountContext: AccountContext, tokenId: String?, prefilledAmount: StakePrefilledAmount?) {
        let config = StakingConfig.config(forTokenId: tokenId ?? TONCOIN_TOKEN_ID)
        if accountContext.account.supportsEarn,
           let stakingData = accountContext.stakingData,
           // A prefilled amount asks for a new stake, so it skips the info screen of an existing position
           prefilledAmount != nil || !stakingData.hasStakingPosition(forTokenId: tokenId),
           let config,
           config.canAddStake,
           let stakingState = config.stakingState(stakingData: stakingData) {
            let addStakeVC = AddStakeVC(
                config: config,
                stakingState: stakingState,
                accountContext: accountContext,
                prefilledAmount: prefilledAmount
            )
            topViewController()?.present(walletActionNavigationController(rootViewController: addStakeVC), animated: true)
            return
        }
        showEarn(accountContext: accountContext, tokenId: tokenId, initialAction: nil)
    }

    static func showAddStake(accountContext: AccountContext, tokenId: String) {
        guard accountContext.account.supportsEarn,
              let config = StakingConfig.config(forTokenId: tokenId), config.canAddStake else { return }
        guard
              let stakingData = accountContext.stakingData,
              let stakingState = config.stakingState(stakingData: stakingData) else {
            showEarn(accountContext: accountContext, tokenId: tokenId, initialAction: .stake)
            return
        }
        let controller = AddStakeVC(config: config, stakingState: stakingState, accountContext: AccountContext(accountId: accountContext.accountId))
        topViewController()?.present(walletActionNavigationController(rootViewController: controller), animated: true)
    }

    private static func showEarn(accountContext: AccountContext, tokenId: String?, initialAction: EarnInitialAction?) {
        let earnVC = EarnRootVC(accountContext: accountContext, tokenId: tokenId, initialAction: initialAction)
        topViewController()?.present(walletActionNavigationController(rootViewController: earnVC), animated: true)
    }
    
    static func showError(error: Error?) {
        if let error {
            topViewController()?.showAlert(error: error)
        }
    }
    
    static func showExplore() {
        rootContainerRouter.showExplore()
    }
    
    static func showExploreSite(siteHost: String) {
        Task { @MainActor in
            do {
                let siteHost = siteHost.lowercased()
                if let subprojectURL = URL(string: "https://\(siteHost)"), subprojectURL.isSubproject {
                    AppActions.openInBrowser(subprojectURL, title: nil, injectDappConnect: true)
                    return
                }
                let result = try await Api.loadExploreSites(langCode: LocalizationSupport.shared.langCode)
                var site = result.sites.first(where: { $0.siteHost == siteHost })
                if site == nil {
                    let refreshed = try await Api.loadExploreSites(langCode: LocalizationSupport.shared.langCode, forceRefresh: true)
                    site = refreshed.sites.first(where: { $0.siteHost == siteHost })
                }
                if let site,
                   let url = URL(string: site.url) {
                    if site.shouldOpenExternally {
                        await UIApplication.shared.open(url)
                    } else {
                        AppActions.openInBrowser(url, title: site.name, injectDappConnect: true)
                    }
                } else {
                    AppActions.showExplore()
                }
            } catch {
                AppActions.showExplore()
            }
        }
    }

    static func showExploreSite(siteUrl: String) async -> Bool {
        do {
            let result = try await Api.loadExploreSites(langCode: LocalizationSupport.shared.langCode)
            var site = result.sites.first(where: { $0.url == siteUrl })
            if site == nil {
                let refreshed = try await Api.loadExploreSites(langCode: LocalizationSupport.shared.langCode, forceRefresh: true)
                site = refreshed.sites.first(where: { $0.url == siteUrl })
            }
            guard let site,
                  !(ConfigStore.shared.shouldRestrictSites && site.canBeRestricted),
                  let url = URL(string: site.url) else {
                return false
            }
            if site.shouldOpenExternally {
                return await UIApplication.shared.open(url)
            }
            AppActions.openInBrowser(url, title: site.name, injectDappConnect: true)
            return true
        } catch {
            return false
        }
    }
    
    static func showHiddenNfts(accountSource: AccountSource) {
        let hiddenVC = HiddenNftsVC()
        let topVC = topViewController()
        if let nc = topVC as? WNavigationController {
            nc.pushViewController(hiddenVC, animated: true)
        } else if let vc = topWViewController(), let nc = vc.navigationController {
            nc.pushViewController(hiddenVC, animated: true)
        } else if rootContainerRouter.pushOnHome(hiddenVC) {
            return
        } else {
            let nc = WNavigationController(rootViewController: hiddenVC)
            topVC?.present(nc, animated: true)
        }
    }
    
    static func showHome(popToRoot: Bool) {
        rootContainerRouter.showHome(popToRoot: popToRoot)
    }

    static func showRootAfterAccountSwitch() {
        rootContainerRouter.showRootAfterAccountSwitch()
    }

    static func showLinkDomain(accountSource: AccountSource, nftAddress: String) {
        showLinkDomain(accountSource: accountSource, nftAddress: nftAddress, nft: nil)
    }

    static func showLinkDomain(accountSource: AccountSource, nftAddress: String, nft: ApiNft?) {
        let vc = LinkDomainVC(accountSource: accountSource, nftAddress: nftAddress, nft: nft)
        topViewController()?.present(WNavigationController(rootViewController: vc), animated: true)
    }

    static func showUnlinkDomain(accountSource: AccountSource, nftAddress: String, nft: ApiNft?) {
        let vc = LinkDomainVC(accountSource: accountSource, nftAddress: nftAddress, nft: nft, isUnlinking: true)
        topViewController()?.present(WNavigationController(rootViewController: vc), animated: true)
    }

    static func showPerps(accountId: String, positionId: String?, showsAllPositions: Bool) {
        guard PerpsAvailability.canRead(AccountContext(accountId: accountId).account) else { return }
        if accountId == AccountStore.currentAccountId {
            rootContainerRouter.showTab(.futures, popToRoot: true)
            if let tab = topViewController()?.descendantViewController(of: PerpsTabVC.self) {
                if let positionId { tab.showPosition(positionId) }
                else if showsAllPositions { tab.showAllPositions() }
            }
            return
        }
        let coordinator = PerpsCoordinator(accountId: accountId)
        let controller = coordinator.makeHome()
        let navigation = WNavigationController(rootViewController: controller)
        guard let presenter = topViewController() else { return }
        presentFuturesModal(navigation, from: presenter) {
            if let positionId { coordinator.showPosition(positionId, from: controller) }
            else if showsAllPositions { coordinator.showAllPositions() }
        }
    }

    static func openAgentFuturesTrade(_ url: URL) {
        guard AirLauncher.isAppUnlocked, let origin = topWViewController()?.navigationController?.topViewController else { return }
        Task { [weak origin] in
            do {
                guard let ticket = try await Api.resolveAgentV2FuturesTradeLink(url),
                      ticket.accountId == AccountStore.account?.id else {
                    throw DisplayError(text: lang("This action is no longer available."))
                }
                guard AirLauncher.isAppUnlocked, let origin, origin.viewIfLoaded?.window != nil,
                      origin.presentedViewController == nil else { return }
                try await PerpsCoordinator(accountId: ticket.accountId).showAgentTrade(ticket, from: origin)
            } catch {
                guard AirLauncher.isAppUnlocked, origin?.viewIfLoaded?.window != nil else { return }
                AppActions.showError(error: error)
            }
        }
    }

    static func showPerpsMarket(accountId: String, assetId: String) {
        guard PerpsAvailability.canRead(AccountContext(accountId: accountId).account),
              let origin = topWViewController()?.navigationController?.topViewController else { return }
        PerpsCoordinator(accountId: accountId).showExternalMarket(assetId, from: origin)
    }

    static func showPerpsPosition(accountId: String, positionId: String) {
        guard PerpsAvailability.canRead(AccountContext(accountId: accountId).account),
              let origin = topWViewController()?.navigationController?.topViewController else { return }
        PerpsCoordinator(accountId: accountId).showExternalPosition(positionId, from: origin)
    }

    static func showMarket() {
        rootContainerRouter.showTab(.market)
    }

    static func followOperation(_ operation: ApiOperation) {
        OperationToastController.shared.show(operation)
    }

    static func showOperation(id: String) {
        OperationsRouter.shared.show(operationId: id)
    }

    static func continueOperation(id: String) {
        OperationsRouter.shared.continue(operationId: id)
    }

    static func retryOperation(id: String) {
        OperationsRouter.shared.retry(operationId: id)
    }

    static func showNft(accountContext: AccountContext, nft: ApiNft, isExpanded: Bool) {
        let accountId = accountContext.account.id
        let nftVC = NftDetailsVC(accountId: accountId, source: .singleNft(nft), isExpanded: isExpanded)
        let nav = WNavigationController(rootViewController: nftVC)
        nav.modalPresentationStyle = .overFullScreen
        topViewController()?.present(nav, animated: true)
    }

    static func showNftByAddress(_ nftAddress: String) {
        guard let account = AccountStore.account else { return }
        let accountId = account.id
        let network = account.network

        Task {
            do {
                guard let nft = try await Api.fetchNftByAddress(network: network, nftAddress: nftAddress) else {
                    AppActions.showError(error: DisplayError(text: lang("$nft_not_found")))
                    return
                }
                let nftVC = NftDetailsVC(accountId: accountId, source: .singleNft(nft), isExpanded: true)
                pushIfNeeded(nftVC, push: true)
            } catch {
                AppActions.showError(error: error)
            }
        }
    }

    static func showPromotion(_ promotion: ApiPromotion) {
        guard promotion.modal != nil else { return }
        let vc = PromotionVC(promotion: promotion)
        let nc = WNavigationController(rootViewController: vc)
        if let sheet = nc.sheetPresentationController {
            sheet.prefersGrabberVisible = false
            sheet.setOpaqueBackgroundEffect(color: .air.sheetBackground)
        }
        topViewController()?.present(nc, animated: true)
    }

    static func showSystemUpdate() {
        let navigationController = WNavigationController(rootViewController: SystemUpdateVC())
        navigationController.modalPresentationStyle = .formSheet
        topViewController()?.present(navigationController, animated: true)
    }

    static func showPortfolio(accountContext: AccountContext) {
        let vc = PortfolioVC(accountContext: accountContext)
        pushIfNeeded(vc, push: true)
    }
    
    static func showReceive(accountContext: AccountContext, chain: ApiChain?, buyingToken: String?) {
        guard accountContext.account.supportsReceive else { return }
        let receiveVC = ReceiveVC(accountContext: accountContext, chain: chain, buyingToken: buyingToken)
        let navigationController = WNavigationController(rootViewController: receiveVC)
        navigationController.preferredContentSize = CGSize(width: 580, height: 740)
        topViewController()?.present(navigationController, animated: true)
    }

    static func showRenewDomain(accountSource: AccountSource, nftsToRenew: [String]) {
        let vc = RenewDomainVC(accountSource: accountSource, nftsToRenew: nftsToRenew)
        topViewController()?.present(WNavigationController(rootViewController: vc), animated: true)
    }
    
    static func showRenameAccount(accountId: String) {
        if let account = AccountStore.accountsById[accountId] {
            let alert = makeRenameAccountAlertController(account: account)
            topViewController()?.present(alert, animated: true)
        }
    }
    
    static func showSaveAddressDialog(accountContext: AccountContext, chain: ApiChain, address: String) {
        let alert = makeSaveAddressAlertController(accountContext: accountContext, chain: chain, address: address)
        topViewController()?.present(alert, animated: true)
    }

    static func showMfaRecovery(accountContext: AccountContext) {
        guard accountContext.account.type == .mnemonic else { return }
        rootContainerRouter.showSettings(path: [MfaRecoveryVC(accountContext: accountContext)])
    }

    static func showQuantumProtection(accountContext: AccountContext) {
        guard accountContext.account.supportsReserveKeys else { return }
        rootContainerRouter.showSettings(path: [QuantumProtectionVC(accountContext: accountContext, isOpenedFromBanner: true)])
    }

    static func showSettings(section: AppSettingsSection?) {
        if section == .subwallets {
            guard let presenter = topViewController() else { return }
            Task { @MainActor in
                // SubwalletsVC keeps the token for as long as it is open and spends it when the
                // user acts on it, not when it appears.
                if let enclaveToken = await UnlockVC.presentAuthAsync(
                    on: presenter,
                    sessionKind: .userPacedFlow,
                    extraAuthUsages: 1
                ) {
                    rootContainerRouter.showSettings(path: [SubwalletsVC(enclaveToken: enclaveToken)])
                }
            }
            return
        }
        if section == .language {
            openAppLanguageSettings()
            return
        }
        guard let path = settingsPath(for: section) else { return }
        rootContainerRouter.showSettings(path: path)
    }
    
    static func showSend(accountContext: AccountContext, prefilledValues: SendPrefilledValues) {
        if accountContext.account.supportsSend != true {
            AppActions.showError(error: DisplayError(text: lang("Read-only account")))
            return
        }
        showSendForm(accountContext: accountContext, prefilledValues: prefilledValues)
    }

    static func showSendForm(accountContext: AccountContext, prefilledValues: SendPrefilledValues) {
        if prefilledValues.nfts?.contains(where: \.isOnSale) == true {
            AppActions.showToast(message: lang("For sale. Cannot be sent and burned"))
            return
        }
        if let jetton = prefilledValues.jetton?.nilIfEmpty {
            guard TokenStore.tokens.values.contains(where: { $0.tokenAddress == jetton }) else {
                AppActions.showError(error: DisplayError(text: lang("Token Not Found")))
                return
            }
        } else if let tokenId = prefilledValues.token?.nilIfEmpty, TokenStore[tokenId] == nil {
            AppActions.showError(error: DisplayError(text: lang("Token Not Found")))
            return
        }
        let sendAccountContext = AccountContext(accountId: accountContext.account.id)
        do {
            let viewController = try SendNavigation.makeViewController(
                accountContext: sendAccountContext,
                prefilledValues: prefilledValues
            )
            viewController.preferredContentSize = sendAndSwapSheetSize
            topViewController()?.present(
                viewController,
                animated: true
            )
        } catch {
            log.fault(
                "Invalid Send entry point: \(error, .public)"
            )
            AppActions.showError(error: error)
        }
    }
    
    static func showSell(accountContext: AccountContext, tokenId: String?) {
        let tokenId = tokenId ?? TONCOIN_TOKEN_ID
        // Every sell entry point funnels here, so a deeplink or a search result cannot open what the buttons hide
        guard !ConfigStore.shared.shouldRestrictSell, getChainByTokenId(tokenId)?.isOfframpSupported == true else {
            AppActions.showError(error: DisplayError(text: lang("Selling is not supported for this token.")))
            return
        }
        let vc = SellVC(accountContext: accountContext, tokenId: tokenId)
        topViewController()?.present(walletActionNavigationController(rootViewController: vc, preferredContentSize: buyAndSellSheetSize), animated: true)
    }

    static func showTokenTrade(accountContext: AccountContext, token: ApiToken, isBuying: Bool, onDismiss: (() -> Void)?) async {
        guard accountContext.account.supportsSwap else {
            await showSwap(accountContext: accountContext, defaultSellingToken: isBuying ? nil : token.tokenId,
                           defaultBuyingToken: isBuying ? token.tokenId : nil, defaultSellingAmount: nil,
                           defaultBuyingAmount: nil, push: nil, isAccountSwitchingAllowed: true, notice: nil, onDismiss: nil)
            onDismiss?()
            return
        }
        guard !isShowingSwap else { return }
        isShowingSwap = true
        defer { isShowingSwap = false }
        let context = AccountContext(accountId: accountContext.account.id)
        let request = ApiSwapDefaultsRequest(accountContext: context, tokenIn: isBuying ? nil : token, tokenOut: isBuying ? token : nil)
        let defaults = (try? await Api.resolveSwapDefaults(request))
            ?? ApiSwapDefaults(tokenIn: request.tokenIn, tokenOut: request.tokenOut)
        guard !Task.isCancelled else { return }
        let vc = SwapVC(accountContext: context, defaults: defaults, tradeDirection: isBuying ? .buy : .sell)
        let nc = walletActionNavigationController(rootViewController: vc, preferredContentSize: sendAndSwapSheetSize)
        nc.onPresentationDismissed = onDismiss
        nc.sheetPresentationController?.detents = [.large()]
        topViewController()?.present(nc, animated: true)
    }

    static func showTokenTradeOfframp(accountContext: AccountContext, amount: TokenAmount, currency: MBaseCurrency) {
        let vc = SellVC(accountContext: accountContext, tokenId: amount.type.tokenId, requestedAmount: amount, requestedCurrency: currency)
        pushIfNeeded(vc, push: true, preferredContentSize: buyAndSellSheetSize)
    }
    
    @discardableResult
    static func showSwap(accountContext: AccountContext, defaultSellingToken: String?, defaultBuyingToken: String?, defaultSellingAmount: Double?, defaultBuyingAmount: Double?, push: Bool?, isAccountSwitchingAllowed: Bool, notice: String?, onDismiss: ((_ isSent: Bool) -> Void)?) async -> Bool {
        // A swap that does not open is left at once, so a screen waiting for it comes back
        if accountContext.account.supportsSwap != true {
            AppActions.showError(error: DisplayError(text: lang("Swap is not supported on this account.")))
            onDismiss?(false)
            return false
        }
        guard !isShowingSwap else { onDismiss?(false); return false }
        isShowingSwap = true
        defer { isShowingSwap = false }

        let swapAccountContext = AccountContext(accountId: accountContext.account.id)
        let request = ApiSwapDefaultsRequest(
            accountContext: swapAccountContext,
            tokenIn: defaultSellingToken.flatMap { TokenStore.getToken(tokenIdOrAddress: $0) },
            tokenOut: defaultBuyingToken.flatMap { TokenStore.getToken(tokenIdOrAddress: $0) }
        )
        if (defaultSellingToken != nil && request.tokenIn == nil) || (defaultBuyingToken != nil && request.tokenOut == nil) {
            AppActions.showError(error: DisplayError(text: lang("Token Not Found")))
            onDismiss?(false)
            return false
        }
        let defaults: ApiSwapDefaults
        if let tokenIn = request.tokenIn, let tokenOut = request.tokenOut {
            defaults = ApiSwapDefaults(tokenIn: tokenIn, tokenOut: tokenOut)
        } else {
            defaults = (try? await Api.resolveSwapDefaults(request))
                ?? ApiSwapDefaults(tokenIn: request.tokenIn, tokenOut: request.tokenOut)
        }
        guard !Task.isCancelled else { onDismiss?(false); return false }
        let swapVC = SwapVC(
            accountContext: swapAccountContext,
            defaults: defaults,
            defaultSellingAmount: defaultSellingAmount,
            defaultBuyingAmount: defaultBuyingAmount,
            isAccountSwitchingAllowed: isAccountSwitchingAllowed,
            notice: notice
        )
        // The swap is replaced by its activity's details once sent, so the sheet keeps the swap screen to ask it
        var onPresentationDismissed: (() -> Void)?
        if let onDismiss {
            onPresentationDismissed = { [swapVC] in onDismiss(swapVC.isSwapSent) }
        }
        var isShown = false
        await withCheckedContinuation { continuation in
            isShown = pushIfNeeded(swapVC, push: push, preferredContentSize: sendAndSwapSheetSize, onPresentationDismissed: onPresentationDismissed) {
                continuation.resume()
            }
        }
        if !isShown { onDismiss?(false) }
        return isShown
    }
    
    static func showTemporaryViewAccount(network: ApiNetwork, addressOrDomainByChain: [String: String]) {
        Task { @MainActor in
            do {
                if addressOrDomainByChain.isEmpty {
                    throw DisplayError(text: lang("$no_valid_view_addresses"))
                }
                // TODO: Show loading indicator
                let account = try await AccountStore.importTemporaryViewAccountOrActivateFirstMatching(network: network, addressOrDomainByChain: addressOrDomainByChain)
                rootContainerRouter.showTemporaryViewAccount(accountId: account.id)
                if network == .testnet {
                    AppActions.showToast(message: lang("Testnet Version"))
                }
            } catch {
                AppActions.showError(error: error)
            }
        }
    }
    
    static func showToast(_ config: ToastConfig) {
        topWViewController()?.showToast(config)
    }
    
    static func showSearch(query: String) {
        RootStateCoordinator.shared.rootHostViewController
            .descendantViewController(of: AdaptiveRootViewController.self)?
            .searchController.showSearch(query: query)
    }

    static func showToken(accountSource: AccountSource, token: ApiToken, isInModal: Bool) {
        if !isInModal,
           let rootViewController = UIApplication.shared.sceneKeyWindow?.rootViewController,
           rootViewController.presentedViewController != nil {
            rootViewController.dismiss(animated: true) {
                showToken(accountSource: accountSource, token: token, isInModal: false)
            }
            return
        }

        guard let navigationController = topWViewController()?.navigationController,
              let source = navigationController.topViewController else { return }
        Task { [weak navigationController, weak source] in
            let tokenVC: TokenVC = await TokenVC(accountSource: accountSource, token: token, isInModal: isInModal)
            guard let navigationController, let source,
                  navigationController.topViewController === source else { return }
            navigationController.pushViewController(tokenVC, animated: true)
            if #available(iOS 18.4, *) {
                TokenSpotlightIndexer.shared.recordOpened(token)
            }
        }
    }

    static func showTokenByAddress(chain: ApiChain, tokenAddress: String) {
        guard AccountStore.accountId != nil else { return }
        guard chain.isSupported else { return }

        Task {
            do {
                let tokenId = try await Api.buildTokenId(chain: chain, tokenAddress: tokenAddress)
                guard let token = TokenStore.getToken(tokenId: tokenId) else {
                    await MainActor.run {
                        AppActions.showError(error: DisplayError(text: lang("$unknown_token_address")))
                    }
                    return
                }
                await MainActor.run {
                    showToken(accountSource: .current, token: token, isInModal: false)
                }
            } catch {
                await MainActor.run {
                    AppActions.showError(error: DisplayError(text: lang("$unknown_token_address")))
                }
            }
        }
    }

    static func showTokenByTokenId(_ tokenId: String) {
        guard let token = TokenStore.getToken(tokenId: tokenId) else {
            AppActions.showError(error: DisplayError(text: lang("$unknown_token_address")))
            return
        }
        showToken(accountSource: .current, token: token, isInModal: false)
    }
    
    static func preloadUpgradeCard() {
        MintCardVC.preloadMedia()
    }

    static func showUpgradeCard(accountContext: AccountContext) {
        log.info("showUpgradeCard")
        guard !ConfigStore.shared.shouldRestrictBuyNfts else { return }
        guard accountContext.config.cardsInfo != nil
                || accountContext.activePromotion?.cardOverlay?.onClickAction == .openMintCardModal else {
            AppActions.openInBrowser(
                URL(string: "https://getgems.io/collection/EQCQE2L9hfwx1V8sgmF9keraHx1rNK9VmgR1ctVvINBGykyM")!,
                title: "My Wallet NFT Cards",
                injectDappConnect: true
            )
            return
        }

        showMintCard(accountContext: accountContext)
    }

    static func showMintCard(accountContext: AccountContext, initialType: ApiMwCardType?, awaitedSwapUntil: Date?) {
        // The card entry points and the mint link all end here, so a link cannot open what the buttons hide
        guard !ConfigStore.shared.shouldRestrictBuyNfts, !(topViewController() is MintCardVC) else { return }
        let vc = MintCardVC(accountContext: accountContext, initialType: initialType, awaitedSwapUntil: awaitedSwapUntil)
        let nc = WNavigationController(rootViewController: vc)
        nc.preferredContentSize = CGSize(width: 580, height: 940)
        if let sheet = nc.sheetPresentationController {
            sheet.detents = [.large()]
            sheet.prefersGrabberVisible = false
            sheet.setOpaqueBackgroundEffect(color: .air.sheetBackground)
        }
        topViewController()?.present(nc, animated: true)
    }
    
    static func showWalletSettings() {
        let vc = WalletSettingsVC()
        let nc = WNavigationController(rootViewController: vc)
        topViewController()?.present(nc, animated: true)
    }
    
    static func transitionToRootState(_ rootState: AppRootState, animationDuration: Double?) {
        RootStateCoordinator.shared.transition(to: rootState, animationDuration: animationDuration)
    }

    private static func settingsPath(for section: AppSettingsSection?) -> [UIViewController]? {
        switch section {
        case nil:
            return []
        case .appearance:
            return [AppearanceSettingsVC()]
        case .security:
            guard AuthSupport.status.requiresAuthorization else { return nil }
            return [SecurityVC()]
        case .subwallets:
            return nil
        case .assets:
            return [AssetsAndActivityVC()]
        case .language:
            return nil
        case .notifications:
            return [NotificationsSettingsVC()]
        case .dapps:
            guard AccountStore.account?.isView != true else { return nil }
            return [ConnectedAppsVC(isModal: false)]
        case .walletVersions:
            guard AccountStore.walletVersionsData?.versions.isEmpty == false else { return nil }
            return [WalletVersionsVC()]
        case .disclaimer:
            return [UseResponsiblyVC()]
        case .about:
            return [AboutVC(showLegalSection: true)]
        case .hiddenNfts:
            return [AssetsAndActivityVC(), HiddenNftsVC()]
        }
    }

    private static func openAppLanguageSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}

// MARK: - Subproject Context

private extension URL {
    func appendingSubprojectContext() -> URL {
        let theme = AppStorageHelper.activeNightMode.rawValue
        let lang = LocalizationSupport.shared.langCode
        let baseCurrency = TokenStore.baseCurrency.rawValue

        let addresses = AccountStore.account?.orderedChains
            .map { "\($0.0.rawValue):\($0.1.address)" }
            .joined(separator: ",")

        var params = "theme=\(theme)&lang=\(lang)&baseCurrency=\(baseCurrency)"
        if let addresses, !addresses.isEmpty {
            params += "&addresses=\(addresses)"
        }

        return URL(string: "\(absoluteString)#\(params)") ?? self
    }
}

// MARK: - Helpers

private let walletActionSheetSize = CGSize(width: 640, height: 700)
private let sendAndSwapSheetSize = CGSize(width: 640, height: 700)
private let buyAndSellSheetSize = CGSize(width: 580, height: 620)

@MainActor private func walletActionNavigationController(rootViewController: UIViewController, preferredContentSize: CGSize = walletActionSheetSize) -> WNavigationController {
    let navigationController = WNavigationController(rootViewController: rootViewController)
    navigationController.preferredContentSize = preferredContentSize
    return navigationController
}

/// Whether `vc` came up; `completion` runs either way. `onPresentationDismissed` runs when a sheet this presents is
/// dismissed; a push presents none and never runs it
@discardableResult
@MainActor private func pushIfNeeded(_ vc: UIViewController, push: Bool?, preferredContentSize: CGSize? = nil, onPresentationDismissed: (() -> Void)? = nil, completion: (() -> Void)? = nil) -> Bool {
    if push == true, let nc = topWViewController()?.navigationController {
        nc.pushViewController(vc, animated: true)
        if nc.transitionCoordinator?.animate(alongsideTransition: nil, completion: { _ in completion?() }) != true {
            completion?()
        }
        return true
    }
    guard let presenter = topViewController() else {
        completion?()
        return false
    }
    let navigationController = WNavigationController(rootViewController: vc)
    if let preferredContentSize {
        navigationController.preferredContentSize = preferredContentSize
    }
    navigationController.onPresentationDismissed = onPresentationDismissed
    presenter.present(navigationController, animated: true, completion: completion)
    return true
}
