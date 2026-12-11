import UIKit
import Dependencies
import SwiftUI
import SwiftNavigation
import ProtectedAction
import WalletContext
import WalletCore
import UIComponents
import UIAssets
import UIToken

/// Pins a flow to its wallet; presentation controllers remain SDK-independent.
@MainActor final class PerpsCoordinator {
    let context: AccountContext
    let store: PerpsStore
    @Dependency(\.accountStore) private var accountStore
    private weak var assetScreenBeingSwitched: UIViewController?
    private var externalMarketObservation: ObserveToken?
    private weak var home: PerpsHomeVC?
    private var homeSnapshotLoading = PerpsInitialLoadingState()
    private var homeMarketLoading = PerpsInitialLoadingState()
    private var homeHistoryLoading = PerpsInitialLoadingState()
    private let prefetchStories: @MainActor ([ApiPerpsOnboardingStory]) async -> Bool
    private var onboardingPrefetch: (id: UUID, onboarding: ApiPerpsOnboarding)?
    private(set) var isPreparingBalanceWithdrawal = false
    private var isRetryingSnapshot = false

    init(accountId: String, store: PerpsStore = .shared,
         prefetchStories: @escaping @MainActor ([ApiPerpsOnboardingStory]) async -> Bool = { await PerpsStoryMediaCache.shared.prefetch($0) }) {
        context = AccountContext(accountId: accountId)
        self.store = store
        self.prefetchStories = prefetchStories
        context.onAccountDeleted = { [weak self] in
            self?.setVisible(false)
            self?.home?.navigationController?.dismiss(animated: true)
        }
    }

    func makeHome() -> UIViewController {
        let accountId = context.accountId
        homeSnapshotLoading = .init()
        homeMarketLoading = .init()
        homeHistoryLoading = .init()
        OperationsStore.shared.load(accountId: accountId)
        let controller = PerpsHomeVC(data: homeDisplayData()) { [self] action in
            guard let home else { return }
            switch action {
            case .refresh: retrySnapshot()
            case .allPositions: showAllPositions()
            case .withdrawBalance: showBalanceWithdrawal(from: home)
            case .position(let id): showPosition(id, from: home)
            case .marketToken(_, let id): showMarket(id, from: home)
            case .marketSection(let id):
                guard let section = PerpsHomeAdapter.home(store: store, accountId: accountId, previewMarkets: false).marketSections.first(where: { $0.id == id }) else { return }
                var loading = PerpsInitialLoadingState()
                let render: () -> [MarketItemDisplayData] = { [store] in
                    let tokens = PerpsHomeAdapter.home(store: store, accountId: accountId, previewMarkets: false)
                        .marketSections.first { $0.id == id }?.tokens ?? []
                    let isStale = loading.update(isStale: store.isMarketStale(), hasData: store.market != nil)
                    return tokens.map { token in
                        var token = token
                        token.isStale = isStale
                        return token
                    }
                }
                let list = MarketTokenListVC(title: section.title, tokens: render()) { [self, weak home] token in
                    if let home { showMarket(token.id, from: home) }
                }
                list.onVisibilityChanged = { [weak self] in self?.setVisible($0) }
                list.observe { [weak list] in list?.update(tokens: render()) }
                home.navigationController?.pushViewController(list, animated: true)
            case .activity(let id): showFill(id, from: home)
            }
        }
        home = controller
        controller.observe { [weak controller, weak self] in
            guard let self else { return }
            controller?.update(data: homeDisplayData())
        }
        controller.onLoadMoreActivity = { [store, context] in Task { await store.loadMoreHistory(accountId: context.accountId) } }
        controller.onVisibilityChanged = { [self] in setVisible($0) }
        controller.onOpenOnboarding = { [weak controller, store] source in
            guard let controller, controller.presentedViewController == nil else { return }
            let stories = PerpsOnboarding.makeViewController(onboarding: store.market?.onboarding)
            stories.presentationSource = source
            controller.present(stories, animated: true)
        }
        controller.onDismissOnboarding = { [context] in
            context.settings.dismissHomeBanner(id: PerpsOnboarding.bannerID)
        }
        return controller
    }

    func showAllPositions() {
        guard let home else { return }
        var loading = PerpsInitialLoadingState()
        let render: () -> PerpsPositionsDisplayData = { [store, context] in
            var data = PerpsHomeAdapter.positions(store: store, accountId: context.accountId, isViewOnly: context.account.isView)
            data.isStale = loading.update(isStale: data.isStale, hasData: store.snapshots[context.accountId] != nil)
            return data
        }
        let list = PerpsPositionsVC(data: render()) { [self, weak home] action in
            switch action {
            case .position(let id): if let home { showPosition(id, from: home) }
            case .refresh: Task { await store.reconcile(accountId: context.accountId) }
            default: break
            }
        }
        list.observe { [weak list] in list?.update(data: render()) }
        list.onVisibilityChanged = { [self] in setVisible($0) }
        home.navigationController?.pushViewController(list, animated: true)
    }

    func showExternalMarket(_ id: String, from origin: UIViewController) {
        showMarket(id, from: origin)
        followExternalScreen(from: origin)
    }

    /// A position opened from outside Futures, as Home opens its positions, in that screen's own navigation
    func showExternalPosition(_ id: String, from origin: UIViewController) {
        showPosition(id, from: origin)
        followExternalScreen(from: origin)
    }

    /// Futures screens pushed from outside Futures go back to `origin` once Futures stops being supported
    private func followExternalScreen(from origin: UIViewController) {
        externalMarketObservation = observe { [weak origin, store] in
            guard !store.isSupported, let origin, let navigation = origin.navigationController,
                  let index = navigation.viewControllers.firstIndex(of: origin),
                  let first = navigation.viewControllers.dropFirst(index + 1).first,
                  first is PerpsPositionVC || first is PerpsMarketVC else { return }
            if navigation.presentedViewController != nil { navigation.dismiss(animated: false) }
            navigation.popToViewController(origin, animated: false)
        }
    }

    func showMarket(_ id: String, from origin: UIViewController) {
        if let position = store.snapshots[context.accountId]?.positions.first(where: { $0.assetId == id }) {
            showPosition(position.id, from: origin)
            return
        }
        guard let controller = makeMarket(id) else { return }
        origin.navigationController?.pushViewController(controller, animated: true)
    }

    private func makeMarket(_ id: String, chart existing: PerpsChartSelection? = nil) -> PerpsMarketVC? {
        guard let asset = asset(id) else { return nil }
        let chart = existing ?? PerpsChartSelection(store: store, assetId: id)
        var snapshotLoading = PerpsInitialLoadingState()
        weak var screen: PerpsMarketVC?
        let render: () -> PerpsMarketDisplayData = { [store, context] in
            var data = PerpsSDKAdapter.market(store.asset(id: id) ?? asset,
                canTrade: PerpsAvailability.canTrade(context.account, store: store), period: chart.period, history: chart.history,
                tradingUnavailableReason: PerpsAvailability.tradingUnavailableReason(context.account, store: store))
            data.applyAccountAvailability(context.account, store: store)
            data.applyRegionLimit(context.account, asset: store.asset(id: id) ?? asset, store: store)
            data.isHistoryRestored = chart.isRestored()
            data.isStale = snapshotLoading.update(isStale: store.isMarketStale(), hasData: store.market != nil)
            data.operations = OperationsPresentation.shared.makeBanners(accountId: context.accountId) { $0.order?.assetId == id }
            return data
        }
        let load: (ApiPriceHistoryPeriod) -> Void = { selected in
            chart.select(selected) { screen?.update(data: render()) }
        }
        let controller = PerpsMarketVC(accountId: context.accountId, data: render(), onSelectPeriod: load) { [self] side in
            guard let screen else { return }
            showOrder(asset: asset, side: side, from: screen)
        }
        screen = controller
        controller.onVisibilityChanged = { [self] in setVisible($0) }
        controller.onOpenOnboarding = { [weak controller, store] source in
            guard let controller, controller.presentedViewController == nil else { return }
            let stories = PerpsOnboarding.makeViewController(onboarding: store.market?.onboarding)
            stories.presentationSource = source
            controller.present(stories, animated: true)
        }
        controller.observe { [weak controller, self] in
            guard let controller else { return }
            if let position = store.snapshots[context.accountId]?.positions.first(where: { $0.assetId == id }) {
                switchAssetScreen(from: controller) { [self] in makePosition(position.id, chart: chart) }
            } else {
                controller.update(data: render())
            }
        }
        load(chart.period)
        Task { await store.refreshAsset(accountId: context.accountId, assetId: id) }
        return controller
    }

    func showPosition(_ id: String, from origin: UIViewController) {
        guard let controller = makePosition(id) else { return }
        origin.navigationController?.pushViewController(controller, animated: true)
    }

