import Dependencies
import GRDB
import SwiftUI
import UIKit
import XCTest
import UIComponents
@testable import UIToken
import WalletContext
@testable import WalletCore
import WalletResources
@testable import AirAsFramework

/// Confirming an expired quote prepares the reviewed draft again. The refreshed quote replaces the review only
/// when it trades the same position with the same operation.
@MainActor
final class PerpsReviewRefreshTests: XCTestCase {
    private static let accountId = "wallet"
    private static let assetId = "hyperliquid:hl:BTC"
    private var preparedDrafts: [ApiPerpsDraft] = []
    private var reviewStore: PerpsStore?

    override func invokeTest() {
        withDependencies {
            $0.context = .live
        } operation: {
            super.invokeTest()
        }
    }

    override func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
        MainActor.assumeIsolated { UIView.setAnimationsEnabled(false) }
    }

    override func tearDown() {
        MainActor.assumeIsolated { UIView.setAnimationsEnabled(true) }
        super.tearDown()
    }

    func testRefreshForTheReviewedPositionAndOperationReplacesTheQuote() async throws {
        let state = try await confirmExpiredClose()
        XCTAssertEqual(state.data.status, .ready)
        XCTAssertTrue(state.data.arePricesUpdated)
        XCTAssertEqual(state.data.price, PerpsFormatting.money("2100"))
        XCTAssertTrue(state.canConfirm)
    }

    func testRefreshForAnotherOperationKeepsTheReviewedQuote() async throws {
        let state = try await confirmExpiredClose { $0.kind = "reduce" }
        XCTAssertFalse(state.data.arePricesUpdated)
        XCTAssertEqual(state.data.mode.operation, .close)
        XCTAssertEqual(state.data.status, .positionChanged)
        XCTAssertFalse(state.canConfirm)
    }

    func testRefreshForAnotherPositionKeepsTheReviewedQuote() async throws {
        let state = try await confirmExpiredClose { $0.accountId = "other-wallet" }
        XCTAssertFalse(state.data.arePricesUpdated)
        XCTAssertEqual(state.data.price, PerpsFormatting.money("2050"))
        XCTAssertEqual(state.data.status, .positionChanged)
        XCTAssertFalse(state.canConfirm)
    }

    func testRefreshAfterThePositionSizeChangesBlocksConfirmation() async throws {
        let state = try await confirmExpiredClose { $0.previousSize = "0.25" }
        XCTAssertEqual(state.data.status, .positionChanged)
        XCTAssertFalse(state.canConfirm)
    }

    func testAnotherSlippageReviewsTheOrderAgainWithoutTellingThatPricesUpdated() async throws {
        let state = try await confirmExpiredClose({ $0.slippage = 0.05 }, act: { $0.onSlippageChange(0.05) })
        XCTAssertEqual(preparedDrafts.map(\.slippage), [nil, 0.05])
        XCTAssertEqual(state.data.slippage, 0.05)
        XCTAssertFalse(state.data.arePricesUpdated)
        XCTAssertEqual(state.data.status, .ready)
        XCTAssertEqual(reviewStore?.slippage, 0.05)
    }

    func testAQuoteAskedForEarlierDoesNotReplaceTheOneOfTheLastSlippage() async throws {
        let state = try await confirmExpiredClose(prepares: 3, delay: { $0.slippage == 0.01 ? .milliseconds(300) : .zero }, act: { state in
            state.onSlippageChange(0.01)
            // The first request leaves before the second one is made
            try await Task.sleep(for: .milliseconds(50))
            state.onSlippageChange(0.005)
        })
        XCTAssertEqual(preparedDrafts.map(\.slippage), [nil, 0.01, 0.005])
        XCTAssertEqual(state.data.slippage, 0.005)
        XCTAssertEqual(state.data.status, .ready)
    }

    func testPositionConflictReportedByTheSDKBlocksTheReview() async throws {
        let state = try await confirmExpiredClose { _ in
            throw SdkError.apiReturnedError(error: "PerpsPositionExists", data: nil)
        }
        XCTAssertEqual(state.data.status, .positionChanged)
        XCTAssertFalse(state.canConfirm)
    }

    /// Opens the close review of a position with an expired quote, confirms it, or does `act` instead, and returns the
    /// review state once the refresh has answered, with the identity of the data the user reviewed.
    /// Waits for `prepares` quotes in all, each of which answers after `delay`.
    private func confirmExpiredClose(_ change: @escaping (inout ApiPerpsQuote) throws -> Void = { _ in }, prepares: Int = 2,
                                     delay: @escaping (ApiPerpsDraft) -> Duration = { _ in .zero },
                                     act: @escaping (PerpsOrderReviewState) async throws -> Void = { $0.confirm() }) async throws
        -> PerpsOrderReviewState {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        let account = MAccount(id: Self.accountId, title: "Wallet", type: .mnemonic,
                               byChain: [.arbitrum: AccountChain(address: "0x1234")])
        try await db.write { try account.insert($0) }
        let accounts = _AccountStore(db: db)
        _ = try await accounts.accountForActivation(accountId: account.id)

        let market = try market()
        let snapshot = try snapshot()
        let initial = try expiredCloseQuote()
        var prepared = 0
        var answered = 0
        var drafts: [ApiPerpsDraft] = []
        var client = PerpsClient()
        client.supported = { true }
        client.marketSnapshot = { market }
        client.positions = { _ in snapshot }
        client.history = { _, _ in .init(fills: []) }
        client.candles = { _, _ in [] }
        client.assetDetail = { _, _, _ in throw PerpsError.invalidResponse }
        client.prepare = { _, draft in
            prepared += 1
            drafts.append(draft)
            XCTAssertEqual(draft.close, true)
            defer { answered += 1 }
            if prepared == 1 { return initial }
            try await Task.sleep(for: delay(draft))
            var refreshed = initial
            refreshed.slippage = draft.slippage ?? initial.slippage
            refreshed.id = "refreshed"
            refreshed.markPrice = "2100"
            refreshed.expiresAt = 4_000_000_000_000
            try change(&refreshed)
            return refreshed
        }
        let store = PerpsStore(client: client, load: { [] }, save: { _ in },
                               loadDismissedStatuses: { [] }, saveDismissedStatuses: { _ in })
        await store.refresh(accountId: Self.accountId)
        reviewStore = store

        return try await withDependencies {
            $0.accountStore = accounts
        } operation: {
            let coordinator = PerpsCoordinator(accountId: Self.accountId, store: store)
            let origin = UIViewController()
            let navigation = UINavigationController(rootViewController: origin)
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
            window.rootViewController = navigation
            window.makeKeyAndVisible()
            defer { window.isHidden = true }

            coordinator.showPosition("wallet/btc", from: origin)
            let position = try XCTUnwrap(navigation.topViewController as? PerpsPositionVC)
            try await waitUntil(window) { position.viewIfLoaded?.window != nil && navigation.transitionCoordinator == nil }
            let close = try XCTUnwrap(descendants(position.view).compactMap { $0 as? WButton }
                .first { $0.accessibilityIdentifier == "futures_position_close" })
            close.sendActions(for: .touchUpInside)
            try await waitUntil(window) { position.presentedViewController != nil }
            defer { position.dismiss(animated: false) }
            let review = try XCTUnwrap((position.presentedViewController as? UINavigationController)?
                .viewControllers.first as? PerpsOrderReviewVC)
            review.loadViewIfNeeded()
            XCTAssertNil(review.navigationItem.leftBarButtonItem)
            let state = try XCTUnwrap(review.children.compactMap { $0 as? UIHostingController<PerpsOrderReviewView> }
                .first?.rootView.state)
            XCTAssertEqual(state.data.mode.operation, .close)
            XCTAssertEqual(state.data.price, PerpsFormatting.money("2050"))
            XCTAssertTrue(state.canConfirm)

            try await act(state)
            try await waitUntil(window) { answered == prepares && state.pendingRequestID == nil && state.data.status != .loading }
            // The last answer reaches the screen, or is left out, after it returns
            await Task.yield()
            preparedDrafts = drafts
            return state
        }
    }

    private func waitUntil(_ window: UIWindow, _ condition: () -> Bool) async throws {
        for _ in 0..<150 where !condition() {
            window.layoutIfNeeded()
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertTrue(condition())
    }

    private func descendants(_ view: UIView) -> [UIView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }

    private func market() throws -> ApiPerpsMarketSnapshot {
        try JSONDecoder().decode(ApiPerpsMarketSnapshot.self, from: Data("""
        {"assets":[{"id":"\(Self.assetId)","name":"BTC","symbol":"BTC","chain":"hyperliquid","provider":"hyperliquid",
          "dex":"","szDecimals":4,"maxLeverage":40,"tradingAvailability":{"isAvailable":true},
          "context":{"markPx":"100","prevDayPx":"100"}}],"assetsFetchedAt":0}
        """.utf8))
    }

    private func snapshot() throws -> ApiPerpsAccountSnapshot {
        try JSONDecoder().decode(ApiPerpsAccountSnapshot.self, from: Data("""
        {"tradingAvailability":{"isAvailable":true},
         "positions":[{"id":"wallet/btc","assetId":"\(Self.assetId)","dex":"","side":"long","size":"0.5",
           "collateral":"100","equity":"125","returnOnEquity":"0.25","funding":"0.3",
           "raw":{"coin":"BTC","entryPx":"2000","liquidationPx":"1800","leverage":{"type":"isolated","value":10},
             "marginUsed":"125","positionValue":"1000","returnOnEquity":"0.25","szi":"0.5","unrealizedPnl":"25"}}],
         "totalEquity":"125","totalPnl":"25","timestamp":0,"unavailableDexs":[]}
        """.utf8))
    }

    private func expiredCloseQuote() throws -> ApiPerpsQuote {
        try JSONDecoder().decode(ApiPerpsQuote.self, from: Data("""
        {"id":"initial","accountId":"\(Self.accountId)","assetId":"\(Self.assetId)",
         "kind":"close","side":"long","leverage":10,"inputAmount":"0","collateral":"0","previousCollateral":"100",
         "size":"0","previousSize":"0.5","notional":"0","previousNotional":"1000","markPrice":"2050",
         "entryPrice":"2000","equity":"125","profitLoss":"25","paymentAmount":"0","bridgeFee":"0",
         "expiresAt":0,"createdAt":0,"slippage":0.02}
        """.utf8))
    }
}
