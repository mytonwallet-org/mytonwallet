//
//  ApiActivity.swift
//  WalletCore
//
//  Created by Sina on 3/20/24.
//

import UIKit
import WalletContext

private let log = Log("ApiActivity")

public enum ApiActivity: Equatable, Hashable, Codable, Sendable {
    case transaction(ApiTransactionActivity)
    case swap(ApiSwapActivity)
    case perps(ApiFuturesActivity)

    enum CodingKeys: String, CodingKey {
        case kind
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try container.decode(String.self, forKey: .kind)
        switch kind {
        case "transaction":
            self = try .transaction(.init(from: decoder))
        case "swap":
            self = try .swap(.init(from: decoder))
        case "perps":
            self = try .perps(.init(from: decoder))
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: container, debugDescription: "Unknown activity type: \(kind)")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        switch self {
        case .transaction(let transaction):
            try transaction.encode(to: encoder)
        case .swap(let swap):
            try swap.encode(to: encoder)
        case .perps(let perps):
            try perps.encode(to: encoder)
        }
    }
}

public enum ApiTransactionType: String, Codable, Sendable {
    case approval
    case stake
    case unstake
    case unstakeRequest
    case callContract
    case excess
    case contractDeploy
    case bounced
    case mint
    case burn
    case auctionBid
    case nftAuctionStart
    case nftAuctionCancel
    case nftTrade
    case dnsChangeAddress
    case dnsChangeSite
    case dnsChangeSubdomains
    case dnsChangeStorage
    case dnsDelete
    case dnsRenew
    case liquidityDeposit
    case liquidityWithdraw
    case perpsDeposit = "perps_deposit"
    case perpsWithdraw = "perps_withdraw"
    
    // legacy
    case nftPurchase
    case nftReceived
    case nftTransferred
    
    case swap
}

/// The activity lists of the SDK updates are read one activity at a time: an activity this build cannot read, such as
/// one of a `kind` it does not know, is logged and left out, and the rest of the update still applies
extension KeyedDecodingContainer {
    func decodeActivities(forKey key: Key) throws -> [ApiActivity] {
        try decode([SkippableActivity].self, forKey: key).compactMap(\.activity)
    }

    func decodeActivitiesIfPresent(forKey key: Key) throws -> [ApiActivity]? {
        try decodeIfPresent([SkippableActivity].self, forKey: key)?.compactMap(\.activity)
    }

    func decodeActivitiesByTokenId(forKey key: Key) throws -> [String: [ApiActivity]] {
        try decode([String: [SkippableActivity]].self, forKey: key).mapValues { $0.compactMap(\.activity) }
    }
}

private struct SkippableActivity: Decodable {
    let activity: ApiActivity?

    init(from decoder: any Decoder) throws {
        do {
            activity = try ApiActivity(from: decoder)
        } catch {
            log.error("skipped an activity that does not decode: \(error, .public)")
            activity = nil
        }
    }
}

public extension ApiActivity {
    init(dictionary: [String: Any]) throws {
        self = try JSONSerialization.decode(ApiActivity.self, from: dictionary)
    }
    
    var toDictionary: [String: Any] {
        let data = try! JSONSerialization.encode(self)
        return data as! [String: Any]
    }
}

public extension ApiActivity {
    
    enum Kind {
        case transaction
        case swap
        case perps
    }
    var kind: Kind {
        switch self {
        case .transaction: .transaction
        case .swap: .swap
        case .perps: .perps
        }
    }
    
    var transaction: ApiTransactionActivity? {
        if case .transaction(let tx) = self { tx } else { nil }
    }
    var swap: ApiSwapActivity? {
        if case .swap(let swap) = self { swap } else { nil }
    }
    var perps: ApiFuturesActivity? {
        if case .perps(let perps) = self { perps } else { nil }
    }
}

public extension ApiActivity {
    var id: String {
        switch self {
        case .transaction(let transaction): transaction.id
        case .swap(let swap): swap.id
        case .perps(let perps): perps.id
        }
    }

    var shouldHide: Bool? {
        get {
            switch self {
            case .transaction(let transaction): transaction.shouldHide
            case .swap(let swap): swap.shouldHide
            case .perps(let perps): perps.shouldHide
            }
        }
        set {
            switch self {
            case .transaction(var transaction):
                transaction.shouldHide = newValue
                self = .transaction(transaction)
            case .swap(var swap):
                swap.shouldHide = newValue
                self = .swap(swap)
            case .perps(var perps):
                perps.shouldHide = newValue
                self = .perps(perps)
            }
        }
    }

    var timestamp: Int64 {
        switch self {
        case .transaction(let transaction): transaction.timestamp
        case .swap(let swap): swap.timestamp
        case .perps(let perps): perps.timestamp
        }
    }
    
    var tokenId: String {
        switch self {
        case .transaction(let transaction): transaction.tokenId
        case .swap(let swap): swap.from
        case .perps(let perps): perps.tokenId
        }
    }

