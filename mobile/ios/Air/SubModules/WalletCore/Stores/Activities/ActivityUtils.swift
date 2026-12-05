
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
    return !getIsIdLocal(activity.id) && !getIsBackendSwapId(activity.id) && !getIsActivityPending(activity)
}

public func getIsActivityPending(_ activity: ApiActivity) -> Bool {
    switch activity {
    case .transaction(let tx):
        return tx.status == .pending || tx.status == .pendingTrusted
    case .swap(let swap):
        // "Pending" is a blockchain term.
        // CEX activities are never considered pending, because they are originated by the backend instead of the blockchains.
        return (swap.status == .pending || swap.status == .pendingTrusted) && !getIsBackendSwapId(swap.id)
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
    }
}

func getIsIdLocal(_ id: String) -> Bool {
    id.hasSuffix(":local")
}

func getIsBackendSwapId(_ id: String) -> Bool {
    id.hasSuffix(":backend-swap")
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
    }
}

func getActivityListTokenIds(activityIds: Set<String>, byId: [String: ApiActivity]) -> Set<String> {
    var tokenIds = Set<String>()
    
    for id in activityIds {
        if let activity = byId[id] {
            for tokenId in getActivityTokenIds(activity) {
                tokenIds.insert(tokenId)
            }
        }
    }
    
    return tokenIds
}
