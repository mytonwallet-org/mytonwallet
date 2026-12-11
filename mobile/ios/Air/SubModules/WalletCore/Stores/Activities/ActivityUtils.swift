
import Foundation
import WalletContext
import OrderedCollections

func mergeActivityIdsToMaxTime(_ array1: [String], _ array2: [String], byId: [String: ApiActivity]) -> [String] {
    if array1.isEmpty && array2.isEmpty {
        return []
    } else if array1.isEmpty && !array2.isEmpty {
        return Set(array2) // TODO: workaround for backend bug: normally ids should be unique
            .sorted { idA, idB in
                compareActivityIds(idA, idB, byId: byId)
            }
    } else if array2.isEmpty && !array1.isEmpty {
        return Set(array1) // TODO: workaround for backend bug: normally ids should be unique
            .sorted { idA, idB in
                compareActivityIds(idA, idB, byId: byId)
            }
    }
    
    let timestamp1 = byId[array1.last!]?.timestamp ?? 0
    let timestamp2 = byId[array2.last!]?.timestamp ?? 0
    let fromTimestamp = max(timestamp1, timestamp2)
    
    let filteredIds = Set(array1 + array2)
        .filter { id in
            (byId[id]?.timestamp ?? 0) >= fromTimestamp
        }
        .sorted { idA, idB in
            compareActivityIds(idA, idB, byId: byId)
        }
    return filteredIds
}

func mergeSortedActivityIds(_ ids0: [String], _ ids1: [String], byId: [String: ApiActivity]) -> [String] {
    // Not the best performance, but ok for now
    return Set(ids0 + ids1)
        .sorted { id0, id1 in
            compareActivityIds(id0, id1, byId: byId)
        }
}

func _getNewestActivitiesByTokenId(
    byId: [String: ApiActivity],
    idsByTokenId: [String: [String]],
    newestActivitiesByTokenId: [String: ApiActivity]?,
    tokenIds: any Sequence<String>
) -> [String: ApiActivity] {
    var newestActivitiesByTokenId = newestActivitiesByTokenId ?? [:]
    
    for tokenId in tokenIds {
        // The `idsByTokenId` arrays must be sorted from the newest to the oldest
        let ids = idsByTokenId[tokenId] ?? [];
        let newestActivityId = ids.first { id in
            getIsIdSuitableForFetchingTimestamp(activity: byId[id])
        }
        if let newestActivityId {
            newestActivitiesByTokenId[tokenId] = byId[newestActivityId]
        } else {
            newestActivitiesByTokenId[tokenId] = nil
        }
    }
    
    return newestActivitiesByTokenId;
}

func getIsIdSuitableForFetchingTimestamp(activity: ApiActivity?) -> Bool {
    guard let activity else { return false }
    return !getIsIdLocal(activity.id)
        && !getIsBackendSwapId(activity.id)
        && !getIsBackendPerpsId(activity.id)
        && !getIsActivityPending(activity)
}

public func getIsActivityPending(_ activity: ApiActivity) -> Bool {
    switch activity {
    case .transaction(let tx):
        return tx.status == .pending || tx.status == .pendingTrusted
    case .swap(let swap):
        // "Pending" is a blockchain term.
        // CEX activities are never considered pending, because they are originated by the backend instead of the blockchains.
        return (swap.status == .pending || swap.status == .pendingTrusted) && !getIsBackendSwapId(swap.id)
    case .perps(let perps):
        // A row of the backend journal is no activity of a chain, as a backend swap is none
        return perps.isPending && !getIsBackendPerpsId(perps.id)
    }
}

/// Whether the user is still waiting for the activity. A Futures deposit paid through NEAR Intents is waited for
/// after the chain has confirmed its transfer, until the exchange credits the Futures balance or gives it up.
public func getIsActivityPendingForUser(_ activity: ApiActivity) -> Bool {
    switch activity {
    case .transaction(let tx):
        return tx.status == .pending || tx.status == .pendingTrusted || tx.extra?.perpsDeposit?.isPending == true
    case .swap(let swap):
        return swap.status == .pending || swap.status == .pendingTrusted
    case .perps(let perps):
        return perps.isPending
    }
}