    private func makePosition(_ id: String, chart existing: PerpsChartSelection? = nil) -> PerpsPositionVC? {
        guard let position = position(id), let asset = asset(position.assetId) else { return nil }
        weak var screen: PerpsPositionVC?
        let chart = existing ?? PerpsChartSelection(store: store, assetId: asset.id)
        var snapshotLoading = PerpsInitialLoadingState()
        var marketLoading = PerpsInitialLoadingState()
        var historyLoading = PerpsInitialLoadingState()
        let render: () -> PerpsPositionDisplayData = { [store, context] in
            let current = store.snapshots[context.accountId]?.positions.first { $0.id == id }
            let fills = store.fills(accountId: context.accountId, assetId: asset.id)
            var data = PerpsSDKAdapter.position(current ?? position, asset: store.asset(id: asset.id) ?? asset,
                fills: fills ?? [], canTrade: PerpsAvailability.canTrade(context.account, store: store) && current != nil,
                canClose: PerpsAvailability.canTrade(context.account, store: store, for: .close) && current != nil,
                history: chart.history, tradingUnavailableReason: PerpsAvailability.tradingUnavailableReason(context.account, store: store))
            data.market.applyAccountAvailability(context.account, store: store)
            data.market.applyRegionLimit(context.account, asset: store.asset(id: asset.id) ?? asset, store: store)
            data.isCloseLocked = data.market.regionLimit != nil
                && PerpsAvailability.regionLimit(context.account, store: store, for: .close) != nil
            data.market.period = chart.period
            data.market.isHistoryRestored = chart.isRestored()
            data.market.isStale = snapshotLoading.update(isStale: store.isSnapshotStale(accountId: context.accountId),
                                                         hasData: store.snapshots[context.accountId] != nil)
            data.isCurrentPriceStale = marketLoading.update(isStale: store.isMarketStale(), hasData: store.market != nil)
            data.isActivityStale = historyLoading.update(isStale: store.isHistoryStale(accountId: context.accountId),
                                                         hasData: fills != nil)
            if current == nil { data.equity.optionalAmount = nil }
            data.activities = PerpsTradeActivity.makeOperations(accountId: context.accountId, assetId: asset.id) + data.activities
            data.market.operations = OperationsPresentation.shared.makeBanners(accountId: context.accountId) { $0.order?.assetId == asset.id }
            return data
        }
        let load: (ApiPriceHistoryPeriod) -> Void = { selected in
            chart.select(selected) { screen?.update(data: render()) }
        }
        let controller = PerpsPositionVC(accountId: context.accountId, data: render(), onSelectPeriod: load) { [self] action in
            guard let screen else { return }
            switch action {
            case .edit:
                guard let current = self.position(id) else { return }
                showOrder(asset: asset, side: current.side, position: current, from: screen)
            case .close:
                showClose(id, asset: asset, from: screen)
            case .activity(let id): showFill(id, from: screen)
            }
        }
        controller.onLoadMoreActivity = { [store, context] in
            Task { await store.refreshAsset(accountId: context.accountId, assetId: asset.id, loadMore: true) }
        }
        screen = controller
        controller.onVisibilityChanged = { [self] in setVisible($0) }
        controller.observe { [weak controller, self] in
            guard let controller else { return }
            // The store keeps the last complete read, so a position missing from it has closed
            if let snapshot = store.snapshots[context.accountId], !snapshot.positions.contains(where: { $0.id == id }) {
                switchAssetScreen(from: controller) { [self] in makeMarket(asset.id, chart: chart) }
            } else {
                controller.update(data: render())
            }
        }
        load(chart.period)
        Task { await store.refreshAsset(accountId: context.accountId, assetId: asset.id) }
        return controller
    }

    /// The review of closing the whole position, over its screen
    private func showClose(_ id: String, asset: ApiPerpsAsset, from screen: PerpsPositionVC, onPresented: (() -> Void)? = nil) {
        guard !presentPendingOperation(from: screen, assetId: asset.id, kind: "close") else { return }
        guard canTrade(assetId: asset.id, kind: "close"), !screen.isPreparingClose, let current = position(id) else { return }
        screen.isPreparingClose = true
        Task {
            defer { screen.isPreparingClose = false }
            do {
                try await showCloseReview(asset: asset, position: current, from: screen, onPresented: onPresented)
            } catch { AppActions.showError(error: PerpsExecutionError(message: PerpsFormatting.error(error))) }
        }
    }

    /// Retries an order that stopped from where it was made: the market or the position comes up, with the form of the
    /// order over it, filled in with what the order asked for, or the review of the close for a close. `onPresented` runs
    /// once it has come up, or the market in place of a position there is nothing left to change of.
    func retryOrder(_ order: ApiOperation.PerpsOrder, from origin: UIViewController, onPresented: @escaping () -> Void) {
        // Without the account's positions, one that is open would read as gone
        guard store.snapshots[context.accountId] != nil, let asset = asset(order.assetId) else {
            Task { [self, weak origin] in
                await store.refresh(accountId: context.accountId, includesHistory: false)
                guard let origin, origin.viewIfLoaded?.window != nil else { return }
                guard store.snapshots[context.accountId] != nil, asset(order.assetId) != nil else {
                    AppActions.showError(error: PerpsExecutionError(message: lang("PerpsUnavailable")))
                    return
                }
                retryOrder(order, from: origin, onPresented: onPresented)
            }
            return
        }
        let current = store.snapshots[context.accountId]?.positions.first { $0.assetId == order.assetId }
        let showsAsset: (UIViewController?) -> Bool = { screen in
            let tokenId = PerpsFormatting.token(asset).tokenId
            switch screen {
            case let market as PerpsMarketVC: return market.accountId == self.context.accountId && market.tokenId == tokenId
            case let position as PerpsPositionVC: return position.accountId == self.context.accountId && position.tokenId == tokenId
            default: return false
            }
        }
        let present = { [self] (screen: UIViewController) in
            switch order.kind {
            case "close":
                guard let current, let screen = screen as? PerpsPositionVC else {
                    onPresented()
                    return
                }
                showClose(current.id, asset: asset, from: screen, onPresented: onPresented)
            // An order to add to a position gone since, as one closed or liquidated, opens it again with what it was to add
            case "open" where current == nil, "increase" where current == nil:
                let side: PerpsTradeDirection = order.side == "short" ? .short : .long
                let prefill = PerpsOrderPrefill(amount: order.amount, leverage: order.leverage, depositTokenId: order.deposit?.tokenId)
                presentOrder(makeOrder(asset: asset, side: side, prefill: prefill), from: screen, onPresented: onPresented)
            case "open", "increase", "reduce":
                guard let current else {
                    onPresented()
                    return
                }
                let prefill = PerpsOrderPrefill(changing: current.collateral, by: order)
                presentOrder(makeOrder(asset: asset, side: current.side, position: current, prefill: prefill), from: screen,
                             onPresented: onPresented)
            default:
                break
            }
        }
        let top = origin.navigationController?.topViewController ?? origin
        if showsAsset(top) {
            present(top)
            return
        }
        showExternalMarket(asset.id, from: top)
        // Once the screen of the asset has come in and settled, however long its push takes
        Task { @MainActor in
            for _ in 0..<20 {
                try? await Task.sleep(for: .milliseconds(100))
                guard let screen = top.navigationController?.topViewController, showsAsset(screen),
                      screen.transitionCoordinator == nil, screen.presentedViewController == nil else { continue }
                present(screen)
                return
            }
        }
    }

    private func presentOrder(_ controller: PerpsOrderVC, from origin: UIViewController, onPresented: () -> Void) {
        guard origin.presentedViewController == nil else { return }
        origin.present(WNavigationController(rootViewController: controller), animated: true)
        onPresented()
    }

    /// Runs after the observation that noticed the change, and after any push or pop already under way.
    private func switchAssetScreen(from current: UIViewController, to makeNext: @escaping () -> UIViewController?) {
        guard assetScreenBeingSwitched !== current else { return }
        assetScreenBeingSwitched = current
        DispatchQueue.main.async { [self, weak current] in
            guard let current, let navigation = current.navigationController else { return }
            // Checked first: a swipe back that gets cancelled returns the screen to the stack
            if let transition = navigation.transitionCoordinator, navigation.presentedViewController == nil,
               transition.animate(alongsideTransition: nil, completion: { [self, weak current] _ in
                   assetScreenBeingSwitched = nil
                   if let current { switchAssetScreen(from: current, to: makeNext) }
               }) {
                return
            }
            guard navigation.viewControllers.contains(current), let next = makeNext() else {
                assetScreenBeingSwitched = nil
                return
            }
            Task { [self] in
                await navigation.switchAssetScreen(current, to: next)
                assetScreenBeingSwitched = nil
            }
        }
    }

    func showAgentTrade(_ ticket: ApiAgentV2FuturesTrade, from origin: UIViewController) async throws {
        await store.refresh(accountId: context.accountId, includesHistory: false, force: true)
        guard AirLauncher.isAppUnlocked, origin.viewIfLoaded?.window != nil,
              origin.navigationController?.topViewController === origin, origin.presentedViewController == nil else { return }
        guard accountStore.account?.id == ticket.accountId, let asset = asset(ticket.assetId),
              let snapshot = store.snapshots[ticket.accountId], store.snapshotErrors[ticket.accountId] == nil,
              !store.isSnapshotStale(accountId: ticket.accountId) else {
            throw DisplayError(text: lang("This action is no longer available."))
        }
        let kind = ticket.kind == .edit ? "reduce" : ticket.kind.rawValue
        guard canTrade(assetId: asset.id, kind: kind) else {
            throw DisplayError(text: lang(regionRefusalCode(kind: kind) ?? "PerpsUnavailable"))
        }
        let position = snapshot.positions.first { $0.assetId == asset.id }
        if ticket.kind == .open {
            guard position == nil else { throw DisplayError(text: lang("PerpsPositionExists")) }
            guard let side = ticket.side, ticket.leverage.map({ $0 <= asset.maxLeverage }) != false else {
                throw DisplayError(text: lang("This action is no longer available."))
            }
            let prefill = PerpsOrderPrefill(amount: ticket.collateralUsdc ?? "", leverage: ticket.leverage)
            showOrder(asset: asset, side: side, prefill: prefill, from: origin)
        } else {
            guard let position, ticket.side == nil || ticket.side == position.side else {
                throw DisplayError(text: lang("PerpsPositionChanged"))
            }
            if ticket.kind == .close {
                try await showCloseReview(asset: asset, position: position, from: origin, agentAccountId: ticket.accountId)
            } else {
                showOrder(asset: asset, side: position.side, position: position, from: origin)
            }
        }
    }

