
import UIKit
import WalletContext
import WalletCoreTypes

public struct ApiSwapActivity: BaseActivity, Codable, Equatable, Hashable, Sendable {
    
    // BaseActivity
    public let id: String
    public var kind: String = "swap"
    public var shouldHide: Bool?
    public let externalMsgHashNorm: String?
    /** Hash of the root transaction of the trace (Toncenter `trace_id`). Only for TON. */
    public var traceId: String?
    public var shouldReload: Bool?
    public var shouldLoadDetails: Bool?
    public var extra: BaseActivityExtra?

    public let timestamp: Int64
    public let lt: Int64?
    public let from: String
    public let fromAmount: MDouble
    public var to: String
    public var toAmount: MDouble
    public let networkFee: MDouble? // FIXME: Had to add ? for comatibility
    public let swapFee: MDouble? // FIXME: Had to add ? for comatibility
    public let ourFee: MDouble?
    public let cexLabel: ApiSwapCexLabel?
    public var status: ApiSwapStatus
    public let msgHash: String?
    public let hashes: [String]?
    public let transactionIds: ApiSwapTransactionIds
    public let isCanceled: Bool?
    public var cex: ApiSwapCexTransactionExtras?
    public var lifi: ApiSwapLifiDetails?
    public var layerzero: ApiSwapLayerzeroDetails?
    /// Set on the swap the backend keeps for a Futures deposit. The SDK hides such a row and writes what it says on
    /// the transfer of the deposit, so nothing here draws it. It is stored so that the SDK gets it back as it sent it.
    public var perpsDeposit: ApiSwapPerpsDeposit?
}

public struct ApiSwapPerpsDeposit: Codable, Equatable, Hashable, Sendable {
    /// The journal activity the deposit funds
    public let activityId: String
}

public struct ApiSwapLifiDetails: Codable, Equatable, Hashable, Sendable {
    public let outcome: Outcome?
    public let quotedTo: String
    public let quotedToAmount: String
    public let received: Received?

    public enum Outcome: String, Codable, Sendable {
        case completed
        case partial
        case refunded
    }

    public struct Received: Codable, Equatable, Hashable, Sendable {
        public let chain: ApiChain
        public let tokenAddress: String
        public let symbol: String
        public let decimals: Int
        public let amount: String
    }
}

public struct ApiSwapLayerzeroDetails: Codable, Equatable, Hashable, Sendable {
    public let quoteId: String
    public let status: String?
}

public enum ApiSwapStatus: String, Codable, Sendable {
    case pending
    case pendingTrusted
    case confirmed
    case completed
    case failed
    case expired
}


public struct ApiSwapTransactionRef: Codable, Equatable, Hashable, Sendable {
    public let hash: String
    public let chain: ApiChain
}

public struct ApiSwapTransactionIds: Codable, Equatable, Hashable, Sendable {
    public let outgoing: ApiSwapTransactionRef?
    public let incoming: ApiSwapTransactionRef?

    public init(outgoing: ApiSwapTransactionRef? = nil, incoming: ApiSwapTransactionRef? = nil) {
        self.outgoing = outgoing
        self.incoming = incoming
    }
}

public enum SwapDisplayStatus: Sendable, Equatable {
    case pending
    case waitingForPayment
    case hold
    case expired
    case refunded
    case failed
    case completed

    public var isPending: Bool {
        switch self {
        case .pending, .waitingForPayment:
            true
        case .hold, .expired, .refunded, .failed, .completed:
            false
        }
    }

    public var isError: Bool {
        switch self {
        case .expired, .refunded, .failed:
            true
        case .pending, .waitingForPayment, .hold, .completed:
            false
        }
    }
}

public struct ApiSwapCexTransactionExtras: Codable, Equatable, Hashable, Sendable {
    public let payinAddress: String
    public let payoutAddress: String
    public let payinExtraId: String?
    public var status: ApiSwapCexTransactionStatus
    public let transactionId: String
    public let providerName: String?
    public let supportUrl: String?
    public let supportEmail: String?
}

public enum ApiSwapCexTransactionStatus: String, Codable, Sendable {
    case new
    case waiting
    case confirming
    case exchanging
    case sending
    case finished
    case failed
    case refunded
    case hold
    case overdue
    case expired
    case confirmed
    
    // FIXME: added for compatibility
    case pending
    
    public enum UIStatus: Codable, Sendable {
        case waiting
        case pending
        case expired
        case failed
        case completed
    }
    public var uiStatus: UIStatus {
        switch self {
        case .new, .waiting, .confirming, .exchanging, .sending, .hold, .pending:
            return .pending
        case .expired, .refunded, .overdue:
            return .expired
        case .failed:
            return .failed
        case .finished, .confirmed:
            return .completed
        }
    }
}