    /// Every chain the activity touches: both sides of a swap, but the paid one of the swap of a Futures deposit,
    /// whose credit lands on no chain of the wallet
    var chains: [ApiChain] {
        switch self {
        case .swap(let swap) where !swap.isPerpsDeposit:
            unique([swap.from, swap.to].compactMap(getChainByTokenId))
        default:
            getChainByTokenId(tokenId).map { [$0] } ?? []
        }
    }
    
    /// A perps row has the type of the transfer it stands for, and so its icon
    var type: ApiTransactionType? {
        switch self {
        case .transaction(let transaction): transaction.type
        case .swap: .swap
        case .perps(let perps): perps.isIncoming ? .perpsWithdraw : .perpsDeposit
        }
    }
}

extension ApiActivity: Comparable {
    public static func < (lhs: ApiActivity, rhs: ApiActivity) -> Bool {
        if lhs.timestamp != rhs.timestamp {
            return lhs.timestamp > rhs.timestamp
        }
        return lhs.id > rhs.id
    }
}

extension ApiActivity: BaseActivity {
    public var shouldReload: Bool? {
        switch self {
        case .transaction(let transaction): transaction.shouldReload
        case .swap(let swap): swap.shouldReload
        case .perps(let perps): perps.shouldReload
        }
    }
    
    public var externalMsgHashNorm: String? {
        switch self {
        case .transaction(let transaction): transaction.externalMsgHashNorm
        case .swap(let swap): swap.externalMsgHashNorm
        case .perps(let perps): perps.externalMsgHashNorm
        }
    }
    
    public var shouldLoadDetails: Bool? {
        switch self {
        case .transaction(let transaction): transaction.shouldLoadDetails
        case .swap(let swap): swap.shouldLoadDetails
        case .perps(let perps): perps.shouldLoadDetails
        }
    }
    
    public var extra: BaseActivityExtra? {
        switch self {
        case .transaction(let transaction): transaction.extra
        case .swap(let swap): swap.extra
        case .perps(let perps): perps.extra
        }
    }
}

extension ApiActivity {
    
    public func extractAddress() -> String? {
        if case .transaction(let transaction) = self {
            if transaction.isIncoming {
                return transaction.fromAddress
            } else {
                return transaction.toAddress
            }
        }
        return nil
    }
    
    public var isLocal: Bool {
        return id.hasSuffix(":local")
    }

    /// see: src/util/activities/index.ts > getIsActivityWithHash
    public var hasTransactionHash: Bool {
        !(isLocal && extra?.isHashPending == true)
    }
    
    public var isBackendSwapId: Bool {
        return id.hasSuffix(":backend-swap")
    }
    
    public var isCompleted: Bool {
        switch self {
        case .transaction(let tx):
            tx.status == .completed
        case .swap(let swap):
            swap.status == .completed
        case .perps(let perps):
            perps.status == "completed"
        }
    }

    public var isConfirmedOrCompleted: Bool {
        switch self {
        case .transaction(let tx):
            tx.status == .completed || tx.status == .confirmed
        case .swap(let swap):
            swap.status == .completed || swap.status == .confirmed
        case .perps(let perps):
            perps.status == "completed" || perps.status == "confirmed"
        }
    }

    public var isPendingTrusted: Bool {
        switch self {
        case .transaction(let transaction):
            return transaction.status == .pendingTrusted
        case .swap(let swap):
            return swap.status == .pendingTrusted
        case .perps(let perps):
            return perps.status == "pendingTrusted"
        }
    }

    /// Whether the activity is the transfer a perps row stands for, hidden under that row. A perps row that is
    /// hidden itself carries the same metadata and is not one.
    public var isHiddenUnderFutures: Bool {
        guard case .transaction(let transaction) = self else { return false }
        return transaction.shouldHide == true && transaction.extra?.reconciliation?.reason == "perps-transfer"
    }
}

public struct ParsedTxId {
    public var hash: String
    public var subId: String?
    public var type: UnusualTxType?
}

public enum UnusualTxType: String {
    case backendSwap = "backend-swap"
    case backendPerps = "backend-perps"
    case local = "local"
    case additional = "additional"
}

extension ApiActivity {
    /// see: src/util/acitivities/index.ts > parseTxId
    public var parsedTxId: ParsedTxId {
        getParsedTxId(id: id)
    }
}

public func getParsedTxId(id: String) -> ParsedTxId {
    var hash: String = ""
    var subId: String? = nil
    var type: UnusualTxType? = nil
    
    let split = id.split(separator: ":", omittingEmptySubsequences: false)
    if split.count > 0 {
        hash = String(split[0])
    }
    if split.count > 1 {
        subId = String(split[1])
    }
    if split.count > 2 {
        type = UnusualTxType(rawValue: String(split[2]))
    }
    return ParsedTxId(hash: hash, subId: subId, type: type)
}