    private func showCloseReview(asset: ApiPerpsAsset, position: ApiPerpsAccountPosition, from origin: UIViewController,
                                 agentAccountId: String? = nil, onPresented: (() -> Void)? = nil) async throws {
        let activeAccountId = agentAccountId ?? accountStore.accountId
        let draft = ApiPerpsDraft(assetId: asset.id, side: position.side, amount: "0",
                                  leverage: position.raw.leverage.value, editing: true, close: true, slippage: store.slippage)
        let quote = try await store.client.prepare(context.accountId, draft)
        guard agentAccountId == nil || AirLauncher.isAppUnlocked,
              origin.viewIfLoaded?.window != nil, origin.navigationController?.topViewController === origin,
              origin.presentedViewController == nil else { return }
        guard accountStore.accountId == activeAccountId, canTrade(assetId: asset.id, kind: "close"),
              store.snapshotErrors[context.accountId] == nil, let current = self.position(position.id),
              current.side == position.side, current.size == position.size, current.raw.entryPx == position.raw.entryPx,
              quote.accountId == context.accountId, quote.assetId == asset.id, quote.kind == "close",
              quote.side == current.side, quote.previousSize == current.size else {
            throw DisplayError(text: lang(regionRefusalCode(kind: "close") ?? "PerpsPositionChanged"))
        }
        showReview(quote, draft: draft, asset: asset, from: origin, presented: true)
        onPresented?()
    }

    private func showOrder(asset: ApiPerpsAsset, side: PerpsTradeDirection, position: ApiPerpsAccountPosition? = nil,
                           prefill: PerpsOrderPrefill? = nil, from origin: UIViewController) {
        // The screen is about to become this position's, which has no Long or Short.
        guard position != nil || store.snapshots[context.accountId]?.positions.contains(where: { $0.assetId == asset.id }) != true else { return }
        let entryKind = position == nil ? "open" : "reduce"
        guard !presentPendingOperation(from: origin, assetId: asset.id, kind: entryKind) else { return }
        guard canTrade(assetId: asset.id, kind: entryKind), let asset = self.asset(asset.id) else { return }
        let controller = makeOrder(asset: asset, side: side, position: position, prefill: prefill)
        origin.present(WNavigationController(rootViewController: controller), animated: true)
    }

    func makeOrder(asset: ApiPerpsAsset, side: PerpsTradeDirection, position: ApiPerpsAccountPosition? = nil,
                   prefill: PerpsOrderPrefill? = nil) -> PerpsOrderVC {
        let entryKind = position == nil ? "open" : "reduce"
        let input = PerpsOrderInput(amount: prefill.map { PerpsSDKAdapter.currentInput($0.amount).text }
                                        ?? position.map { PerpsSDKAdapter.currentInput($0.collateral).text } ?? "",
                                    leverage: prefill?.leverage ?? position?.raw.leverage.value ?? min(2, asset.maxLeverage),
                                    intent: prefill == nil && position != nil ? .current : .amount)
        let balances = { [context, store] in
            var wallet = context.balances[PerpsSDKAdapter.usdc.tokenId].map { bigIntToDoubleString($0, decimals: PerpsSDKAdapter.usdc.decimals) }
            #if DEBUG
            // The sample account pays from the sample wallet
            if store.isUsingDemoClient { wallet = String(PERPS_SAMPLE_WALLET_USDC) }
            #endif
            return PerpsSDKAdapter.FundingBalances(wallet: wallet, hyperliquid: store.snapshots[context.accountId]?.spendableUsdcByDex?[asset.dex])
        }
        var data = PerpsSDKAdapter.order(asset: asset, account: context.account, side: side, input: input, position: position,
                                         balances: balances())
        data.status = .loading
        weak var screen: PerpsOrderVC?
        var generation = UUID()
        let controller = PerpsOrderVC(data: data, loadLeverageEstimate: { [self] input in
            let draft = PerpsSDKAdapter.draft(assetId: asset.id, side: side, input: input, isEditing: false)
            return PerpsSDKAdapter.leverageEstimate(try await store.client.leverageEstimate(context.accountId, draft))
        }, loadEstimate: { [self] input in
            let draft = PerpsSDKAdapter.draft(assetId: asset.id, side: side, input: input, isEditing: position != nil,
                                              currentCollateral: position?.collateral)
            let quote = try await store.client.preview(context.accountId, draft)
            return PerpsSDKAdapter.order(asset: self.asset(asset.id) ?? asset, account: context.account, side: side,
                                         input: input, position: position, quote: quote, balances: balances())
        }, onSelectAccount: { [store, accountStore] accountId in
            guard position == nil, let screen, let navigation = screen.navigationController,
                  navigation.topViewController === screen else { return }
            generation = UUID()
            try await accountStore.activateAccount(accountId: accountId)
            guard navigation.topViewController === screen else { return }
            let coordinator = PerpsCoordinator(accountId: accountId, store: store)
            let next = coordinator.makeOrder(asset: asset, side: side)
            navigation.setViewControllers([next], animated: false)
        }) { [self] request in
            let buyToken: ApiToken? = switch request.action {
            case .buyUsdc: PerpsSDKAdapter.usdc
            case .buyEth: TokenStore.tokens[ARBITRUM_TOKEN_ID] ?? .ARBITRUM
            case .buyDepositToken(let token): token
            default: nil
            }
            if let buyToken {
                screen?.setEstimateRefreshSuspended(true)
                Task { [context, weak screen] in
                    await AppActions.showTokenTrade(accountContext: context, token: buyToken, isBuying: true, onDismiss: { [weak screen] in
                        screen?.refreshFunding()
                        screen?.setEstimateRefreshSuspended(false)
                    })
                }
                return
            }
            let requestID = UUID(); generation = requestID
            Task { [self] in
                if request.action == .amountChanged || request.action == .leverageChanged {
                    try? await Task.sleep(for: .milliseconds(300))
                    guard generation == requestID else { return }
                }
                let input = request.input
                var draft = PerpsSDKAdapter.draft(assetId: asset.id, side: side, input: input, isEditing: position != nil,
                                              currentCollateral: position?.collateral)
                draft.slippage = store.slippage
                var requirements: ApiPerpsFundingRequirements?
                do {
                    if store.snapshots[context.accountId] == nil {
                        await store.refresh(accountId: context.accountId, includesHistory: false)
                        guard generation == requestID else { return }
                    }
                    let isEmptyOpening = position == nil && !input.hasAmount && input.fraction == nil
                    if request.action == .refreshFunding || isEmptyOpening || data.fundingRequirement != nil {
                        requirements = try await store.client.fundingRequirements(context.accountId, draft)
                        guard generation == requestID, let screen else { return }
                        guard canTrade(assetId: asset.id, kind: entryKind) else {
                            throw PerpsExecutionError(message: regionRefusalCode(kind: entryKind)
                                ?? self.asset(asset.id)?.tradingAvailability?.reason ?? "PerpsUnavailable")
                        }
                        if isEmptyOpening || requirements?.needsUsdc == true || requirements?.needsEth == true
                            || (request.action == .refreshFunding && position != nil && input.intent == .current) {
                            data = PerpsSDKAdapter.order(asset: asset, account: context.account, side: side,
                                input: input, position: position, fundingRequirements: requirements, balances: balances())
                            _ = screen.update(data: data, for: request)
                            return
                        }
                    }
                    let quote = try await (request.action == .review ? store.client.prepare : store.client.preview)(context.accountId, draft)
                    guard generation == requestID, let screen else { return }
                    let kind = quote.kind == "unchanged" ? entryKind : quote.kind
                    guard canTrade(assetId: asset.id, kind: kind) else {
                        throw PerpsExecutionError(message: store.pendingOperation(accountId: context.accountId, assetId: asset.id, kind: quote.kind) != nil
                            ? "PerpsOperationPending" : regionRefusalCode(kind: kind) ?? self.asset(asset.id)?.tradingAvailability?.reason ?? "PerpsUnavailable")
                    }
                    data = PerpsSDKAdapter.order(asset: asset, account: context.account, side: side, input: input,
                                                 position: position, quote: quote, fundingRequirements: requirements,
                                                 balances: balances())
                    _ = screen.update(data: data, for: request)
                    if request.action == .review && quote.kind != "unchanged" { showReview(quote, draft: draft, asset: asset, from: screen) }
                } catch {
                    let isDepositShortfall = (error as? SdkError)?.backendMessage == "PerpsInsufficientDeposit"
                    if requirements == nil, !isDepositShortfall, String(describing: error).contains("PerpsInsufficient") {
                        requirements = try? await store.client.fundingRequirements(context.accountId, draft)
                    }
                    guard generation == requestID else { return }
                    data = PerpsSDKAdapter.order(asset: asset, account: context.account, side: side,
                        input: input, position: position, fundingRequirements: requirements, balances: balances())
                    // A minimum amount is told in the token the order pays with
                    let payment = input.deposit.map { deposit in
                        PerpsFormatting.Payment(symbol: PerpsSDKAdapter.walletToken(deposit)?.symbol ?? deposit.symbol,
                                                priceUsd: deposit.priceUsd)
                    }
                    if data.fundingRequirement == nil {
                        data.status = .unavailable(PerpsFormatting.error(error, payment: payment), isDepositShortfall: isDepositShortfall)
                    }
                    _ = screen?.update(data: data, for: request)
                }
            }
        }
        screen = controller
        var lastBalances = context.balances
        // A new position, or one being increased, is paid for with the wallet's token the order can take that is worth
        // the most, USDC unless another is worth more, once the catalogue of those tokens is in
        var isFundingPreselected = false
        controller.observe { [weak controller, context, store] in
            guard let controller else { return }
            controller.setDepositCatalogue(store.depositAssets)
            if !isFundingPreselected, !store.depositAssets.isEmpty, let tokenId = prefill?.depositTokenId {
                // A retried order pays as it did
                isFundingPreselected = true
                controller.preselectFunding(tokenId: tokenId)
            }
            if !isFundingPreselected, !store.depositAssets.isEmpty {
                isFundingPreselected = true
                var isDemo = false
                #if DEBUG
                // The sample account pays from the sample wallet's USDC
                isDemo = store.isUsingDemoClient
                #endif
                let balances = context.balances
                if !isDemo {
                    let usdc = balances[PerpsSDKAdapter.usdc.tokenId]
                        .flatMap { Double(bigIntToDoubleString($0, decimals: PerpsSDKAdapter.usdc.decimals)) } ?? 0
                    let values = store.depositAssets.compactMap { asset -> (tokenId: String, value: Double)? in
                        guard let token = PerpsSDKAdapter.walletToken(asset), let balance = balances[token.tokenId], balance > 0,
                              let amount = Double(bigIntToDoubleString(balance, decimals: token.decimals)) else { return nil }
                        return (token.tokenId, amount * asset.priceUsd)
                    }
                    if let largest = values.max(by: { $0.value < $1.value }), largest.value > usdc {
                        controller.preselectFunding(tokenId: largest.tokenId)
                    }
                }
            }
            let balances = context.balances
            let depositTokenId = controller.depositShortfallTokenId
            let hasFundingBalanceChanged = balances[PerpsSDKAdapter.usdc.tokenId] != lastBalances[PerpsSDKAdapter.usdc.tokenId]
                || balances[ARBITRUM_TOKEN_ID] != lastBalances[ARBITRUM_TOKEN_ID]
                || depositTokenId.map { balances[$0] != lastBalances[$0] } == true
            lastBalances = balances
            guard hasFundingBalanceChanged else { return }
            controller.refreshBlockedFunding()
        }
        // An order opened from another screen, as the agent's, streams the price of its title too
        controller.onVisibilityChanged = { [weak controller, store] visible in
            guard let controller else { return }
            store.watchPrices(visible, by: controller)
        }
        controller.observe { [weak controller, store] in
            guard let markPx = store.asset(id: asset.id)?.context.markPx else { return }
            controller?.showPrice(PerpsFormatting.money(markPx))
        }
        Task { [store] in await store.loadDepositAssets() }
        return controller
    }

