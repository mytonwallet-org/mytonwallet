import ContextMenuKit
import UIComponents
import WalletContext
import WalletCore

private let walletTokenMenuStyle = ContextMenuStyle(minWidth: 180.0, maxWidth: 280.0)

@MainActor
final class WalletTokenActions {
    private let accountContext: AccountContext
    private let isInModal: Bool

    init(accountContext: AccountContext, isInModal: Bool) {
        self.accountContext = accountContext
        self.isInModal = isInModal
    }

    func open(_ walletToken: MTokenBalance) {
        let tokenId = walletToken.tokenId
        if walletToken.isStaking || accountContext.stakingData?.byStakedTokenId(tokenId) != nil {
            goToStakedPage(tokenId: tokenId)
        } else {
            guard let token = TokenStore.tokens[tokenId] else {
                return Log.shared.error("Token \(tokenId) not found")
            }
            AppActions.showToken(accountSource: accountContext.source, token: token, isInModal: isInModal)
        }
    }

    private func stakingBaseTokenId(for tokenId: String) -> String? {
        accountContext.stakingData?.byTokenId(tokenId)?.tokenId
    }

    private func goToStakedPage(tokenId: String) {
        AppActions.showEarn(accountContext: accountContext, tokenId: stakingBaseTokenId(for: tokenId))
    }

    private func showEarnForToken(tokenId: String, isStaking: Bool) {
        if isStaking {
            goToStakedPage(tokenId: tokenId)
        } else {
            AppActions.showEarn(accountContext: accountContext, tokenId: tokenId)
        }
    }

