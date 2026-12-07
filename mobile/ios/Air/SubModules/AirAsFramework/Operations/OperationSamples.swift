#if DEBUG
import Foundation
import UIComponents
import WalletContext
import WalletCore

let SAMPLE_PREFIX = "sample-"
let STEP_DELAY: Duration = .milliseconds(1_700)

/// Sample operations for the debug menu, which show the toast and the in-progress sections without moving funds. They live
/// only in the app's store, so the SDK can't resume, finish or hide them.
@MainActor enum OperationSamples {
    static var stepping: Task<Void, Never>?
    /// What these samples and the sample positions' orders put in the store, which `clear` takes out
    private static var publishedIds: Set<String> = []

    /// Follows a Futures order paid with TON, or a close whose proceeds go to the wallet, in the toast, a step every few seconds
    static func startPerpsOrder(isClose: Bool, isFailing: Bool) {
        let accountId = AccountStore.currentAccountId
        stepping?.cancel()
        let id = SAMPLE_PREFIX + UUID().uuidString
        let kind = isClose ? "close" : "open"
        let states: [(String, [String], String?)] = [
            ("running", ["running", "pending"], nil),
            ("running", ["done", "running"], nil),
            isFailing
                ? (isClose ? ("needsAuthorization", ["done", "pending"], nil) : ("needsAttention", ["done", "failed"], "order_failed"))
                : ("completed", ["done", "done"], nil),
        ]
        let createdAt = makeTimestamp()
        guard let first = makePerpsOperation(id: id, accountId: accountId, kind: kind, createdAt: createdAt, state: states[0]) else { return }
        OperationsPresentation.shared.beginStart(accountId: accountId)
        publish(first)
        AppActions.followOperation(first)
        OperationsPresentation.shared.endStart(accountId: accountId)
        stepping = Task {
            for state in states.dropFirst() {
                try? await Task.sleep(for: STEP_DELAY)
                guard !Task.isCancelled,
                      let operation = makePerpsOperation(id: id, accountId: accountId, kind: kind, createdAt: createdAt, state: state) else { return }
                publish(operation)
            }
        }
    }

    /// A Futures order paid by the wallet's latest transfer out, whose activity then shows it in progress, and which
    /// stops or completes a while later. The toast at the top doesn't follow it, so its banners and its result show.
    static func runPerpsOrderOnLatestTransfer(isFailing: Bool) {
        let accountId = AccountStore.currentAccountId
        stepping?.cancel()
        stepping = Task {
            let slice = try? await Api.fetchPastActivities(accountId: accountId, limit: 20, tokenId: nil, toTimestamp: nil)
            guard !Task.isCancelled, let transfer = slice?.activities.first(where: { activity in
                guard case .transaction(let transaction) = activity else { return false }
                return !transaction.isIncoming
            }), case .transaction(let transaction) = transfer else { return }
            let deposit: [String: Any] = [
                "tokenId": transaction.tokenId, "symbol": TokenStore.getToken(tokenId: transaction.tokenId)?.symbol ?? "",
                "amount": "6.5", "txHash": transfer.externalMsgHashNorm ?? transfer.parsedTxId.hash,
            ]
            let id = SAMPLE_PREFIX + UUID().uuidString
            let createdAt = makeTimestamp()
            let states: [(String, [String], String?)] = [
                ("running", ["done", "running"], nil),
                isFailing ? ("needsAttention", ["done", "failed"], "order_failed") : ("completed", ["done", "done"], nil),
            ]
            for (index, state) in states.enumerated() {
                if index > 0 { try? await Task.sleep(for: STEP_DELAY * 2) }
                guard !Task.isCancelled, let operation = makePerpsOperation(id: id, accountId: accountId, kind: "open", createdAt: createdAt,
                                                                           state: state, deposit: deposit) else { return }
                publish(operation)
            }
        }
    }

    enum PerpsLeftOrder { case waiting, needsConfirmation, stopped }

    /// A completed Futures order for a sample toast to open, as its row in Activity opens it; its id
    static func publishCompletedPerpsOrder(kind: String) -> String? {
        let id = SAMPLE_PREFIX + UUID().uuidString
        guard let operation = makePerpsOperation(id: id, accountId: AccountStore.currentAccountId, kind: kind, createdAt: makeTimestamp(),
                                                 state: ("completed", ["done", "done"], nil)) else { return nil }
        publish(operation)
        return id
    }

