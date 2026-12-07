//
//  StakingConfig.swift
//  MyWalletAir
//
//  Created by nikstar on 18.07.2025.
//

import Foundation
import WalletCore
import WalletContext


public struct StakingConfig: Identifiable, Equatable, Hashable, Sendable {
    public let id: String
    let _baseToken: ApiToken
    let _stakedToken: ApiToken
    public let displayTitle: String
    public let explainTitle: String
    public let explainContent: [String]
    
    init(id: String, baseToken: ApiToken, stakedToken: ApiToken, displayTitle: String, explainTitle: String, explainContent: [String]) {
        self.id = id
        self._baseToken = baseToken
        self._stakedToken = stakedToken
        self.displayTitle = displayTitle
        self.explainTitle = explainTitle
        self.explainContent = explainContent
    }
}

public extension StakingConfig {

    static func config(forTokenId tokenId: String?) -> StakingConfig? {
        return switch tokenId {
        case TONCOIN_TOKEN_ID, STAKED_TON_TOKEN_ID:
            .ton
        case MYCOIN_TOKEN_ID, STAKED_MYCOIN_TOKEN_ID:
            .mycoin
        case TON_USDE_TOKEN_ID, TON_TSUSDE_TOKEN_ID:
            .ethena
        default:
            nil
        }
    }

    static let ton = StakingConfig(
        id: "ton",
        baseToken: .TONCOIN,
        stakedToken: .STAKED_TON,
        displayTitle: ApiToken.TONCOIN.symbol,
        explainTitle: lang("Why this is safe"),
        explainContent: [
            lang("$safe_staking_description1"),
            L10n.safeStakingDescription2(chain: ApiChain.ton.title),
            lang("$safe_staking_description3"),
        ],
    )

    static let mycoin = StakingConfig(
        id: MYCOIN_STAKING_POOL,
        baseToken: .MYCOIN,
        stakedToken: .STAKED_MYCOIN,
        displayTitle: "MY",
        explainTitle: lang("Why this is safe"),
        explainContent: [
            L10n.safeStakingDescriptionJetton1(jvaultLink: "[JVault](\(JVAULT_URL))"),
            lang("$safe_staking_description_jetton2"),
        ],
    )

    static let ethena = StakingConfig(
        id: "ethena",
        baseToken: .TON_USDE,
        stakedToken: .TON_TSUSDE,
        displayTitle: "USDe",
        explainTitle: lang("How does it work?"),
        explainContent: [
            lang("$safe_staking_ethena_description1"),
            lang("$safe_staking_ethena_description2"),
            lang("$safe_staking_ethena_description3"),
        ],
    )
}

public extension StakingConfig {
    var baseTokenId: String { _baseToken.tokenId }
    var stakedTokenId: String { _stakedToken.tokenId }
    var nativeTokenId: String { TONCOIN_TOKEN_ID }
    
    var baseToken: ApiToken { TokenStore.tokens[baseTokenId] ?? _baseToken }
    var stakedToken: ApiToken { TokenStore.tokens[stakedTokenId] ?? _stakedToken }
    var nativeToken: ApiToken { TokenStore.tokens[nativeTokenId] ?? .TONCOIN }
    var canAddStake: Bool { baseTokenId != MYCOIN_TOKEN_ID }
    
    func stakingState(stakingData: MStakingData?) -> ApiStakingState? {
        switch self {
        case .ton:
            return stakingData?.tonState
        default:
            return stakingData?.stateById[id]
        }
    }

    func fullStakingBalance(stakingData: MStakingData?) -> BigInt? {
        stakingState(stakingData: stakingData).flatMap(getFullStakingBalance(state:))
    }
    func unstakeTime(stakingData: MStakingData?) -> Date? {
        stakingState(stakingData: stakingData).flatMap(getUnstakeTime(state:))
    }
    func readyToUnstakeAmount(stakingData: MStakingData?) -> BigInt? {
        if let amount = stakingState(stakingData: stakingData)?.unstakeRequestAmount,
           amount > 0,
           let unstakeTime = unstakeTime(stakingData: stakingData),
           unstakeTime <= Date() {
            return amount
        }
        return nil
    }
}