    func makeContextMenuConfiguration(walletToken: MTokenBalance) -> ContextMenuConfiguration? {
        let tokenId = walletToken.tokenId
        let matchedStakingState = accountContext.stakingData?.byTokenId(tokenId)
        let isStakingPosition = walletToken.isStaking || accountContext.stakingData?.byStakedTokenId(tokenId) != nil
        let stakingState = isStakingPosition ? matchedStakingState : nil
        let baseTokenId = stakingState?.tokenId ?? tokenId
        guard let token = TokenStore.getToken(tokenId: tokenId) ?? TokenStore.getToken(tokenId: baseTokenId) else {
            return nil
        }
        let account = accountContext.account
        let accountID = account.id
        let isViewMode = !account.supportsSend
        let isServiceToken = token.type == .lp_token || token.isStakedToken || token.isPricelessToken
        let isSwapAvailable = account.supportsSwap && (TokenStore.swapAssets?.contains(where: { $0.tokenId == token.tokenId }) ?? false)

        let canBeClaimed = stakingState.map { getStakingStateStatus(state: $0) == .readyToClaim } ?? false
        let hasUnclaimedRewards = stakingState?.type == .jetton ? (stakingState?.unclaimedRewards ?? 0) > 0 : false
        let isStakingAvailable = !isStakingPosition && accountContext.isEarnAvailable(forTokenId: token.tokenId)
        let isStakingToken = isStakingPosition

        var primaryItems: [ContextMenuItem] = []
        var secondaryItems: [ContextMenuItem] = []

        if !isViewMode {
            if let stakingState {
                if baseTokenId != MYCOIN_TOKEN_ID {
                    primaryItems.append(.action(
                        ContextMenuAction(
                            title: lang("Stake More"),
                            icon: .system("arrow.up"),
                            handler: { [weak self] in
                                self?.showEarnForToken(tokenId: tokenId, isStaking: isStakingToken)
                            }
                        )
                    ))
                }
                if getIsStakingUnstakeable(state: stakingState) && (stakingState.type != .ethena || !canBeClaimed) {
                    let title = stakingState.type == .ethena ? lang("Request Unstaking") : lang("Unstake")
                    primaryItems.append(.action(
                        ContextMenuAction(
                            title: title,
                            icon: .system("arrow.down"),
                            handler: { [weak self] in
                                self?.showEarnForToken(tokenId: tokenId, isStaking: isStakingToken)
                            }
                        )
                    ))
                }
                if canBeClaimed || hasUnclaimedRewards {
                    primaryItems.append(.action(
                        ContextMenuAction(
                            title: lang("Claim Rewards"),
                            icon: .system("bubbles.and.sparkles"),
                            handler: { [weak self] in
                                self?.showEarnForToken(tokenId: tokenId, isStaking: isStakingToken)
                            }
                        )
                    ))
                }
            } else {
                if !isServiceToken {
                    primaryItems.append(.action(
                        ContextMenuAction(
                            title: lang("Fund"),
                            icon: .system("plus"),
                            accessibilityIdentifier: "token_menu_add",
                            handler: { [weak self] in
                                guard let self else { return }
                                AppActions.showReceive(
                                    accountContext: accountContext,
                                    chain: token.chain,
                                    buyingToken: token.tokenId
                                )
                            }
                        )
                    ))
                }
                primaryItems.append(.action(
                    ContextMenuAction(
                        title: lang("Send"),
                        icon: .system("arrow.up"),
                        accessibilityIdentifier: "token_menu_send",
                        handler: { [weak self] in
                            guard let self else { return }
                            AppActions.showSend(accountContext: accountContext, prefilledValues: .init(token: token.tokenId))
                        }
                    )
                ))
                if isSwapAvailable {
                    primaryItems.append(.action(
                        ContextMenuAction(
                            title: lang("Trade"),
                            icon: .system("arrow.left.arrow.right"),
                            accessibilityIdentifier: "token_menu_trade",
                            handler: { [weak self] in
                                guard let self else { return }
                                Task { [accountContext] in
                                    await AppActions.showSwap(
                                        accountContext: accountContext,
                                        defaultSellingToken: token.tokenId,
                                        defaultBuyingToken: nil,
                                        defaultSellingAmount: nil,
                                        push: nil
                                    )
                                }
                            }
                        )
                    ))
                }
                if isStakingAvailable {
                    primaryItems.append(.action(
                        ContextMenuAction(
                            title: lang("Stake"),
                            icon: .system("cylinder.split.1x2"),
                            accessibilityIdentifier: "token_menu_stake",
                            handler: { [weak self] in
                                guard let self else { return }
                                AppActions.showEarn(accountContext: accountContext, tokenId: token.tokenId)
                            }
                        )
                    ))
                }
            }
        }

        let assetsAndActivityData = AssetsAndActivityDataStore.data(accountId: accountID) ?? .empty
        let isStaking = walletToken.isStaking
        switch assetsAndActivityData.isTokenPinned(tokenId: walletToken.tokenId, isStaked: walletToken.isStaking) {
        case .pinned:
            secondaryItems.append(.action(
                ContextMenuAction(
                    title: lang("Unpin"),
                    icon: .system("pin.slash"),
                    accessibilityIdentifier: "token_menu_unpin",
                    handler: {
                        AssetsAndActivityDataStore.update(accountId: accountID, update: { settings in
                            settings.saveTokenPinning(tokenId: tokenId, isStaking: isStaking, isPinned: false)
                        })
                    }
                )
            ))
        case .notPinned:
            secondaryItems.append(.action(
                ContextMenuAction(
                    title: lang("Pin"),
                    icon: .system("pin"),
                    accessibilityIdentifier: "token_menu_pin",
                    handler: {
                        AssetsAndActivityDataStore.update(accountId: accountID, update: { settings in
                            settings.saveTokenPinning(tokenId: tokenId, isStaking: isStaking, isPinned: true)
                        })
                    }
                )
            ))
        }

        secondaryItems.append(.action(
            ContextMenuAction(
                title: lang("Manage Assets"),
                icon: .airBundle("MenuManageAssets26"),
                accessibilityIdentifier: "token_menu_manage_assets",
                handler: {
                    AppActions.showAssetsAndActivity()
                }
            )
        ))

        var items = primaryItems
        if !items.isEmpty, !secondaryItems.isEmpty {
            items.append(.separator)
        }
        items.append(contentsOf: secondaryItems)

        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: items),
            backdrop: .defaultBlurred(),
            style: walletTokenMenuStyle
        )
    }
}