    private func showReview(_ initialQuote: ApiPerpsQuote, draft initialDraft: ApiPerpsDraft, asset: ApiPerpsAsset, from origin: UIViewController, presented: Bool = false) {
        var quote = initialQuote
        #if DEBUG
        quote = PerpsDemo.shared.shortenExpiry(of: quote)
        #endif
        var draft = initialDraft
        var data = PerpsSDKAdapter.review(quote, asset: asset)
        weak var screen: PerpsOrderReviewVC?
        var latestRefresh = UUID()
        /// Returns whether the screen shows the new quote. A quote the user asked for with another slippage brings no row
        /// about updated prices.
        @discardableResult func refreshReview(for request: PerpsOrderReviewRequest?, isSlippageChange: Bool = false) async -> Bool {
            let refresh = UUID()
            latestRefresh = refresh
            // A quote asked for before another one, such as one that expired just before the user picked another slippage,
            // must not replace it. One a confirmation waits for always answers it.
            let isSuperseded = { request == nil && latestRefresh != refresh }
            do {
                let refreshed = try await store.client.prepare(context.accountId, draft)
                guard !isSuperseded() else { return false }
                guard quote.accountId == refreshed.accountId, quote.assetId == refreshed.assetId,
                      quote.kind == refreshed.kind, quote.side == refreshed.side, quote.previousSize == refreshed.previousSize,
                      quote.previousLeverage == refreshed.previousLeverage, quote.isCross == refreshed.isCross else {
                    var unavailable = data
                    unavailable.status = .positionChanged
                    _ = screen?.update(data: unavailable, for: request)
                    return false
                }
                var updated = PerpsSDKAdapter.review(refreshed, asset: self.asset(asset.id) ?? asset)
                updated.arePricesUpdated = !isSlippageChange
                guard screen?.update(data: updated, for: request) == true else { return false }
                quote = refreshed
                #if DEBUG
                quote = PerpsDemo.shared.shortenExpiry(of: quote)
                #endif
                data = updated
                return true
            } catch {
                guard !isSuperseded() else { return false }
                var unavailable = data
                unavailable.status = orderReviewFailure(code: (error as? SdkError)?.backendMessage, message: PerpsFormatting.error(error))
                _ = screen?.update(data: unavailable, for: request)
                return false
            }
        }
        // The quote binds the order to its slippage, so another one asks for a new quote, and later orders keep it
        let changeSlippage: (Double) -> Void = { [self] slippage in
            guard let screen, slippage != data.slippage else { return }
            var loading = data
            loading.slippage = slippage
            loading.status = .loading
            guard screen.update(data: loading) else { return }
            store.slippage = slippage
            draft.slippage = slippage
            data.slippage = slippage
            Task { await refreshReview(for: nil, isSlippageChange: true) }
        }
        let controller = PerpsOrderReviewVC(data: data, onSlippageChange: changeSlippage) { [self] request in
            guard let screen else { return }
            Task { [self] in
                guard canTrade(assetId: asset.id, kind: quote.kind) else {
                    var unavailable = data
                    unavailable.status = .unavailable(store.pendingOperation(accountId: context.accountId, assetId: asset.id, kind: quote.kind) != nil
                        ? lang("PerpsOperationPending")
                        : PerpsAvailability.tradingUnavailableReason(context.account, store: store, for: PerpsOperationScope(kind: quote.kind))
                            ?? lang(self.asset(asset.id)?.tradingAvailability?.reason ?? "PerpsUnavailable"))
                    _ = screen.update(data: unavailable, for: request)
                    return
                }
                // The user expects the code screen, so a dialog says why the review came back instead
                if quote.expiresAt <= Int64(Date().timeIntervalSince1970 * 1000) {
                    if await refreshReview(for: request) { Self.showPricesUpdated(on: screen) }
                    return
                }
                guard await acceptRiskDisclosure(kind: quote.kind, from: screen) else {
                    _ = screen.update(data: data, for: request)
                    return
                }
                // Reading the disclosure can outlast the quote
                if quote.expiresAt <= Int64(Date().timeIntervalSince1970 * 1000) {
                    if await refreshReview(for: request) { Self.showPricesUpdated(on: screen) }
                    return
                }
                // Authentication must authorize this exact displayed quote, even if it expires while entering the code.
                let reviewedQuote = quote
                let movesFunds = PerpsSDKAdapter.movesFunds(reviewedQuote)
                // An order that moves funds goes on after the passcode: its toast says what it has set out to do, the
                // banners follow it, and a toast at the end says how it went
                var header = PerpsTradeConfirmationHeader(data: data)
                header.namesPositionInToast = !movesFunds
                let outcome = await confirmReviewed(header: header, movesFunds: movesFunds,
                                                    successColors: Self.successColors(data, unrealizedPnl: store.snapshots[context.accountId]?
                                                        .positions.first { $0.assetId == asset.id }?.raw.unrealizedPnl),
                                                    successTitle: movesFunds ? data.startedTitle : data.mode.completedTitle,
                                                    from: screen,
                                                    reviewChanged: Self.pricesUpdatedError) { [self] token in
                    try await store.execute(quote: reviewedQuote, enclaveToken: token)
                } replacement: { [self] operation in
                    guard let controller = makeOperationReceipt(operation, asset: asset) else { return nil }
                    return Replacement(viewController: controller, animateAlongside: { [weak controller] in
                        controller?.animateToCollapsed()
                    })
                }
                switch outcome {
                case .finished:
                    break
                case .needsReview:
                    await refreshReview(for: request)
                case .failed(let message, let code):
                    var restored = data
                    restored.status = orderReviewFailure(code: code, message: message)
                    _ = screen.update(data: restored, for: request)
                case .cancelled:
                    if quote.expiresAt <= Int64(Date().timeIntervalSince1970 * 1000) {
                        await refreshReview(for: request)
                    } else {
                        _ = screen.update(data: data, for: request)
                    }
                }
            }
        }
        screen = controller
        // As in Classic, a quote that expires on screen is asked for again, so the prices the user confirms are current.
        // An update a confirmation waits for is left to it, so the next try comes a little later.
        Task { [weak screen] in
            while !Task.isCancelled {
                let expiresIn = Double(quote.expiresAt) / 1_000 - Date().timeIntervalSince1970
                try? await Task.sleep(for: .seconds(max(expiresIn + 1, 5)))
                guard let screen else { return }
                guard screen.viewIfLoaded?.window != nil, quote.expiresAt <= Int64(Date().timeIntervalSince1970 * 1_000) else { continue }
                await refreshReview(for: nil)
            }
        }
        if presented {
            origin.present(WNavigationController(rootViewController: controller), animated: true)
        } else {
            origin.navigationController?.pushViewController(controller, animated: true)
        }
    }

