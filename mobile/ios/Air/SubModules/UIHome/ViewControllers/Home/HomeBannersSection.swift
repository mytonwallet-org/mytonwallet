import Perception
import SwiftUI
import UIActivityList
import UIComponents
import UISettings
import UIKit
import WalletContext
import WalletCore

@MainActor @Perceptible
public final class HomeBannersSection {
    public let id = "home-banners"
    // Snapshot builders must not subscribe unrelated section observers to banner visibility
    @PerceptionIgnored public private(set) var isVisible = false
    private var accountContext: AccountContext?
    private let topSpacing: CGFloat
    private let bottomSpacing: CGFloat

    @PerceptionIgnored private lazy var registration = UICollectionView.CellRegistration<UICollectionViewCell, ActivityListViewController.Row> { [weak self] cell, _, _ in
        guard let accountContext = self?.accountContext else { return }
        cell.contentConfiguration = UIHostingConfiguration {
            HomeAccountBannersView(accountContext: accountContext)
        }
        .background { Color.clear }
        .margins(.all, 0)
    }

    @PerceptionIgnored public lazy var descriptor = ActivityListViewController.CustomSectionDescriptor(id: id, usesInsetGroupedMargins: true, topSpacing: topSpacing, bottomSpacing: bottomSpacing) { [unowned self] collectionView, indexPath in
        collectionView.dequeueConfiguredReusableCell(using: registration, for: indexPath, item: .custom(id))
    }

    public init(topSpacing: CGFloat = 0, bottomSpacing: CGFloat = 8) {
        self.topSpacing = topSpacing
        self.bottomSpacing = bottomSpacing
        // UIKit requires registration before the diffable data source requests a cell.
        _ = registration
    }

    /// `canFloat` is whether this Home follows the current account, whose banners float above the toolbar instead
    /// while `HomePromotionPlacement.isOverlay` is set
    public func update(accountContext: AccountContext, canFloat: Bool) -> Bool {
        // Read before the short circuits so that a change of its inputs, such as the balance, starts its lookup
        let invites = accountContext.shouldInviteToQuantumProtection
        let isFloating = canFloat && HomePromotionPlacement.shared.isOverlay
        let hasRecovery = accountContext.account.type == .mnemonic
            && accountContext.account.getChainInfo(chain: .ton)?.mfaRecovery?.isRunning == true
        let isVisible = !isFloating && (hasRecovery
            || invites || !accountContext.config.banners.home.isEmpty)
        let changed = self.accountContext?.accountId != accountContext.accountId || self.isVisible != isVisible
        Task { await accountContext.settleQuantumProtection() }
        if self.accountContext?.accountId != accountContext.accountId { self.accountContext = accountContext }
        if self.isVisible != isVisible { self.isVisible = isVisible }
        return changed
    }
}

public struct HomeAccountBannersView: View {
    private let accountContext: AccountContext
    private let style: HomePromotionStackStyle

    public init(accountContext: AccountContext, style: HomePromotionStackStyle = .inline) {
        self.accountContext = accountContext
        self.style = style
    }

    public var body: some View {
        WithPerceptionTracking {
            let banners = accountContext.config.banners
            let invitation = accountContext.quantumProtectionInvitation
            // Only the top card is readable, so the warning about an outdated system keeps it
            let noticeCount = banners.home.first?.id == SYSTEM_UPDATE_NOTICE_ID ? 1 : 0
            let promotions = Array(banners.home.prefix(noticeCount)) + (invitation.map { [$0] } ?? [])
                + banners.home.dropFirst(noticeCount)
            VStack(spacing: 12) {
                MfaRecoveryWarning(accountContext: accountContext)
                HomePromotionStack(
                    promotions: promotions,
                    style: style,
                    transition: style == .overlay ? HomePromotionStack.overlayTransition : HomePromotionStack.defaultTransition,
                    onAction: { promotion in
                        guard promotions.first == promotion, let button = promotion.infoBanner?.actionButton else { return }
                        if button.isOfficeAction {
                            guard accountContext.isCurrent, accountContext.config.banners === banners,
                                  banners.home.first == promotion else { return }
                        }
                        switch button.onClickAction {
                        case .openAppStore:
                            if let url = URL(string: APP_STORE_URL) { UIApplication.shared.open(url) }
                        case .openMintCardModal:
                            AppActions.showMintCard(accountContext: accountContext)
                        case .openInAppBrowser:
                            if let url = button.browserURL { AppActions.openBannerInBrowser(url) }
                        case .openSystemUpdate:
                            AppActions.showSystemUpdate()
                        case .quantumProtection:
                            AppActions.showQuantumProtection(accountContext: accountContext)
                        case .openEarn, .unstakeForeign:
                            AppActions.showAddStake(accountContext: accountContext, tokenId: TONCOIN_TOKEN_ID)
                        }
                    },
                    onDismiss: { promotion in
                        // The invitation is built on the device, so the banners of the account config do not know its id
                        if promotion.id == invitation?.id {
                            accountContext.settings.dismissHomeBanner(id: promotion.id)
                        } else {
                            banners.dismissHome(id: promotion.id)
                        }
                    }
                )
                // Keep the same spacing to assets when the final backplate disappears.
                .padding(.bottom, style == .inline && promotions.count == 1 ? 8 : 0)
            }
        }
    }
}
