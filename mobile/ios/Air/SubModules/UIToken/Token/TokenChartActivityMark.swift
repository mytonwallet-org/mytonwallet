import Foundation
import WalletCore

struct TokenChartActivityMark: Equatable {
    enum Kind: Equatable {
        case swap
        case transfer
        case staking
    }

    var id: String
    var timestamp: TimeInterval
    var value: Double
    var kind: Kind
    var isIncoming: Bool
}

extension TokenChartActivityMark {
    static func marks(history: [[Double]], activities: [ApiActivity], tokenId: String) -> [TokenChartActivityMark] {
        guard let firstTime = history.first?[0] else { return [] }
        return activities.compactMap { activity in
            let timestamp = TimeInterval(activity.timestamp) / 1000
            guard timestamp >= firstTime, let (kind, isIncoming) = appearance(of: activity, tokenId: tokenId) else {
                return nil
            }
            return TokenChartActivityMark(id: activity.id, timestamp: timestamp,
                                          value: value(in: history, at: timestamp), kind: kind, isIncoming: isIncoming)
        }
    }

    private static func appearance(of activity: ApiActivity, tokenId: String) -> (Kind, isIncoming: Bool)? {
        switch activity {
        case .swap(let swap):
            guard !swap.displayStatus().isError, swap.isCanceled != true, swap.from != swap.to else {
                return nil
            }
            if swap.toTokenId == tokenId { return (.swap, true) }
            if swap.fromTokenId == tokenId { return (.swap, false) }
            return nil
        case .transaction(let transaction):
            guard transaction.status != .failed, transaction.nft == nil, transaction.amount != 0,
                  transaction.tokenId == tokenId, transaction.type == nil || activity.isStakingTransaction else {
                return nil
            }
            return (transaction.type == nil ? .transfer : .staking, transaction.isIncoming)
        case .perps:
            // A perps operation is no trade of the token: the Futures screens show it
            return nil
        }
    }

    private static func value(in history: [[Double]], at time: TimeInterval) -> Double {
        var lower = 0
        var upper = history.count
        while lower < upper {
            let middle = (lower + upper) / 2
            if history[middle][0] < time {
                lower = middle + 1
            } else {
                upper = middle
            }
        }
        if lower == history.count { return history[history.count - 1][1] }
        if lower == 0 { return history[0][1] }

        let previous = history[lower - 1]
        let next = history[lower]
        return previous[1] + (next[1] - previous[1]) * (time - previous[0]) / (next[0] - previous[0])
    }
}