    /// The light of a trade's success toast: a long opens green and a short red, and a close or a reduction lights as it
    /// comes out, as the close's result and the position's profit or loss show, green at a profit and red at a loss
    private static func successColors(_ data: PerpsOrderReviewDisplayData, unrealizedPnl: String?) -> [UIColor] {
        let isRed = switch data.mode.operation {
        case .open, .increase: data.direction == .short
        case .close: PerpsValue.Tone(signOf: data.margin.amount) == .negative
        case .reduce: (unrealizedPnl.flatMap { Decimal(string: $0, locale: Locale(identifier: "en_US_POSIX")) } ?? 0) < 0
        }
        return isRed ? UIColor.air.redGradient : UIColor.air.greenGradient
    }

    /// Shown when a confirmation finds new prices, so the user looks at them before confirming again
    private static var pricesUpdatedError: DisplayError {
        DisplayError(title: lang("$perps_review_updated_title"), text: lang("$perps_review_updated_message"))
    }

    private static func showPricesUpdated(on screen: UIViewController) {
        guard screen.viewIfLoaded?.window != nil else { return }
        screen.showAlert(error: pricesUpdatedError)
    }

    private func orderReviewFailure(code: String?, message: String) -> PerpsOrderReviewDisplayData.Status {
        switch code {
        case "PerpsPositionChanged", "PerpsPositionExists": .positionChanged
        default: .unavailable(message)
        }
    }

    /// The first opening, increase or leverage change asks to accept the risks of futures, once per install. Closing and
    /// reducing never ask, so nothing stands between a user and their funds.
    private func acceptRiskDisclosure(kind: String, from screen: UIViewController) async -> Bool {
        guard kind != "close", kind != "reduce", !AppStorageHelper.areProviderTermsAccepted(.futures) else { return true }
        guard screen.viewIfLoaded?.window != nil, screen.presentedViewController == nil else { return false }
        let isAccepted = await withCheckedContinuation { continuation in
            let disclosure = TradingDisclosureVC(market: .futures) { continuation.resume(returning: $0) }
            screen.present(WNavigationController(rootViewController: disclosure), animated: true)
        }
        if isAccepted { AppStorageHelper.acceptProviderTerms(.futures) }
        return isAccepted
    }

    /// Authenticates and submits a reviewed operation. A committed result replaces the confirmation with `replacement`,
    /// unless it `movesFunds` between the wallet and the Futures balance: that can take minutes, so the sheet goes and the
    /// toast follows it.
    private func confirmReviewed<Header: ConfirmationContent>(
        header: Header, movesFunds: Bool, successColors: [UIColor], successTitle: String?, from screen: UIViewController,
        reviewChanged: DisplayError? = nil,
        submit: @escaping (EnclaveToken) async throws -> ApiPerpsOperation,
        replacement: @escaping (ApiPerpsOperation) -> Replacement?
    ) async -> PerpsReviewedOutcome {
        var failureCode: String?
        var committed: ApiPerpsOperation?
        let completion: Completion<PerpsExecutionResult> = movesFunds ? .handoff { [weak screen] receipt in
            screen?.dismissConfirmation()
            committed = receipt.payload?.operation
            // The toast at the top keeps following the order after the success toast, until it fills or fails
            if let operation = committed { Self.showToast(for: operation) }
        } : .replace { receipt in
            committed = receipt.payload?.operation
            return receipt.payload.flatMap { replacement($0.operation) }
        }
        // Without a replacement to open, a tap opens what the order's row in Futures Activity and its toast at the top
        // open. An order the SDK could not record has neither, and opens its receipt, or its status without one.
        let successToast = SuccessToast(colors: successColors, title: successTitle, open: { [self] in
            guard let committed else { return }
            if OperationsStore.shared.operation(id: committed.id) != nil {
                AppActions.showOperation(id: committed.id)
            } else if let presenter = topViewController() {
                presentReceipt(committed, from: presenter)
            }
        })
        let action = ProtectedAction<Header, PerpsExecutionResult>(account: context.account,
            software: .custom { token in
                do {
                    let result = try await submit(token)
                    let receipt = ActionSubmissionReceipt(payload: PerpsExecutionResult(operation: result))
                    switch result.state {
                    // The receipt displays settlement progress; committed does not imply a filled trade.
                    case "running", "completed", "partial", "unknown": return .resolved(.committed(receipt))
                    case "failed":
                        failureCode = result.error
                        if let reviewChanged, result.error == "PerpsReviewChanged" {
                            return .resolved(.notCommitted(reviewChanged))
                        }
                        return .resolved(.notCommitted(PerpsExecutionError(message: PerpsFormatting.errorMessage(result.error))))
                    default: return .resolved(.indeterminate(error: PerpsExecutionError(message: lang("PerpsExecutionUnknown")), receipt: receipt))
                    }
                } catch PerpsError.expired {
                    failureCode = "PerpsQuoteExpired"
                    return .resolved(.notCommitted(reviewChanged.map { $0 as any Error } ?? PerpsError.expired))
                } catch { return .resolved(.notCommitted(error)) }
            }, hardware: nil,
            confirmation: .init(title: lang("Confirm"), header: header, requiresFreshAuthentication: true,
                                successToast: successToast),
            completion: completion)
        if movesFunds { OperationsPresentation.shared.beginStart(accountId: context.accountId) }
        defer { if movesFunds { OperationsPresentation.shared.endStart(accountId: context.accountId) } }
        switch await ProtectedActionExecutor.execute(action, in: .init(screen)) {
        case .completed:
            return .finished // ProtectedAction has already replaced confirmation with the receipt.
        case .partiallyCommitted(let receipt, _):
            if let operation = receipt.payload?.operation { showOperation(operation, from: screen, replacingOrder: true) }
            return .finished
        case .indeterminate(_, let receipt):
            if let operation = receipt?.payload?.operation { showOperation(operation, from: screen, replacingOrder: true) }
            return .finished
        case .failed(let error):
            if failureCode == "PerpsQuoteExpired" || failureCode == "PerpsReviewChanged" { return .needsReview }
            return .failed(error.localizedDescription, code: failureCode)
        case .cancelled:
            return .cancelled
        }
    }

    /// Prepares a fresh quote for everything one withdrawal can send, then opens its review.
    func showBalanceWithdrawal(from origin: UIViewController, onPresented: (() -> Void)? = nil) {
        guard !isPreparingBalanceWithdrawal, !presentPendingOperation(from: origin),
              PerpsAvailability.canTrade(context.account, store: store, for: .withdrawal) else { return }
        setPreparingBalanceWithdrawal(true)
        Task { [self] in
            defer { setPreparingBalanceWithdrawal(false) }
            do {
                let quote = try await store.client.prepareBalanceWithdrawal(context.accountId)
                guard origin.viewIfLoaded?.window != nil, origin.presentedViewController == nil,
                      store.pendingOperation(accountId: context.accountId) == nil else { return }
                showBalanceWithdrawalReview(quote, from: origin)
                onPresented?()
            } catch { AppActions.showError(error: PerpsExecutionError(message: PerpsFormatting.error(error))) }
        }
    }

    /// Reads the account again, with the data status row busy meanwhile
    private func retrySnapshot() {
        guard !isRetryingSnapshot else { return }
        isRetryingSnapshot = true
        #if DEBUG
        // The demo's saved state goes at once, whether or not the read that follows gets through
        PerpsDemo.shared.isDataOutdatedForced = false
        #endif
        home?.update(data: homeDisplayData())
        Task { [self] in
            await store.reconcile(accountId: context.accountId)
            isRetryingSnapshot = false
            home?.update(data: homeDisplayData())
        }
    }

    private func setPreparingBalanceWithdrawal(_ isPreparing: Bool) {
        isPreparingBalanceWithdrawal = isPreparing
        home?.update(data: homeDisplayData())
    }

