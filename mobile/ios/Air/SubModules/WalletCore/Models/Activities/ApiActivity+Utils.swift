
import UIKit
import WalletContext

public struct ApiTransactionTypeTitles: ExpressibleByArrayLiteral {
    public let complete: String
    public let inProgress: String
    public let future: String
    
    public init(arrayLiteral elements: String...) {
        self.complete = elements[0]
        self.inProgress = elements[1]
        self.future = elements[2]
    }
}

public enum ActivityAccessoryStatus: Sendable {
    case pending
    case pendingTrusted
    case failed
    case hold
    case expired
}

public struct TransactionAddressDisplayOptions: OptionSet, Sendable {
    public let rawValue: Int

    public init(rawValue: Int) {
        self.rawValue = rawValue
    }

    public static let list = Self(rawValue: 1 << 0)
    public static let details = Self(rawValue: 1 << 1)
    public static let all: Self = [.list, .details]
}

public extension ApiActivity {
    var displayTitle: ApiTransactionTypeTitles {
        WalletCoreAddons.hooks.first { $0.displayTitle(for: self) } ?? coreDisplayTitle
    }

    /// The title the activity's type gives it, whatever an add-on calls it
    var coreDisplayTitle: ApiTransactionTypeTitles {
        // A perps row reads as the operation the user asked for from its first moment, whatever its progress
        if case .perps(let perps) = self {
            let title = perps.title
            return [title, title, title]
        }
        if transaction?.reserveKeyRegistration != nil {
            let title = lang("Quantum Readiness")
            return [title, title, title]
        }
        let isPerpsTransfer = type == .perpsDeposit || type == .perpsWithdraw
        let displayType = isPerpsTransfer && ConfigStore.shared.config?.isFuturesEnabled != true ? nil : type
        let base: ApiTransactionTypeTitles = switch displayType {
        case .approval: ["Token Approval", "Token Approval", "Token Approval"]
        case .stake: ["Staked", "Staking", "$stake_action"]
        case .unstake: ["Unstaked", "Unstaking", "$unstake_action"]
        case .unstakeRequest: ["Requested Unstake", "Requesting Unstake", "$request_unstake_action"]
        case .callContract: ["Called Contract", "Calling Contract", "$call_contract_action"]
        case .excess: ["Excess", "Excess", "Excess"]
        case .contractDeploy: ["Deployed Contract", "Deploying Contract", "$deploy_contract_action"]
        case .bounced: ["Bounced", "Bouncing", "$bounce_action"]
        case .mint: ["Minted", "Minting", "$mint_action"]
        case .burn: ["Burned", "Burning", "$burn_action"]
        case .auctionBid: ["NFT Auction Bid", "Bidding at NFT Auction", "NFT Auction Bid"]
        case .nftAuctionStart: ["Started Auction", "Starting Auction", "$start_nft_auction_action"]
        case .nftAuctionCancel: ["Cancelled Auction", "Cancelling Auction", "$cancel_nft_auction_action"]
        case .dnsChangeAddress: ["Updated Address", "Updating Address", "$update_address_action"]
        case .dnsChangeSite: ["Updated Site", "Updating Site", "$update_site_action"]
        case .dnsChangeSubdomains: ["Updated Subdomains", "Updating Subdomains", "$update_subdomains_action"]
        case .dnsChangeStorage: ["Updated Storage", "Updating Storage", "$update_storage_action"]
        case .dnsDelete: ["Deleted Domain Record", "Deleting Domain Record", "$delete_domain_record_action"]
        case .dnsRenew: ["Renewed Domain", "Renewing Domain", "$renew_domain_action"]
        case .liquidityDeposit: ["Provided Liquidity", "Providing Liquidity", "$provide_liquidity_action"]
        case .liquidityWithdraw: ["Withdrawn Liquidity", "Withdrawing Liquidity", "$withdraw_liquidity_action"]
        case .perpsDeposit: ["Futures Deposit", "Futures Deposit", "$futures_deposit_action"]
        case .perpsWithdraw: ["Futures Withdrawal", "Futures Withdrawal", "$futures_withdraw_action"]
        
        case .nftTrade: ["NFT Bought", "Buying NFT", "Buy NFT"]
        case .nftPurchase: ["NFT Bought", "Buying NFT", "Buy NFT"]
        case .nftReceived: ["Received NFT", "Receiving", "$receive_action"]
        case .nftTransferred: ["Sent NFT", "Sending", "$send_action"]
        case .swap:  ["Swapped", "$swap_activity_title", "$swap_activity_title"]
            
        case nil:
            if transaction?.nft != nil {
                if transaction?.isIncoming == true {
                    ["Received NFT", "Receiving", "$receive_action"]
                } else {
                    ["Sent NFT", "Sending", "$send_action"]
                }
            } else {
                if transaction?.isIncoming == true {
                    ["Received", "Receiving", "$receive_action"]
                } else {
                    ["Sent", "Sending", "$send_action"]
                }
            }
        }
        return [lang(base.complete), lang(base.inProgress), lang(base.future)]
    }
    
