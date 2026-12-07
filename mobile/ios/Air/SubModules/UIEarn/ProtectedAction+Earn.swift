import Foundation
import ProtectedAction
import UIKit
import WalletContext
import WalletCore

extension ProtectedAction where HeaderView == StakingConfirmHeaderView, Result == ApiMfaProtectedResult {
    static func foreignUnstake(account: MAccount, chain: ApiChain, providerName: String, draft: ApiForeignUnstakeDraft) -> Self {
        Self(
            account: account,
            software: .single { enclaveToken in
                try await Api.submitForeignUnstake(accountId: account.id, chain: chain, providerName: providerName, draft: draft, enclaveToken: enclaveToken)
            },
            hardware: .single {
                let result = try await Api.submitForeignUnstake(accountId: account.id, chain: chain, providerName: providerName, draft: draft, enclaveToken: nil)
                return ActionSubmissionReceipt(payload: result, activityIds: result.protectedActionActivityIds)
            },
            confirmation: .init(
                title: lang("Confirm Unstaking"),
                header: StakingConfirmHeaderView(
                    mode: .unstake,
                    tokenAmount: TokenAmount(draft.amountNative, TokenStore.getNativeToken(chain: chain))
                ),
                successToast: SuccessToast(colors: UIColor.air.greenGradient, title: lang("Unstaked"))
            )
        )
    }

    static func stake(model: AddStakeModel, account: MAccount) throws -> Self {
        guard let snapshot = model.currentDraftSnapshot,
              snapshot.draft.error == nil,
              snapshot.request.accountId == account.id else {
            throw DisplayError(text: lang("Transaction is not ready"))
        }
        let amount = snapshot.request.amount
        let stakingState = snapshot.request.stakingState
        let realFee = getStakeOperationFee(stakingType: stakingState.type, stakeOperation: .stake).real
        return Self(
            account: account,
            software: .single { enclaveToken in
                try await Api.submitStakeProtected(
                    accountId: account.id,
                    enclaveToken: enclaveToken,
                    amount: amount,
                    state: stakingState,
                    realFee: realFee
                )
            },
            hardware: .single {
                let activityId = try await Api.submitStake(
                    accountId: account.id,
                    enclaveToken: nil,
                    amount: amount,
                    state: stakingState,
                    realFee: realFee
                )
                return ActionSubmissionReceipt(activityIds: [activityId])
            },
            confirmation: .init(
                title: lang("Confirm Staking"),
                header: StakingConfirmHeaderView(
                    mode: .stake,
                    tokenAmount: TokenAmount(amount, model.baseToken)
                ),
                successToast: SuccessToast(colors: UIColor.air.indigoGradient, title: ActivityDetailsContext.stakeConfirmation.displayTitle)
            ),
            completion: stakingActivityCompletion(context: .stakeConfirmation)
        )
    }

    static func unstake(model: UnstakeModel, account: MAccount) throws -> Self {
        guard let snapshot = model.currentDraftSnapshot,
              snapshot.draft.error == nil,
              snapshot.request.accountId == account.id else {
            throw DisplayError(text: lang("Transaction is not ready"))
        }
        let stakingState = snapshot.request.stakingState
        let displayedAmount = snapshot.request.amount
        let submitAmount: BigInt = switch stakingState.type {
        case .nominators:
            stakingState.balance
        default:
            try snapshot.draft.tokenAmount.orThrow()
        }
        let realFee = getStakeOperationFee(stakingType: stakingState.type, stakeOperation: .unstake).real
        let estimatedPayoutAt: Date? = if (stakingState.type == .liquid || stakingState.type == .nominators),
                                         getIsLongUnstake(state: stakingState, amount: displayedAmount) == true,
                                         let payoutTime = getUnstakeTime(state: stakingState), payoutTime > .now {
            payoutTime
        } else {
            nil
        }
        let context = ActivityDetailsContext.unstakeRequestConfirmation(estimatedPayoutAt: estimatedPayoutAt)
        return Self(
            account: account,
            software: .single { enclaveToken in
                try await Api.submitUnstakeProtected(
                    accountId: account.id,
                    enclaveToken: enclaveToken,
                    amount: submitAmount,
                    state: stakingState,
                    realFee: realFee
                )
            },
            hardware: .single {
                let activityId = try await Api.submitUnstake(
                    accountId: account.id,
                    enclaveToken: nil,
                    amount: submitAmount,
                    state: stakingState,
                    realFee: realFee
                )
                return ActionSubmissionReceipt(activityIds: [activityId])
            },
            confirmation: .init(
                title: lang("Confirm Unstaking"),
                header: StakingConfirmHeaderView(
                    mode: .unstake,
                    tokenAmount: TokenAmount(displayedAmount, model.baseToken)
                ),
                // As the request to unstake in Activity
                successToast: SuccessToast(colors: UIColor.air.blueGradient, title: context.displayTitle)
            ),
            completion: stakingActivityCompletion(context: context)
        )
    }

    static func claimRewards(
        account: MAccount,
        stakingState: ApiStakingState,
        amount: TokenAmount,
        onCommitted: @escaping @MainActor () -> Void
    ) -> Self {
        let isUnlock = amount.token.tokenId == TON_USDE_TOKEN_ID
        let title = isUnlock ? lang("Confirm Unstaking") : lang("Confirm Rewards Claim")
        let realFee = getFee(.claimJettons).real
        return Self(
            account: account,
            software: .single { enclaveToken in
                try await Api.submitStakingClaimOrUnlockProtected(
                    accountId: account.id,
                    enclaveToken: enclaveToken,
                    state: stakingState,
                    realFee: realFee
                )
            },
            hardware: .single {
                let activityId = try await Api.submitStakingClaimOrUnlock(
                    accountId: account.id,
                    enclaveToken: nil,
                    state: stakingState,
                    realFee: realFee
                )
                return ActionSubmissionReceipt(activityIds: [activityId])
            },
            confirmation: .init(
                title: title,
                header: StakingConfirmHeaderView(mode: isUnlock ? .unstake : .claim, tokenAmount: amount),
                successToast: SuccessToast(colors: UIColor.air.greenGradient, title: isUnlock ? lang("Unstaked") : lang("Received"))
            ),
            completion: .finish { _ in
                onCommitted()
            }
        )
    }

    private static func stakingActivityCompletion(
        context: ActivityDetailsContext
    ) -> Completion<ApiMfaProtectedResult> {
        .activity(
            ActivityCompletion(
                sources: [.local, .pendingOrConfirmed],
                context: context,
                matches: { activity, receipt in
                    receipt.correlates(with: activity)
                }
            )
        )
    }

}