    private func showBalanceWithdrawalReview(_ initialQuote: ApiPerpsBalanceWithdrawalQuote, from origin: UIViewController) {
        var quote = initialQuote
        var data = PerpsSDKAdapter.balanceWithdrawalReview(quote)
        weak var screen: PerpsBalanceWithdrawalReviewVC?
        /// Shows a fresh quote, with the notice only when its amounts differ. With `continuesUnchanged`, a quote with the
        /// same amounts is kept for the confirmation in progress instead, and the result is true.
        @discardableResult
        func refreshReview(for request: PerpsOrderReviewRequest, continuesUnchanged: Bool = false) async -> Bool {
            do {
                let refreshed = try await store.client.prepareBalanceWithdrawal(context.accountId)
                let isUnchanged = Self.hasSameAmounts(refreshed, quote)
                var updated = PerpsSDKAdapter.balanceWithdrawalReview(refreshed)
                updated.notice = isUnchanged ? data.notice : lang("PerpsBalanceWithdrawalUpdated")
                if continuesUnchanged && isUnchanged {
                    quote = refreshed
                    data = updated
                    return true
                }
                guard screen?.update(data: updated, for: request) == true else { return false }
                quote = refreshed
                data = updated
            } catch {
                var unavailable = data
                unavailable.status = .unavailable(PerpsFormatting.error(error))
                _ = screen?.update(data: unavailable, for: request)
            }
            return false
        }
        let controller = PerpsBalanceWithdrawalReviewVC(data: data) { [self] request in
            guard let screen else { return }
            Task { [self] in
                guard PerpsAvailability.canTrade(context.account, store: store, for: .withdrawal),
                      store.pendingOperation(accountId: context.accountId) == nil else {
                    var unavailable = data
                    unavailable.status = .unavailable(PerpsAvailability.tradingUnavailableReason(context.account, store: store, for: .withdrawal)
                        ?? lang("PerpsOperationPending"))
                    _ = screen.update(data: unavailable, for: request)
                    return
                }
                // The user confirmed the amounts on screen, so a fresh quote with the same ones goes on to authentication
                if quote.expiresAt <= Int64(Date().timeIntervalSince1970 * 1000),
                   await !refreshReview(for: request, continuesUnchanged: true) {
                    return
                }
                // Going on to authentication acknowledges the amounts, so the review comes back without the notice
                data.notice = nil
                // Authentication must authorize this exact displayed quote, even if it expires while entering the code.
                let reviewedQuote = quote
                let header = PerpsWithdrawalConfirmationHeader(amount: data.receiveAmount, title: withdrawalDestination,
                                                              accessibilityPrefix: "futures_withdrawal_authentication")
                // Money back to the wallet, as a Futures withdrawal in Activity
                let outcome = await confirmReviewed(header: header, movesFunds: true, successColors: UIColor.air.greenGradient,
                                                    successTitle: Self.withdrawingTitle(data.receiveAmount), from: screen) { [self] token in
                    try await store.executeBalanceWithdrawal(quote: reviewedQuote, enclaveToken: token)
                } replacement: { [self] operation in
                    balanceWithdrawalReplacement(operation)
                }
                switch outcome {
                case .finished:
                    break
                case .needsReview:
                    await refreshReview(for: request)
                case .failed(let message, _):
                    var restored = data
                    restored.status = .unavailable(message)
                    _ = screen.update(data: restored, for: request)
                case .cancelled:
                    if quote.expiresAt <= Int64(Date().timeIntervalSince1970 * 1000) {
                        await refreshReview(for: request)
                    } else {
                        _ = screen.update(data: data, for: request)
                    }
                }
            }
        }
        screen = controller
        origin.present(WNavigationController(rootViewController: controller), animated: true)
    }

    /// The amounts the SDK checks again before it sends a withdrawal
    private static func hasSameAmounts(_ quote: ApiPerpsBalanceWithdrawalQuote, _ other: ApiPerpsBalanceWithdrawalQuote) -> Bool {
        quote.balance == other.balance && quote.amount == other.amount && quote.firstTransferFee == other.firstTransferFee
            && quote.receiveAmount == other.receiveAmount
    }

    func balanceWithdrawalReplacement(_ operation: ApiPerpsOperation) -> Replacement {
        guard let controller = makeOperationReceipt(operation, data: PerpsSDKAdapter.balanceWithdrawalReceipt) else {
            let status = makeOperationStatus(operation)
            return Replacement(viewController: status, animateAlongside: { [weak status] in status?.animateToCollapsed() })
        }
        return Replacement(viewController: controller, animateAlongside: { [weak controller] in
            controller?.animateToCollapsed()
        })
    }

    /// The toast follows the order as the SDK records it; the record is stored before the order signs. An order the SDK
    /// could not record opens its status instead.
    private static func showToast(for operation: ApiPerpsOperation) {
        if let recorded = OperationsStore.shared.operation(id: operation.id) {
            OperationToastController.shared.show(recorded)
            return
        }
        Task {
            if let recorded = try? await Api.operationsGetAll(accountId: operation.accountId).first(where: { $0.id == operation.id }) {
                OperationToastController.shared.show(recorded)
            } else if let presenter = topViewController() {
                let coordinator = PerpsCoordinator(accountId: operation.accountId)
                // A withdrawal has no fill, so its status could never open a receipt
                if operation.isBalanceWithdrawal,
                   let receipt = coordinator.makeOperationReceipt(operation, data: PerpsSDKAdapter.balanceWithdrawalReceipt) {
                    receipt.prepareForPresentation(from: presenter)
                    presenter.present(WNavigationController(rootViewController: receipt), animated: true)
                } else {
                    coordinator.showOperation(operation, from: presenter)
                }
            }
        }
    }

    /// What a Futures order's toast and card open: its status while it runs, which says the step it is at, even where the
    /// SDK has no record of it yet, and its receipt once it ended
    func showRecordedOperation(_ recorded: ApiOperation, from presenter: UIViewController) {
        Task { [self] in
            #if DEBUG
            // A sample, which the SDK would report as failed for having no record of it
            let synced = OperationSamples.isSample(id: recorded.id) ? nil : await store.syncRecordedOperation(recorded)
            #else
            let synced = await store.syncRecordedOperation(recorded)
            #endif
            // One the SDK has no record of, as one that stopped before its order or a sample, shows its status as its
            // long operation tells it
            if recorded.canContinueUnattended || synced == nil, let operation = synced ?? ApiPerpsOperation(mirroring: recorded) {
                guard presenter.viewIfLoaded?.window != nil else { return }
                showOperation(operation, from: presenter)
                return
            }
            guard let operation = synced else {
                AppActions.showPerps(accountId: recorded.accountId)
                return
            }
            guard presenter.viewIfLoaded?.window != nil else { return }
            presentReceipt(operation, from: presenter)
        }
    }

    private func presentReceipt(_ operation: ApiPerpsOperation, from presenter: UIViewController) {
        let receipt = operation.isBalanceWithdrawal
            ? makeOperationReceipt(operation, data: PerpsSDKAdapter.balanceWithdrawalReceipt)
            : asset(operation.assetId).flatMap { makeOperationReceipt(operation, asset: $0) }
        guard let receipt else {
            showOperation(operation, from: presenter)
            return
        }
        receipt.prepareForPresentation(from: presenter)
        presenter.present(WNavigationController(rootViewController: receipt), animated: true)
    }

    /// Authorizes the withdrawal of a reduce's or close's proceeds again, after it failed or the app restarted. Once it
    /// resumes, the sheet goes and the toast follows the withdrawal.
    func finishWithdrawal(_ recorded: ApiOperation, from presenter: UIViewController) {
        guard let order = recorded.order else { return }
        guard PerpsAvailability.canTrade(context.account, store: store, for: .withdrawal) else {
            AppActions.showError(error: PerpsExecutionError(message: PerpsAvailability.tradingUnavailableReason(
                context.account, store: store, for: .withdrawal) ?? lang("PerpsUnavailable")))
            return
        }
        let token = PerpsFormatting.hyperliquidUsdc
        let header = PerpsWithdrawalConfirmationHeader(
            amount: TokenAmount(normalizedAmountValue(order.withdrawalAmount ?? order.amount, digits: token.decimals), token),
            title: withdrawalDestination, fee: releasedWithdrawalFee(recorded.id),
            accessibilityPrefix: "futures_released_withdrawal_authentication")
        let action = ProtectedAction<PerpsWithdrawalConfirmationHeader, LongOperationResult>(account: context.account,
            software: .custom { enclaveToken in
                do {
                    let resumed = try await Api.operationsResume(id: recorded.id, enclaveToken: enclaveToken)
                    return .resolved(.committed(.init(payload: LongOperationResult(operation: resumed))))
                } catch {
                    return .resolved(.notCommitted(error))
                }
            }, hardware: nil,
            confirmation: .init(title: lang("$perps_operation_finish"), header: header, presentationStyle: .sheet,
                                requiresFreshAuthentication: true, prefersNavigationTitleWithCustomHeader: false),
            completion: .handoff { [weak presenter] result in
                presenter?.dismissConfirmation()
                OperationToastController.shared.show(result.payload?.operation ?? recorded)
            })
        Task { _ = await ProtectedActionExecutor.execute(action, in: .init(presenter)) }
    }