    var displayTitleResolved: String {
        let displayTitle = self.displayTitle
        let resolved: String
        if let swap {
            switch swap.displayStatus() {
            case .failed, .expired, .refunded, .hold:
                resolved = displayTitle.future
            case .pending, .waitingForPayment:
                resolved = displayTitle.inProgress
            case .completed:
                resolved = displayTitle.complete
            }
        } else if transaction?.status == .failed {
            resolved = displayTitle.future
        } else if isLocal || getIsActivityPending(self) {
            resolved = displayTitle.inProgress
        } else {
            resolved = displayTitle.complete
        }
        return resolved
    }

    var displayTitleResolvedOptimistic: String {
        resolvedOptimisticDisplayTitle()
    }

    func resolvedOptimisticDisplayTitle(accountChains: Set<ApiChain>? = nil) -> String {
        let displayTitle = self.displayTitle
        let resolved: String
        if let swap {
            switch swap.displayStatus(accountChains: accountChains) {
            case .failed, .expired, .refunded, .hold, .waitingForPayment:
                resolved = displayTitle.future
            case .pending:
                resolved = swap.cex != nil ? displayTitle.inProgress : displayTitle.complete
            case .completed:
                resolved = displayTitle.complete
            }
        } else if transaction?.status == .failed {
            resolved = displayTitle.future
        } else {
            resolved = displayTitle.complete
        }
//        return "\(abs(id.hashValue) % 1000) " + resolved + " " + (transaction?.status.rawValue ?? "")
        return resolved
    }
}

public func activityAccessoryStatus(for activity: ApiActivity) -> ActivityAccessoryStatus? {
    switch activity {
    case .transaction(let tx):
        switch tx.status {
        case .pending:
            if activity.isLocal || !tx.isIncoming {
                return .pendingTrusted
            }
            return .pending
        case .pendingTrusted:
            return .pendingTrusted
        case .failed:
            return .failed
        case .completed, .confirmed:
            // A Futures deposit is waited for until the exchange credits the Futures balance, after the chain has
            // confirmed its transfer
            return tx.extra?.perpsDeposit?.isPending == true ? .pendingTrusted : nil
        }
    case .swap(let swap):
        switch swap.displayStatus() {
        case .failed, .refunded:
            return .failed
        case .expired:
            return .expired
        case .hold:
            return .hold
        case .pending, .waitingForPayment:
            return .pendingTrusted
        case .completed:
            return nil
        }
    case .perps(let perps):
        if perps.status == "failed" {
            return .failed
        }
        if perps.status == "expired" {
            return .expired
        }
        return perps.isPending ? .pendingTrusted : nil
    }
}

public extension ApiActivity {
    
    var isStakingTransaction: Bool {
        switch type {
        case .stake, .unstake, .unstakeRequest:
            return true
        default:
            return false
        }
    }
    
    var isDnsOperation: Bool {
        switch type {
        case .dnsChangeAddress, .dnsChangeSite, .dnsChangeStorage, .dnsChangeSubdomains, .dnsDelete, .dnsRenew:
            return true
        default:
            return false
        }
    }
}
 