/// Whether `candidate` is the row of the chain for the local transfer `local`: a row of its message that moves the same
/// amount of the same token, as the transfers of one message share its hash. Whoever missed the replacement of the
/// local row, such as the sheet the send opened after it, follows the transfer by this.
public func getIsChainRowOfLocalTransfer(_ candidate: ApiActivity, local: ApiActivity) -> Bool {
    guard local.isLocal, !candidate.isLocal,
          case .transaction(let localTransfer) = local,
          case .transaction(let transfer) = candidate,
          let messageHash = localTransfer.externalMsgHashNorm else {
        return false
    }
    return transfer.externalMsgHashNorm == messageHash
        && transfer.tokenId == localTransfer.tokenId
        && transfer.amount == localTransfer.amount
        && transfer.type == localTransfer.type
}

func getIsIdLocal(_ id: String) -> Bool {
    id.hasSuffix(":local")
}

func getIsBackendSwapId(_ id: String) -> Bool {
    id.hasSuffix(":backend-swap")
}

/// A perps row the backend built from its journal (`<journalId>::backend-perps`)
func getIsBackendPerpsId(_ id: String) -> Bool {
    id.hasSuffix(":backend-perps")
}

/// Whether the activity stays in the presentation, local and pending indexes. A hidden one does not, except the
/// transfer a perps row hides: the lists hold it beside the row, and show whichever the wallet has a screen for
/// (`getIsActivityHiddenFromList`). The local transfer of the SDK stays among the local ones the same way, so that
/// it is given back when its operation stops short and replaced when the chain reports the transfer.
func getIsActivityIndexed(_ activity: ApiActivity) -> Bool {
    activity.shouldHide != true || activity.isHiddenUnderFutures
}

/// Whether the lists leave the activity out. The backend sends a perps operation both ways, as its row and as the
/// transfer of the wallet hidden under that row, and the wallet lists the one it has a screen for: without Futures
/// there is no perps row, and the transfer is listed as the plain transfer it is.
func getIsActivityHiddenFromList(_ activity: ApiActivity, isFuturesDisabled: Bool) -> Bool {
    guard isFuturesDisabled else { return activity.shouldHide == true }
    if case .perps = activity { return true }
    return activity.shouldHide == true && !activity.isHiddenUnderFutures
}

/// Whether Futures is known to be off. Until the backend config arrives the wallet does not know, and lists a perps
/// operation as its row meanwhile.
func getIsFuturesDisabled() -> Bool {
    ConfigStore.shared.config?.isFuturesEnabled == false
}

/// The pending rows the backend owns among the activities held beyond a snapshot: the swaps and the perps
/// operations, and the local rows that stand for them until their backend rows come, which only those replace. A
/// pending activity of a chain is no row of the backend's, and the snapshot handling drops it.
func getHeldBackendActivityIds(byId: [String: ApiActivity], snapshotIds: Set<String>) -> [String] {
    byId.values
        .filter { activity in
            !snapshotIds.contains(activity.id)
                && getIsOfBackend(activity)
                && getIsActivityPendingForUser(activity)
        }
        .map(\.id)
        .sorted()
}

/// Whether the row is the backend's: a swap or perps row of the backend, or the local one of the SDK that stands for it
/// until it comes (`getBackendRowId` in the SDK, which names such a row by that of the backend)
func getIsOfBackend(_ activity: ApiActivity) -> Bool {
    if getIsBackendSwapId(activity.id) || getIsBackendPerpsId(activity.id) { return true }
    switch activity {
    case .swap, .perps:
        return getIsIdLocal(activity.id)
    case .transaction:
        return false
    }
}