    func showFill(_ id: String, from origin: UIViewController) {
        // The row of an order that runs as a long operation opens what its toast does
        if OperationsStore.shared.operation(id: id) != nil {
            AppActions.showOperation(id: id)
            return
        }
        if origin is PerpsOperationVC, let navigation = origin.navigationController {
            guard navigation.topViewController === origin, navigation.transitionCoordinator == nil else { return }
            if navigation.viewControllers.dropLast().last is PerpsPositionReceiptVC {
                navigation.popViewController(animated: true)
                return
            }
        }
        guard let fill = store.fill(accountId: context.accountId, id: id),
              let asset = store.asset(named: fill.coin) else { return }
        let controller = makeFillReceipt(fill, asset: asset)
        if origin is PerpsOperationVC, let navigation = origin.navigationController {
            controller.prepareForPresentation(from: origin)
            navigation.pushViewController(controller, animated: true)
            return
        }
        let navigation = WNavigationController(rootViewController: controller)
        controller.prepareForPresentation(from: origin)
        origin.present(navigation, animated: true)
    }

    /// Shows the receipt of a perps row of the wallet feed: the trade of the Futures history when it has loaded, which
    /// carries what the venue reported, else what the row itself knows of it.
    ///
    /// Returns false for a row with no receipt: a leverage change is no trade, a bare transfer belongs to no market,
    /// a market is unknown until the catalogue has loaded, and a wallet whose Futures is not on has no receipts at all.
    func showWalletActivity(_ activity: ApiFuturesActivity, from origin: UIViewController) -> Bool {
        guard store.isSupported, let operation = activity.operation,
              let asset = store.asset(id: operation.assetId) else { return false }
        // An order ID names an order within the book of one market, so the market of the trade has to match as well
        let historyFill = operation.orderId.flatMap { orderId in
            store.fills[context.accountId]?.first { $0.oid == orderId && $0.coin == asset.name }
        }
        guard let fill = historyFill ?? activity.buildFill(asset: asset) else { return false }
        let controller = makeFillReceipt(fill, asset: asset, isPending: activity.isPending)
        let navigation = WNavigationController(rootViewController: controller)
        controller.prepareForPresentation(from: origin)
        origin.present(navigation, animated: true)
        return true
    }

    /// The receipt of a trade. The operation this app submitted for it adds its state; a trade opened from the wallet
    /// feed may still be under way with no such operation, when another device submitted it.
    private func makeFillReceipt(_ fill: ApiPerpsFill, asset: ApiPerpsAsset, isPending: Bool = false) -> PerpsPositionReceiptVC {
        let operation = store.operations.values.first {
            $0.accountId == context.accountId && $0.assetId == asset.id && $0.orderId != nil && $0.orderId == fill.oid
        }
        if let operation, let receipt = makeOperationReceipt(operation, asset: asset) {
            return receipt
        }
        var data = PerpsSDKAdapter.receipt(fill: fill, asset: asset)
        if isPending {
            data.status = .pending
        }
        return makeReceipt(data: data, assetId: asset.id)
    }

    private func makeReceipt(data: PerpsPositionReceiptDisplayData, assetId: String?, onStatus: (() -> Void)? = nil) -> PerpsPositionReceiptVC {
        weak var receipt: PerpsPositionReceiptVC?
        let controller = PerpsPositionReceiptVC(data: data, onShare: {
            guard let receipt else { return }
            let data = receipt.data
            var lines = [data.title + " · " + data.token.name, data.timestamp.dateTimeString]
            if case .balanceWithdrawal(let withdrawal) = data.event {
                lines += [lang("You Receive") + ": " + withdrawal.formattedReceiveAmount,
                          lang("PerpsWithdrawalToWallet") + ": " + withdrawal.destination]
            } else {
                lines += [data.positionSizeTitle + ": " + data.positionSize, lang("Price") + ": " + data.price]
            }
            switch data.event {
            case .closed(let outcome), .liquidated(let outcome):
                lines.append(lang(outcome.profitLoss.tone == .negative ? "Loss" : "Profit") + ": " + outcome.profitLoss.text)
            case .reduced(_, let profitLoss, _):
                lines.append(lang(profitLoss.tone == .negative ? "Loss" : "Profit") + ": " + profitLoss.text)
            default: break
            }
            if let hash = data.transferID { lines.append(lang("Transfer ID") + ": " + hash) }
            receipt.presentActivityViewController(UIActivityViewController(activityItems: [lines.joined(separator: "\n")], applicationActivities: nil))
        }, onStatus: onStatus)
        if let assetId {
            controller.onOpenMarket = { [self, tokenId = data.token.tokenId] origin in
                if let market = origin as? PerpsMarketVC, market.accountId == context.accountId, market.tokenId == tokenId { return }
                if let position = origin as? PerpsPositionVC, position.accountId == context.accountId, position.tokenId == tokenId { return }
                showMarket(assetId, from: origin)
            }
        }
        receipt = controller
        return controller
    }

    private func makeOperationReceipt(_ initial: ApiPerpsOperation, asset: ApiPerpsAsset) -> PerpsPositionReceiptVC? {
        makeOperationReceipt(initial, assetId: asset.id) { [self] operation in
            PerpsSDKAdapter.receipt(operation: operation, asset: asset, fill: completedFill(operation))
        }
    }

    private func makeOperationReceipt(_ initial: ApiPerpsOperation, assetId: String? = nil,
                                      data makeData: @escaping (ApiPerpsOperation) -> PerpsPositionReceiptDisplayData?) -> PerpsPositionReceiptVC? {
        guard let data = makeData(store.operations[initial.id] ?? initial) else { return nil }
        weak var screen: PerpsPositionReceiptVC?
        let controller = makeReceipt(data: data, assetId: assetId, onStatus: { [self] in
            guard let screen, let operation = store.operations[initial.id] else { return }
            showOperation(operation, from: screen)
        })
        screen = controller
        controller.followedOperationId = initial.id
        controller.observe { [weak controller, self] in
            guard let operation = store.operations[initial.id], operation.accountId == context.accountId,
                  let data = makeData(operation) else { return }
            controller?.update(data: data)
        }
        controller.onVisibilityChanged = { [weak controller, store, context] visible in
            guard let controller else { return }
            if visible {
                store.watch(accountId: context.accountId, every: .seconds(5), by: controller, isWatchingOperation: true)
            } else {
                store.unwatch(by: controller)
            }
        }
        return controller
    }

    private func completedFill(_ operation: ApiPerpsOperation) -> ApiPerpsFill? {
        guard let orderId = operation.orderId, let asset = asset(operation.assetId) else { return nil }
        return store.fills(accountId: context.accountId, assetId: asset.id)?
            .first { $0.oid == orderId && $0.coin == asset.name }
    }

    private func presentPendingOperation(from origin: UIViewController, assetId: String? = nil, kind: String? = nil) -> Bool {
        guard let operation = store.pendingOperation(accountId: context.accountId, assetId: assetId, kind: kind) else { return false }
        showOperation(operation, from: origin)
        return true
    }

    private func makeOperationStatus(_ operation: ApiPerpsOperation) -> PerpsOperationVC {
        weak var screen: UIViewController?
        let controller = PerpsOperationVC(store: store, accountId: context.accountId, operationId: operation.id, onWithdraw: { [self] in
            guard let screen else { return }
            retryWithdrawal(operation.id, from: screen)
        }, onReceipt: { [self] in
            guard let screen, let fill = completedFill(store.operations[operation.id] ?? operation) else { return }
            showFill(fill.id, from: screen)
        })
        screen = controller
        return controller
    }

    func showOperation(_ operation: ApiPerpsOperation, from origin: UIViewController, replacingOrder: Bool = false) {
        if origin is PerpsPositionReceiptVC, let navigation = origin.navigationController {
            guard navigation.topViewController === origin, navigation.transitionCoordinator == nil else { return }
            if navigation.viewControllers.dropLast().last is PerpsOperationVC {
                navigation.popViewController(animated: true)
            } else {
                navigation.pushViewController(makeOperationStatus(operation), animated: true)
            }
            return
        }
        let controller = makeOperationStatus(operation)
        if replacingOrder, let navigation = origin.navigationController, let presenter = navigation.presentingViewController {
            // The order's sheet shrinks to the status's compact sheet, as it does to a receipt's
            controller.prepareForPresentation(from: presenter)
            navigation.setViewControllers([controller], animated: true)
            controller.animateToCollapsed()
        } else {
            let navigation = WNavigationController(rootViewController: controller)
            controller.prepareForPresentation(from: origin)
            origin.present(navigation, animated: true)
        }
    }

    private func retryWithdrawal(_ id: String, from screen: UIViewController) {
        guard PerpsAvailability.canTrade(context.account, store: store, for: .withdrawal), let operation = store.operations[id],
              operation.state == "partial" else { return }
        Task { [self] in
            do {
                let amount = try await store.client.prepareWithdrawal(context.accountId, id)
                let token = PerpsFormatting.hyperliquidUsdc
                let header = PerpsWithdrawalConfirmationHeader(
                    amount: TokenAmount(normalizedAmountValue(amount, digits: token.decimals), token),
                    title: withdrawalDestination, fee: releasedWithdrawalFee(id),
                    accessibilityPrefix: "futures_released_withdrawal_authentication")
                let action = ProtectedAction<PerpsWithdrawalConfirmationHeader, PerpsExecutionResult>(account: context.account,
                    software: .custom { [self] token in
                        do {
                            let result = try await store.retryWithdrawal(operation: operation, enclaveToken: token)
                            let receipt = ActionSubmissionReceipt(payload: PerpsExecutionResult(operation: result))
                            if result.state == "running" || result.state == "completed" { return .resolved(.committed(receipt)) }
                            return .resolved(.indeterminate(error: PerpsExecutionError(message: lang("PerpsExecutionUnknown")), receipt: receipt))
                        } catch { return .resolved(.notCommitted(error)) }
                    }, hardware: nil,
                    confirmation: .init(title: lang("PerpsWithdrawReleased"),
                        header: header, requiresFreshAuthentication: true))
                _ = await ProtectedActionExecutor.execute(action, in: .init(screen))
            } catch { AppActions.showError(error: PerpsExecutionError(message: PerpsFormatting.error(error))) }
        }
    }