public extension ApiActivity {
    var avatarContent: AvatarContent {
        if let content = WalletCoreAddons.hooks.first({ $0.avatarContent(for: self) }) { return content }
        if transaction?.reserveKeyRegistration != nil { return .image("ActionQuantumProtection") }
        let icon: String = switch self.type {
        case .stake, .unstake, .unstakeRequest:
            "ActionStake"
        case .nftReceived:
            "ActionReceive"
        case .nftTransferred:
            "ActionSend"
        case .approval, .callContract:
            "ActionContract"
        case .excess:
            "ActionReceive"
        case .contractDeploy:
            "ActionContract"
        case .bounced:
            "ActionReceive"
        case .mint:
            "ActionMint"
        case .burn:
            "ActionBurn"
        case .auctionBid, .nftAuctionStart, .nftAuctionCancel:
            "ActionAuctionBid"
        case .nftTrade:
            "ActionNftBought"
        case .nftPurchase:
            "ActionNftBought"
        case .dnsChangeAddress, .dnsChangeSite, .dnsChangeSubdomains, .dnsChangeStorage, .dnsDelete, .dnsRenew:
            "ActionSiteTon"
        case .liquidityDeposit, .perpsDeposit:
            "ActionProvidedLiquidity"
        case .liquidityWithdraw, .perpsWithdraw:
            "ActionWithdrawnLiquidity"
        case .swap:
            "ActionSwap"
        case nil:
            transaction?.isIncoming == true ? "ActionReceive" : "ActionSend"
        }
        return .image(icon)
    }
    
    private var green: [UIColor] { UIColor.air.greenGradient }
    private var red: [UIColor] { UIColor.air.redGradient }
    private var gray: [UIColor] { UIColor.air.grayGradient }
    private var blue: [UIColor] { UIColor.air.blueGradient }
    private var indigo: [UIColor] { UIColor.air.indigoGradient }
    
    var iconColors: [UIColor] {
        if let perps, perps.isError {
            return red
        }
        if let transaction, transaction.reserveKeyRegistration != nil, transaction.status != .failed {
            return indigo
        }
        let colors: [UIColor] = switch self.type {
        case .stake:
            indigo
        case .unstake:
            green
        case .unstakeRequest:
            blue
        case .nftReceived:
            green
        case .nftTransferred:
            blue
        case .approval, .callContract:
            gray
        case .excess:
            green
        case .contractDeploy:
            gray
        case .bounced:
            red
        case .mint:
            green
        case .burn:
            red
        case .auctionBid, .nftAuctionStart, .nftAuctionCancel:
            blue
        case .nftTrade:
            blue
        case .nftPurchase:
            blue
        case .dnsChangeAddress, .dnsChangeSite, .dnsChangeSubdomains, .dnsChangeStorage, .dnsDelete, .dnsRenew:
            gray
        case .liquidityDeposit, .perpsDeposit:
            blue
        case .liquidityWithdraw, .perpsWithdraw:
            green
        case .swap:
            switch swap?.displayStatus() {
            case .some(.hold):
                gray
            case .some(.expired), .some(.refunded), .some(.failed):
                red
            default:
                blue
            }
        case nil:
            if transaction?.status == .failed {
                red
            } else {
                transaction?.isIncoming == true ? green : blue
            }
        }
        return colors
    }
    
    var addressToShow: String {
        return transaction?.addressToShow ?? " "
    }
    
    var peerAddress: String? {
        return transaction?.isIncoming == true ? transaction?.fromAddress : transaction?.toAddress
    }
}


public extension ApiActivity {
    func shouldIncludeForTokenId(_ tokenId: String?) -> Bool {
        if let tokenId {
            return switch self {
            case .transaction(let tx):
                tx.tokenId == tokenId
            case .swap(let swap):
                swap.toTokenId == tokenId || swap.fromTokenId == tokenId
            case .perps:
                getActivityTokenIds(self).contains(tokenId)
            }
        } else {
            return true
        }
    }
}


public extension ApiActivity {
    