/// The perps rows and the transfers hidden under them, wherever in the history they are. A reconciliation has to see
/// them: a local row is replaced by the backend row of its journal id, and a hidden transfer is given back when its
/// operation stops short.
func getFuturesReconciliationActivities(_ byId: [String: ApiActivity]) -> [ApiActivity] {
    byId.values.filter { activity in
        activity.kind == .perps || activity.extra?.reconciliation?.reason == "perps-transfer"
    }
}

/// The transfers the given perps rows hide, as the history shows them once the rows are gone
func releaseFuturesLegs(_ activities: [ApiActivity], rows: [ApiFuturesActivity]) -> [ApiActivity] {
    let rowByOperationId = Dictionary(
        rows.map { ("perps:\(getParsedTxId(id: $0.id).hash)", $0) },
        uniquingKeysWith: { first, _ in first }
    )
    return activities.compactMap { activity in
        guard activity.isHiddenUnderFutures,
              case .transaction(var leg) = activity,
              let row = leg.extra?.reconciliation?.operationId.flatMap({ rowByOperationId[$0] })
        else {
            return nil
        }
        leg.shouldHide = nil
        leg.extra?.reconciliation = nil
        if leg.extra == BaseActivityExtra() {
            leg.extra = nil
        }
        // A CCTP burn is typed by the chain parser; the origin transfer of a NEAR Intents deposit is typed here
        if row.direction == "deposit" && leg.type != .perpsDeposit {
            leg.type = .perpsDeposit
        }
        return .transaction(leg)
    }
}

/// Backend settlement can follow the last chain activity, including for same-chain swaps
func getShouldPollSwap(_ activity: ApiActivity) -> Bool {
    guard case .swap(let swap) = activity, getIsActivityPendingForUser(activity) else {
        return false
    }
    return swap.cex != nil || getIsBackendSwapId(swap.id)
}

/// The backend swaps to ask about again: the pending swap rows, and the swaps of the Futures deposits still on their
/// way. A deposit names its swap itself, because that swap is hidden and may be gone from the store.
func getPolledBackendSwapIds(_ activities: some Sequence<ApiActivity>) -> [String] {
    var ids: [String] = []
    for activity in activities {
        if getShouldPollSwap(activity) {
            ids.append(activity.parsedTxId.hash)
        }
        if let deposit = activity.extra?.perpsDeposit, deposit.isPending, let backendSwapId = deposit.backendSwapId {
            ids.append(backendSwapId)
        }
    }
    return unique(ids)
}

func compareActivityIds(_ idA: String, _ idB: String, byId: [String: ApiActivity]) -> Bool {
    if let activityA = byId[idA], let activityB = byId[idB] {
        return activityA < activityB
    }
    assertionFailure("logic error")
    return idA > idB
}