    private func setVisible(_ visible: Bool) {
        store.watchPrices(visible, by: self)
        store.unwatch(by: self)
        if visible, PerpsAvailability.canRead(context.account, store: store) {
            store.watch(accountId: context.accountId, every: .seconds(20), by: self)
        }
    }

    /// Where a withdrawal goes, in one line above its passcode as a transfer's header says it: "Withdraw to My Wallet 1".
    /// The review before it shows the fees.
    /// The fee of a withdrawal that comes straight to its passcode, from a banner or a status without a review
    private func releasedWithdrawalFee(_ operationId: String) -> String? {
        PerpsSDKAdapter.releasedWithdrawalFee(store.operations[operationId], preview: store.snapshots[context.accountId]?.balanceWithdrawal)
    }

    /// What a withdrawal has set out to do, as its banner says until the money is in the wallet
    private static func withdrawingTitle(_ amount: TokenAmount) -> String {
        let formatted = amount.optionalAmount == nil ? "" : amount.formatted(.defaultAdaptive)
        return L10n.perpsWithdrawing(amount: formatted)
    }

    private var withdrawalDestination: String {
        "\(lang("PerpsWithdraw")) \(lang("to")) \(context.account.displayName)"
    }

    func homeDisplayData() -> PerpsHomeDisplayData {
        let accountId = context.accountId
        var data = PerpsHomeAdapter.home(store: store, accountId: accountId, isViewOnly: context.account.isView)
        data.operations = OperationsPresentation.shared.makeBanners(accountId: accountId, where: OperationDisplayAdapter.isPerpsOrder)
        data.activities = PerpsTradeActivity.makeOperations(accountId: accountId) + data.activities
        data.operationStatus = operationStatus()
        data.showsOnboarding = data.showsOnboarding && !context.settings.dismissedHomeBannerIds.contains(PerpsOnboarding.bannerID)
        let hasSnapshot = store.snapshots[accountId] != nil
        let isLoadingStale = homeSnapshotLoading.update(isStale: store.isSnapshotStale(accountId: accountId), hasData: hasSnapshot)
        // Positions faded as saved don't shimmer as loading too
        data.positions.isStale = isLoadingStale && !data.positions.isDimmed
        data.balanceWithdrawal?.isStale = data.positions.isStale
        data.dataStatus?.isBusy = isRetryingSnapshot
        data.balanceWithdrawal?.isPreparing = isPreparingBalanceWithdrawal
        data.isMarketStale = homeMarketLoading.update(isStale: store.isMarketStale(), hasData: store.market != nil)
        data.isActivityStale = homeHistoryLoading.update(isStale: store.isHistoryStale(accountId: accountId),
                                                         hasData: store.fills[accountId] != nil)
        if PerpsAvailability.requiresMultichainAccount(context.account, store: store) {
            data.accountNotice = lang("PerpsRequiresMultichainWallet")
            data.showsOnboarding = false
        } else if !PerpsAvailability.canRead(context.account, store: store) {
            data.positions.status = .unavailable(lang(store.isSupported ? "PerpsUnsupportedAccount" : "PerpsUnavailable"))
            data.balanceWithdrawal = nil
            data.dataStatus = nil
            data.showsOnboarding = false
        } else if let status = PerpsHomeAdapter.regionStatus(store.regionAccess) {
            data.regionStatus = status
            // The onboarding invites a first trade, which the region doesn't allow
            data.showsOnboarding = false
        }
        if data.showsOnboarding, let onboarding = store.market?.onboarding {
            prefetchOnboarding(onboarding)
        }
        return data
    }

    @discardableResult
    func prefetchOnboarding(_ onboarding: ApiPerpsOnboarding) -> Task<Void, Never>? {
        guard onboardingPrefetch?.onboarding != onboarding else { return nil }
        let id = UUID()
        onboardingPrefetch = (id, onboarding)
        return Task { [weak self, prefetchStories] in
            let isComplete = await prefetchStories(onboarding.stories)
            if !isComplete, self?.onboardingPrefetch?.id == id {
                self?.onboardingPrefetch = nil
            }
        }
    }

    /// An order the SDK records as a long operation shows as its card instead
    private func operationStatus() -> PerpsOperationStatusDisplayData? {
        store.visibleOperationStatus(accountId: context.accountId).flatMap { operation in
            guard OperationsStore.shared.operation(id: operation.id) == nil else { return nil }
            let symbol = asset(operation.assetId)?.symbol ?? operation.assetId.components(separatedBy: ":").last ?? ""
            return PerpsOperationStatusDisplayData(title: PerpsFormatting.operationTitle(operation, symbol: symbol),
                         message: PerpsFormatting.operationMessage(operation), onSelect: { [weak self] in
                guard let self, let home else { return }
                showOperation(operation, from: home)
            }, onDismiss: { [store, accountId = context.accountId] in
                store.dismissOperationStatus(id: operation.id, accountId: accountId)
            })
        }
    }

    private func canTrade(assetId: String, kind: String? = nil) -> Bool {
        PerpsAvailability.canTrade(context.account, store: store, for: PerpsOperationScope(kind: kind))
            && asset(assetId)?.tradingAvailability?.isAvailable == true
            && store.pendingOperation(accountId: context.accountId, assetId: assetId, kind: kind) == nil
    }

    /// The code that explains why an operation of `kind` can't start, when the region alone stops it
    private func regionRefusalCode(kind: String?) -> String? {
        guard PerpsAvailability.canSign(context.account, store: store),
              !store.regionAccess.allows(PerpsOperationScope(kind: kind)) else { return nil }
        return store.regionAccess.refusalCode
    }
    private func asset(_ id: String) -> ApiPerpsAsset? { store.asset(id: id) }
    private func position(_ id: String) -> ApiPerpsAccountPosition? { store.snapshots[context.accountId]?.positions.first { $0.id == id } }
}

/// The chart period a market or position screen shows, and what has been read for each of its periods.
@MainActor private final class PerpsChartSelection {
    private(set) var period = ApiPriceHistoryPeriod(rawValue: AppStorageHelper.selectedCurrentTokenPeriod()) ?? .day
    private let store: PerpsStore
    private let assetId: String
    private var finishedPeriods = Set<ApiPriceHistoryPeriod>()
    private var freshPeriods = Set<ApiPriceHistoryPeriod>()
    private var generation = UUID()

    init(store: PerpsStore, assetId: String) {
        self.store = store
        self.assetId = assetId
    }

    /// The selected period's points: nil until its first read finishes, then empty if that read found none.
    var history: [[Double]]? {
        store.chart(assetId: assetId, period: period.rawValue) ?? (finishedPeriods.contains(period) ? [] : nil)
    }

    /// Whether the selected period still shows a chart that has not been read since the screen selected it.
    func isRestored() -> Bool {
        let isChartStale = store.isChartRestored(assetId: assetId, period: period.rawValue)
        if !isChartStale { freshPeriods.insert(period) }
        return isChartStale && !freshPeriods.contains(period)
    }

    /// Selects a period and reads its chart. `onUpdate` runs at once, and after the read unless another period took over.
    func select(_ selected: ApiPriceHistoryPeriod, onUpdate: @escaping () -> Void) {
        period = selected
        AppStorageHelper.save(currentTokenPeriod: selected.rawValue)
        freshPeriods.remove(selected)
        let request = UUID(); generation = request
        onUpdate()
        Task {
            await store.refreshChart(assetId: assetId, period: selected.rawValue)
            finishedPeriods.insert(selected)
            guard generation == request else { return }
            onUpdate()
        }
    }
}


private struct PerpsExecutionResult: MfaProtectedActionResult {
    let operation: ApiPerpsOperation
    var mfaRequestHash: String? { nil }
}
private enum PerpsReviewedOutcome {
    case finished
    case needsReview
    case failed(String, code: String?)
    case cancelled
}
private struct PerpsExecutionError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// What an order retried after it stopped fills its form in with: the collateral, the leverage and the token it paid with
struct PerpsOrderPrefill {
    var amount: String
    var leverage: Int?
    var depositTokenId: String?
}

extension PerpsOrderPrefill {
    /// The form of a position takes the collateral it should come to
    init(changing collateral: String, by order: ApiOperation.PerpsOrder) {
        let locale = Locale(identifier: "en_US_POSIX")
        let current = Decimal(string: collateral, locale: locale) ?? 0
        // The `amount` of a reduce is what should reach the wallet, with the profit or loss and without the fees
        let change = (order.kind == "reduce" ? order.withdrawalRequestedAmount : order.amount)
            .flatMap { Decimal(string: $0, locale: locale) } ?? 0
        let target = order.kind == "reduce" ? max(current - change, 0) : current + change
        self.init(amount: "\(target)", leverage: nil, depositTokenId: order.deposit?.tokenId)
    }
}