    var isTinyOrScamTransaction: Bool {
        if isScamTransaction {
            return true
        }
        switch self {
        case .transaction(let transaction):
            if transaction.nft != nil {
                return false
            }
            
            let isOutgoingBouncedSpam = type == .bounced && !transaction.isIncoming
            let isMint = type == .mint
            if type != nil && !isOutgoingBouncedSpam && !isMint {
                return false
            }

            // A plain outgoing transfer is one the user signed themselves. Hiding it by value would make their own
            // transaction disappear right after it confirms, so the cost threshold only applies to unsolicited activity.
            if type == nil && !transaction.isIncoming {
                return false
            }

            guard let token = TokenStore.tokens[tokenId] else {
                return false
            }
            return abs(bigIntToDouble(amount: transaction.amount, decimals: token.decimals)) * (token.priceUsd ?? 0) < TINY_TRANSFER_MAX_COST
        case .swap, .perps:
            return false
        }
    }
    
    var isScamTransaction: Bool {
        return transaction?.metadata?.isScam == true // TODO: ||  getIsTransactionWithPoisoning(transaction))
    }

    var shouldShowTransactionComment: Bool {
        return !isStakingTransaction && !isScamTransaction
    }

    enum AmountDisplayMode {
        case hide
        case noSign
        case normal
        case approval
        case swap
    }
    var amountDisplayMode: AmountDisplayMode {
        switch self {
        case .transaction(let tx):
            if type == .approval {
                return .approval
            }
            let isPlainTransfer = type == nil && tx.nft == nil
            // The record travels in a transfer of the wallet to itself, which moves no money
            if (!isPlainTransfer && tx.amount == 0) || tx.reserveKeyRegistration != nil {
                return .hide
            } else if type == .stake || type == .unstake {
                return .noSign
            } else {
                return .normal
            }
        case .swap:
            return .swap
        case .perps(let perps):
            // An order whose withdrawal never reached the wallet moved no money of the wallet
            return perps.hasWalletLeg ? .normal : .hide
        }
    }

    var transactionAddressDisplayOptions: TransactionAddressDisplayOptions {
        guard case .transaction(let transaction) = self else {
            return []
        }

        if type == .nftTrade || type == .nftPurchase {
            return transaction.extra?.marketplace == nil ? [] : .list
        }

        let shouldHide = isOurStakingTransaction
            || transaction.reserveKeyRegistration != nil
            || type == .burn
            || (!transaction.isIncoming && transaction.nft != nil && transaction.toAddress == transaction.nft?.address)
            || (transaction.isIncoming && type == .excess && transaction.fromAddress == BURN_ADDRESS)

        if shouldHide {
            return []
        }

        return .all
    }

    func shouldShowTransactionAddress(in options: TransactionAddressDisplayOptions) -> Bool {
        transactionAddressDisplayOptions.contains(options)
    }
    
    /** "Our" is staking that can be controlled with My Wallet app */
    var isOurStakingTransaction: Bool {
        if case .transaction(let tx) = self {
            return isStakingTransaction && ALL_STAKING_POOLS.contains(tx.isIncoming ? tx.fromAddress ?? "" : tx.toAddress ?? "")
        }
        return false
    }

    var shouldShowTransactionAnnualYield: Bool {
        return type == .stake && isOurStakingTransaction
    }
    
    var timestampDate: Date {
        Date(timeIntervalSince1970: Double(timestamp) / 1000)
    }
}

public extension ApiTransactionActivity {
    var isMintCardRefund: Bool {
        isIncoming && type != .nftTrade && fromAddress == MINT_CARD_ADDRESS
            && comment == MINT_CARD_REFUND_COMMENT && getChainByTokenId(tokenId) == .ton
    }

    var activityAmountPreset: AdaptivePreset<ApiToken>? {
        isMintCardRefund ? nil : .defaultAdaptive
    }

    func formatApprovalAmount(token: ApiToken) -> String {
        if isApprovalUnlimited == true {
            return "∞ \(token.symbol)"
        }
        return TokenAmount(amount, token).formatted(.defaultAdaptive, showMinus: false, roundHalfUp: false)
    }
}
