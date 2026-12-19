import Dependencies
import Perception
import WalletContext

@MainActor @Perceptible
public final class AccountBanners: Sendable {
    private let accountId: String
    private var homeSnapshot: [ApiPromotion] = []
    private var stakingSnapshot: [ApiPromotion] = []
    private var submittedStakingIds: Set<String> = []

    nonisolated init(accountId: String) {
        self.accountId = accountId
    }

    private var settings: AccountSettings {
        @Dependency(\.accountSettings) var accountSettings
        return accountSettings.for(accountId: accountId)
    }

    public var home: [ApiPromotion] {
        @Dependency(\.systemUpdateNotice) var systemUpdateNotice
        let dismissedHomeIds = settings.dismissedHomeBannerIds
        let visibleLinks = Set(staking.compactMap(\.linkedBannerId))
        let allLinks = Set(stakingSnapshot.compactMap(\.linkedBannerId))
        let promotions = homeSnapshot.filter {
            !dismissedHomeIds.contains($0.id) && (!allLinks.contains($0.id) || visibleLinks.contains($0.id))
                && isSupported($0)
        }
        if let notice = systemUpdateNotice.promotion {
            return [notice] + promotions
        }
        return promotions
    }

    private func isSupported(_ promotion: ApiPromotion) -> Bool {
        guard let button = promotion.infoBanner?.actionButton else { return false }
        guard button.isOfficeAction else { return !promotion.id.hasPrefix("office-") }
        guard !IS_GRAM_WALLET, promotion.kind == .infoBanner, promotion.id.hasPrefix("office-") else { return false }
        switch button.onClickAction {
        case .openAppStore:
            return button.url == nil && SystemUpdateNotice.Platform.current != .macos
        case .openMintCardModal:
            @Dependency(\.accountStore) var accountStore
            @Dependency(\.accountConfig) var accountConfig
            access(keyPath: \.home)
            let account = accountStore.get(accountId: accountId)
            let tiers = accountConfig.for(accountId: accountId).fundableCardsInfo.cards?.byType.values
            return button.url == nil && !ConfigStore.shared.shouldRestrictBuyNfts
                && account.supportsSend && account.getAddress(chain: .ton) != nil
                && tiers?.contains { $0.notMinted > 0 || $0.startsAt?.isEmpty == false } == true
        case .openInAppBrowser:
            return button.browserURL != nil
        default:
            return false
        }
    }

    func restrictionsChanged() {
        withMutation(keyPath: \.home) {}
    }

    public var staking: [ApiPromotion] {
        stakingSnapshot.filter { !submittedStakingIds.contains($0.id) }
    }

    func replace(home: [ApiPromotion], staking: [ApiPromotion]) {
        homeSnapshot = home
        stakingSnapshot = staking
        submittedStakingIds.formIntersection(staking.map(\.id))
    }

    public func dismissHome(id: String) {
        guard home.first?.id == id else { return }
        @Dependency(\.systemUpdateNotice) var systemUpdateNotice
        if systemUpdateNotice.promotion?.id == id {
            systemUpdateNotice.dismiss()
            return
        }
        settings.dismissHomeBanner(id: id)
    }

    public func didSubmitUnstake(id: String) {
        guard stakingSnapshot.contains(where: { $0.id == id }) else { return }
        submittedStakingIds.insert(id)
    }
}