public extension ApiSwapActivity {
    var displayTransactionIds: ApiSwapTransactionIds {
        if transactionIds.outgoing != nil || transactionIds.incoming != nil {
            return transactionIds
        }
        guard let chain = getChainByTokenId(from) else { return .init() }

        let hash: String?
        if cex == nil {
            let activity = ApiActivity.swap(self)
            // Match the web fallback: summary IDs identify swap records, not onchain transactions.
            let isSummary = activity.isBackendSwapId || activity.isLocal
            hash = traceId ?? externalMsgHashNorm ?? hashes?.first ?? (isSummary ? nil : activity.parsedTxId.hash)
        } else {
            hash = hashes?.first
        }
        guard let hash = hash?.nilIfEmpty else { return .init() }
        return .init(outgoing: .init(hash: hash, chain: chain))
    }

    var cexWaitingDeadline: Date {
        Date(timeIntervalSince1970: Double(timestamp) / 1000 + 3 * 60 * 60)
    }

    func shouldShowCexSupport(at date: Date = .now) -> Bool {
        guard let cex, cex.status != .finished, cex.status != .confirmed else { return false }
        return cex.status == .hold || date >= cexWaitingDeadline
    }

    func displayStatus(accountChains: Set<ApiChain>? = nil, at date: Date = .now) -> SwapDisplayStatus {
        if let cexStatus = cex?.status {
            if (cexStatus == .new || cexStatus == .waiting), date >= cexWaitingDeadline {
                return .expired
            }
            switch cexStatus {
            case .expired, .overdue:
                return .expired
            case .refunded:
                return .refunded
            case .failed:
                return .failed
            case .hold:
                return .hold
            case .finished, .confirmed:
                return .completed
            case .waiting:
                if let accountChains, !getShouldSkipSwapWaitingStatus(swap: self, accountChains: accountChains) {
                    return .waitingForPayment
                }
                return .pending
            case .new, .confirming, .exchanging, .sending, .pending:
                return .pending
            }
        }

        switch status {
        case .failed:
            return .failed
        case .expired:
            return .expired
        case .pending, .pendingTrusted:
            return .pending
        case .completed, .confirmed:
            return .completed
        }
    }

    var isPerpsDeposit: Bool {
        perpsDeposit != nil
    }

    var fromToken: ApiToken? {
        TokenStore.getToken(tokenIdOrAddress: from)
    }
    
    var toToken: ApiToken? {
        TokenStore.getToken(tokenIdOrAddress: to)
    }

    var displayFromToken: ApiToken {
        TokenStore.getDisplayToken(tokenIdOrAddress: from)
    }

    var displayToToken: ApiToken {
        TokenStore.getDisplayToken(tokenIdOrAddress: to)
    }
    
    var fromTokenId: String {
        fromToken?.tokenId ?? from
    }

    var toTokenId: String {
        toToken?.tokenId ?? to
    }

    var fromAmountInt64: BigInt? {
        guard let decimals = fromToken?.decimals else { return nil }
        return fromAmount.exactBigintAmount(decimals: decimals)
    }
    
    var toAmountInt64: BigInt? {
        guard let decimals = toToken?.decimals else { return nil }
        return toAmount.exactBigintAmount(decimals: decimals)
    }

    var displayFromAmount: TokenAmount {
        TokenAmount(fromAmount.exactBigintAmount(decimals: displayFromToken.decimals), displayFromToken)
    }

    var displayToAmount: TokenAmount {
        TokenAmount(toAmount.exactBigintAmount(decimals: displayToToken.decimals), displayToToken)
    }
    
    var fromSymbolName: String {
        fromToken?.symbol ?? ""
    }
    
    var toSymbolName: String {
        toToken?.symbol ?? ""
    }
}

public func getSwapType(from: String, to: String, accountChains: Set<ApiChain>) -> SwapType {
    let fromChain = getChainByTokenId(from)
    let toChain = getChainByTokenId(to)
    
    if let fromChain, fromChain == toChain && fromChain.isOnchainSwapSupported {
        return .onChain
    }
    if let fromChain, let toChain, accountChains.contains(fromChain) && accountChains.contains(toChain) {
        return .crosschainInsideWallet
    }
    if let fromChain, accountChains.contains(fromChain) {
        return .crosschainFromWallet
    }
    return .crosschainToWallet
}

public func getShouldSkipSwapWaitingStatus(swap: ApiSwapActivity, accountChains: Set<ApiChain>) -> Bool {
    getSwapType(from: swap.from, to: swap.to, accountChains: accountChains).cexTopology != .toWallet
}

public func getShouldSkipSwapWaitingStatus(activity: ApiActivity, accountChains: Set<ApiChain>) -> Bool {
    if let swap = activity.swap {
        return getShouldSkipSwapWaitingStatus(swap: swap, accountChains: accountChains)
    }
    return false
}