    /// A Futures order that stays in one state, alone, as its banner and its row in Activity show it. One on a position
    /// trades the wallet's first, and the increase that stops is an open without any, as nothing is there to add to.
    static func leavePerpsOrder(_ order: PerpsLeftOrder) {
        let accountId = AccountStore.currentAccountId
        stepping?.cancel()
        let position = PerpsStore.shared.snapshots[accountId]?.positions.first
        let sample: (String, String, (String, [String], String?)) = switch order {
        case .waiting: (SAMPLE_PREFIX + "perps-waiting", "open", ("waiting", ["done", "running"], nil))
        case .needsConfirmation: (SAMPLE_PREFIX + "perps-authorize", "close", ("needsAuthorization", ["done", "pending"], nil))
        case .stopped: (SAMPLE_PREFIX + "perps-stopped", position == nil ? "open" : "increase",
                        ("needsAttention", ["done", "failed"], "order_failed"))
        }
        // The other states go, so the one played shows alone
        for id in ["perps-waiting", "perps-authorize", "perps-stopped"].map({ SAMPLE_PREFIX + $0 }) where id != sample.0 {
            remove(id: id)
        }
        makePerpsOperation(id: sample.0, accountId: accountId, kind: sample.1, createdAt: makeTimestamp(), state: sample.2,
                           position: sample.1 == "open" ? nil : position).map(publish)
    }

    /// Whether `id` is one of these samples, which the SDK doesn't know
    static func isSample(id: String) -> Bool {
        id.hasPrefix(SAMPLE_PREFIX)
    }

    /// Removes one sample, as its banner's close button clears a real operation
    static func remove(id: String) {
        for (accountId, operations) in OperationsStore.shared.operations where operations.contains(where: { $0.id == id }) {
            send(accountId: accountId, operations.filter { $0.id != id })
        }
    }

    static func clear() {
        stepping?.cancel()
        for (accountId, operations) in OperationsStore.shared.operations {
            send(accountId: accountId, operations.filter { !$0.id.hasPrefix(SAMPLE_PREFIX) && !publishedIds.contains($0.id) })
        }
        publishedIds.removeAll()
    }

    /// Puts the operation in the app's store as the SDK's newest, or in place of its earlier state
    static func publish(_ operation: ApiOperation) {
        publishedIds.insert(operation.id)
        var list = OperationsStore.shared.operations[operation.accountId] ?? []
        list.removeAll { $0.id == operation.id }
        list.insert(operation, at: 0)
        send(accountId: operation.accountId, list)
    }

    private static func send(accountId: String, _ operations: [ApiOperation]) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["accountId": accountId, "operations": operations.compactMap(makeObject)]),
              let update = try? JSONDecoder().decode(ApiUpdate.UpdateOperations.self, from: data) else { return }
        OperationsStore.shared.walletCore(event: .updateOperations(update))
    }

    static func makeTimestamp() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1000)
    }

    /// The order trades `position`, or else the catalogue's Bitcoin or its first market, paid by `deposit` or by a sample
    /// of TON
    private static func makePerpsOperation(id: String, accountId: String, kind: String, createdAt: Int64,
                                           state: (String, [String], String?), deposit: [String: Any]? = nil,
                                           position: ApiPerpsAccountPosition? = nil) -> ApiOperation? {
        let store = PerpsStore.shared
        let asset = position.flatMap { store.asset(id: $0.assetId) } ?? store.asset(named: "BTC") ?? store.market?.assets.first
        var order: [String: Any] = [
            "kind": kind, "assetId": asset?.id ?? "hyperliquid:hl:BTC", "side": position?.side.rawValue ?? "long",
            "leverage": position?.raw.leverage.value ?? 10, "amount": "20",
        ]
        if kind == "close" {
            order["withdrawalAmount"] = "20.2"
        } else {
            order["deposit"] = deposit ?? ["tokenId": ApiToken.TONCOIN.tokenId, "symbol": "TON", "amount": "6.5"]
        }
        var object: [String: Any] = [
            "id": id, "kind": "perpsOrder", "accountId": accountId, "state": state.0, "createdAt": createdAt, "updatedAt": makeTimestamp(),
            "steps": zip(kind == "close" ? ["trade", "withdrawal"] : ["deposit", "trade"], state.1).map { ["id": $0, "state": $1] },
            "order": order,
        ]
        if let code = state.2 { object["error"] = ["code": code, "message": code] }
        return (try? JSONSerialization.data(withJSONObject: object)).flatMap { try? JSONDecoder().decode(ApiOperation.self, from: $0) }
    }

    private static func makeObject(_ operation: ApiOperation) -> [String: Any]? {
        var object: [String: Any] = [
            "id": operation.id, "kind": operation.kind, "accountId": operation.accountId, "state": operation.state.rawValue,
            "createdAt": operation.createdAt, "updatedAt": operation.updatedAt,
            "steps": operation.steps.map { ["id": $0.id, "state": $0.state] },
        ]
        if let error = operation.error { object["error"] = ["code": error.code, "message": error.message] }
        for (key, value) in operation.addonFields {
            if let value = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(AddonFieldEncoding(field: value))) {
                object[key] = value
            }
        }
        if let order = operation.order, let value = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(order)) {
            object["order"] = value
        }
        return object
    }

    private struct AddonFieldEncoding: Encodable {
        let field: ApiOperation.AddonField
        func encode(to encoder: Encoder) throws { try field.encode(encoder) }
    }
}
#endif
