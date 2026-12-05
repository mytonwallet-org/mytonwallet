
import Foundation
import WalletContext
import GRDB

public struct MStakingData: Equatable, Hashable, Codable, Sendable, FetchableRecord, PersistableRecord {
    public let accountId: String
    public var stateById: [String: ApiStakingState]
    public var totalProfit: BigInt
    public var shouldUseNominators: Bool?
    
    init(accountId: String, stateById: [String: ApiStakingState], totalProfit: BigInt, shouldUseNominators: Bool?) {
        self.accountId = accountId
        self.stateById = stateById
        self.totalProfit = totalProfit
        self.shouldUseNominators = shouldUseNominators
    }
    
    public static let databaseTableName = "account_staking"
}


extension MStakingData {
    /// An account gets a nominators position only when the API builds one for it, so the position's own
    /// presence answers whether this account stakes through nominators - `shouldUseNominators` is derived
    /// separately and can contradict the list. An active liquid stake wins the tie, nominators being legacy.
    public var tonState: ApiStakingState? {
        let matching = stateById.values.filter { $0.tokenId == TONCOIN_TOKEN_ID }
        if matching.count < 2 {
            return matching.first
        }
        if let liquid = matching.first(where: { $0.type == .liquid }), getIsActiveStakingState(state: liquid) {
            return liquid
        }
        return matching.first(where: { $0.type == .nominators }) ?? matching.first
    }
    public var tonLiquid: ApiStakingStateLiquid? {
        for state in stateById.values {
            if case .liquid(let liquid) = state {
                return liquid
            }
        }
        return nil
    }
    public var tonNominators: ApiStakingStateNominators? {
        for state in stateById.values {
            if case .nominators(let nominators) = state {
                return nominators
            }
        }
        return nil
    }
    public var mycoinState: ApiStakingState? {
        stateById.values.first { $0.tokenId == MYCOIN_TOKEN_ID }
    }
    public var hasMycoinStakeOrRewards: Bool {
        guard let mycoinState else { return false }
        return mycoinState.balance > 0 || (mycoinState.unclaimedRewards ?? 0) > 0
    }
    public var mycoinJetton: ApiStakingStateJetton? {
        for state in stateById.values {
            if case .jetton(let jetton) = state, jetton.tokenId == MYCOIN_TOKEN_ID {
                return jetton
            }
        }
        return nil
    }
    public var ethenaState: ApiStakingState? {
        stateById["ethena"]
    }
    
    public func byTokenId(_ tokenId: String) -> ApiStakingState? {
        if tokenId == TONCOIN_TOKEN_ID {
            return tonState
        } else if tokenId == MYCOIN_TOKEN_ID {
            return mycoinState
        } else if tokenId == TON_USDE_TOKEN_ID {
            return ethenaState
        } else {
            return byStakedTokenId(tokenId)
        }
    }

    public func byStakedTokenId(_ tokenId: String) -> ApiStakingState? {
        if tokenId == STAKED_TON_TOKEN_ID {
            return tonState
        } else if tokenId == STAKED_MYCOIN_TOKEN_ID {
            return mycoinState
        } else if tokenId == TON_TSUSDE_TOKEN_ID {
            return ethenaState
        } else {
            return nil
        }
    }

    public func hasStakingPosition(forTokenId tokenId: String? = nil) -> Bool {
        if let tokenId {
            return byTokenId(tokenId).map(getHasStakingPosition(state:)) == true
        }
        return stateById.values.contains(where: getHasStakingPosition(state:))
    }

    public func stakingTokenPresentation(tokenId: String, isStaking: Bool) -> StakingTokenPresentation? {
        guard let state = byTokenId(tokenId) else { return nil }

        let isStakedRepresentation = isStaking || byStakedTokenId(tokenId) != nil
        let hasStakingPosition = getHasStakingPosition(state: state)
        let showsStakingPresentation = hasStakingPosition ? isStakedRepresentation : !isStakedRepresentation
        let accessory: StakingAccessoryContent? = if hasStakingPosition, showsStakingPresentation {
            state.apy > 0 ? .active : .inactive
        } else {
            nil
        }
        let badge: StakingBadgeContent? = if showsStakingPresentation, state.apy > 0 {
            StakingBadgeContent(
                isActive: hasStakingPosition,
                yieldType: state.yieldType,
                yieldValue: state.apy
            )
        } else {
            nil
        }
        return StakingTokenPresentation(accessory: accessory, badge: badge)
    }

    public func isEarnAvailable(forTokenId tokenId: String) -> Bool {
        guard let state = byTokenId(tokenId) else { return false }
        if state.tokenId == MYCOIN_TOKEN_ID, state.apy == 0 {
            return hasMycoinStakeOrRewards
        }
        return true
    }
}