func preserveActivityStatusProgress(existingActivity: ApiActivity?, incomingActivity: ApiActivity) -> ApiActivity {
    guard let existingActivity,
          existingActivity.kind == incomingActivity.kind else {
        return incomingActivity
    }

    // The SDK settled this summary from chain legs. A history reload of the same ID must not erase its evidence
    // or replace loaded amounts/fees with the backend's earlier estimate.
    if case .swap(let existing) = existingActivity, case .swap(let incoming) = incomingActivity,
       existing.id == incoming.id, existing.status == .completed,
       existing.cex == nil, existing.lifi == nil, existing.layerzero == nil,
       incoming.cex == nil, incoming.lifi == nil, incoming.layerzero == nil,
       existing.extra?.mtwAggregator != nil,
       incoming.extra?.reconciliation?.reason != "ton-partial-failure-deaggregated" {
        let knownLegs = Set(existing.extra?.reconciliation?.hiddenSourceActionIds ?? [])
        let incomingLegs = incoming.extra?.reconciliation?.hiddenSourceActionIds ?? []
        if !knownLegs.isEmpty && (
            activityStatusRank(existingActivity) > activityStatusRank(incomingActivity)
            || (incomingLegs.allSatisfy(knownLegs.contains) && (
                incomingLegs.count < knownLegs.count
                || (existing.shouldLoadDetails != true && incoming.shouldLoadDetails == true)
            ))
        ) {
            return existingActivity
        }
    }

    let shouldPreserveStatus = activityStatusRank(existingActivity) > activityStatusRank(incomingActivity)

    switch (existingActivity, incomingActivity) {
    case (.transaction(let existingTransaction), .transaction(var incomingTransaction)):
        incomingTransaction.etaSeconds = incomingTransaction.etaSeconds ?? existingTransaction.etaSeconds
        if shouldPreserveStatus {
            incomingTransaction.status = existingTransaction.status
        }
        return .transaction(incomingTransaction)
    case (.perps(let existingFutures), .perps(var incomingFutures)):
        // A perps row that replaces another is the backend's, which tells how the operation went. The local row it
        // replaces is the SDK's guess, and may say the operation ended while the backend still follows it.
        guard existingFutures.id == incomingFutures.id, shouldPreserveStatus else { return incomingActivity }
        incomingFutures.status = existingFutures.status
        return .perps(incomingFutures)
    case (.swap(let existingSwap), .swap(var incomingSwap)):
        // Native history merges use the SDK's provider settlement rules
        if incomingSwap.lifi != nil, getIsBackendSwapId(incomingSwap.id) {
            if existingSwap.lifi?.outcome != nil, incomingSwap.lifi?.outcome == nil {
                incomingSwap.status = existingSwap.status
                incomingSwap.to = existingSwap.to
                incomingSwap.toAmount = existingSwap.toAmount
                incomingSwap.lifi = existingSwap.lifi
            }
            return .swap(incomingSwap)
        }
        if incomingSwap.layerzero != nil, existingSwap.layerzero == nil, getIsBackendSwapId(incomingSwap.id) {
            return incomingActivity
        }
        guard shouldPreserveStatus else { return incomingActivity }
        incomingSwap.status = existingSwap.status
        if existingSwap.layerzero != nil, incomingSwap.layerzero != nil {
            incomingSwap.toAmount = existingSwap.toAmount
            incomingSwap.layerzero = existingSwap.layerzero
        }
        if let cexStatus = existingSwap.cex?.status {
            incomingSwap.cex?.status = cexStatus
        }
        return .swap(incomingSwap)
    default:
        return incomingActivity
    }
}

private func activityStatusRank(_ activity: ApiActivity) -> Int {
    switch activity {
    case .transaction(let transaction):
        switch transaction.status {
        case .pending:
            return 1
        case .pendingTrusted:
            return 2
        case .confirmed:
            return 3
        case .completed, .failed:
            return 4
        }
    case .swap(let swap):
        switch swap.status {
        case .pending:
            return 1
        case .pendingTrusted:
            return 2
        case .confirmed:
            return 3
        case .completed, .failed, .expired:
            return 4
        }
    case .perps(let perps):
        switch perps.status {
        case "pending":
            return 1
        case "pendingTrusted":
            return 2
        case "confirmed":
            return 3
        case "completed", "failed", "expired":
            return 4
        default:
            return 0
        }
    }
}

func buildActivityIdsByTokenId(_ activities: [ApiActivity]) -> [String: [String]] {
    return activities.reduce(into: [:]) { acc, activity in
        for tokenId in getActivityTokenIds(activity) {
            acc[tokenId, default: []].append(activity.id)
        }
    }
}

func getActivityTokenIds(_ activity: ApiActivity) -> [String] {
    switch activity {
    case .transaction(let tx):
        if tx.nft != nil {
            return [] // We don't want NFT activities to get into any token activity list
        }
        return [tx.tokenId]
    case .swap(let swap):
        // The credit of a Futures deposit is no token of the wallet
        if swap.isPerpsDeposit {
            return [swap.fromTokenId]
        }
        return Array(OrderedSet([swap.fromTokenId, swap.toTokenId]))
    case .perps(let perps):
        // An order whose withdrawal never reached the wallet is no part of the token's history
        return perps.hasWalletLeg || perps.shouldHide == true ? [perps.tokenId] : []
    }
}
