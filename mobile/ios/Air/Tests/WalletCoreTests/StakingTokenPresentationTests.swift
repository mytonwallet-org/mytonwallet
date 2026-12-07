import Testing
import WalletContext
import WalletCoreTypes
@testable import WalletCore

@Suite("Staking Token Presentation")
struct StakingTokenPresentationTests {
    @Test
    func `empty MY staking does not expose Earn or an accessory`() {
        let data = makeStakingData(balance: 0, unclaimedRewards: 0, annualYield: 0)
        let base = data.stakingTokenPresentation(tokenId: MYCOIN_TOKEN_ID, isStaking: false)

        #expect(!data.isEarnAvailable(forTokenId: MYCOIN_TOKEN_ID))
        #expect(!data.isEarnAvailable(forTokenId: STAKED_MYCOIN_TOKEN_ID))
        #expect(base?.accessory == nil)
        #expect(base?.badge == nil)
    }

    @Test
    func `empty staking has no position`() {
        let data = makeStakingData(balance: 0, unclaimedRewards: 0, annualYield: 0)

        #expect(!data.hasStakingPosition())
        #expect(!data.hasStakingPosition(forTokenId: MYCOIN_TOKEN_ID))
        #expect(!data.hasStakingPosition(forTokenId: STAKED_MYCOIN_TOKEN_ID))
    }

    @Test
    func `rewards and pending unstake keep staking position active`() {
        let rewards = makeStakingData(balance: 0, unclaimedRewards: 1, annualYield: 0)
        let unstaking = makeStakingData(
            balance: 0,
            unclaimedRewards: 0,
            unstakeRequestAmount: 1,
            annualYield: 0
        )

        #expect(rewards.hasStakingPosition())
        #expect(rewards.hasStakingPosition(forTokenId: MYCOIN_TOKEN_ID))
        #expect(unstaking.hasStakingPosition())
        #expect(unstaking.hasStakingPosition(forTokenId: MYCOIN_TOKEN_ID))
    }

    @Test
    func `existing MY stake remains visible`() {
        let data = makeStakingData(balance: 1, unclaimedRewards: 0, annualYield: 0)

        #expect(data.hasMycoinStakeOrRewards)
        #expect(data.isEarnAvailable(forTokenId: MYCOIN_TOKEN_ID))
        #expect(data.hasStakingPosition())
        #expect(data.hasStakingPosition(forTokenId: STAKED_MYCOIN_TOKEN_ID))
    }

    @Test
    func `unclaimed MY rewards remain visible`() {
        let data = makeStakingData(balance: 0, unclaimedRewards: 1, annualYield: 0)

        #expect(data.hasMycoinStakeOrRewards)
        #expect(data.isEarnAvailable(forTokenId: STAKED_MYCOIN_TOKEN_ID))
    }

    @Test
    func `zero APY MY position uses inactive accessory only on staking representations`() {
        let data = makeStakingData(balance: 1, unclaimedRewards: 0, annualYield: 0)

        let base = data.stakingTokenPresentation(tokenId: MYCOIN_TOKEN_ID, isStaking: false)
        let stakingRow = data.stakingTokenPresentation(tokenId: MYCOIN_TOKEN_ID, isStaking: true)
        let stakedToken = data.stakingTokenPresentation(tokenId: STAKED_MYCOIN_TOKEN_ID, isStaking: false)

        #expect(base?.accessory == nil)
        #expect(stakingRow?.accessory == .inactive)
        #expect(stakingRow?.badge == nil)
        #expect(stakedToken?.accessory == .inactive)
        #expect(stakedToken?.badge == nil)
    }

    @Test
    func `empty positive APY staking uses a disabled badge without an accessory on the base token`() {
        let data = makeStakingData(
            tokenId: TON_USDE_TOKEN_ID,
            balance: 0,
            unclaimedRewards: 0,
            annualYield: 12
        )

        let base = data.stakingTokenPresentation(tokenId: TON_USDE_TOKEN_ID, isStaking: false)
        let stakingRow = data.stakingTokenPresentation(tokenId: TON_USDE_TOKEN_ID, isStaking: true)

        #expect(base?.accessory == nil)
        #expect(base?.badge?.isActive == false)
        #expect(stakingRow?.accessory == nil)
    }

    @Test
    func `positive APY position uses active accessory on staking row and staked token`() {
        let data = makeStakingData(
            tokenId: TON_USDE_TOKEN_ID,
            balance: 1,
            unclaimedRewards: 0,
            annualYield: 12
        )

        let base = data.stakingTokenPresentation(tokenId: TON_USDE_TOKEN_ID, isStaking: false)
        let stakingRow = data.stakingTokenPresentation(tokenId: TON_USDE_TOKEN_ID, isStaking: true)
        let stakedToken = data.stakingTokenPresentation(tokenId: TON_TSUSDE_TOKEN_ID, isStaking: false)

        #expect(base?.accessory == nil)
        #expect(base?.badge == nil)
        #expect(stakingRow?.accessory == .active)
        #expect(stakingRow?.badge?.isActive == true)
        #expect(stakedToken?.accessory == .active)
        #expect(stakedToken?.badge?.isActive == true)
    }

    @Test
    func `Earn availability requires matching staking state`() {
        let data = makeStakingData(
            tokenId: TON_USDE_TOKEN_ID,
            balance: 0,
            unclaimedRewards: 0,
            annualYield: 12
        )

        #expect(data.isEarnAvailable(forTokenId: TON_USDE_TOKEN_ID))
        #expect(data.isEarnAvailable(forTokenId: TON_TSUSDE_TOKEN_ID))
        #expect(!data.isEarnAvailable(forTokenId: "unknown-token"))
    }

    private func makeStakingData(
        tokenId: String = MYCOIN_TOKEN_ID,
        balance: BigInt,
        unclaimedRewards: BigInt,
        unstakeRequestAmount: BigInt? = nil,
        annualYield: Double
    ) -> MStakingData {
        let stateId = tokenId == TON_USDE_TOKEN_ID ? "ethena" : MYCOIN_STAKING_POOL
        let state = ApiStakingState.jetton(ApiStakingStateJetton(
            id: stateId,
            tokenId: tokenId,
            annualYield: MDouble(annualYield),
            yieldType: .apy,
            balance: balance,
            pool: stateId,
            unstakeRequestAmount: unstakeRequestAmount,
            tokenAddress: "token-address",
            unclaimedRewards: unclaimedRewards,
            stakeWalletAddress: "stake-wallet-address",
            tokenAmount: 0,
            period: 0,
            tvl: 0,
            dailyReward: 0,
            poolWallets: nil
        ))
        return MStakingData(
            accountId: "my-staking-test",
            stateById: [stateId: state],
            totalProfit: 0,
            shouldUseNominators: nil
        )
    }
}
