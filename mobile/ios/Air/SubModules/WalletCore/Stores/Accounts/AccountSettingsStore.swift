import Dependencies
import Foundation
import GRDB
import Perception
import UIKit
import WalletContext

private let log = Log("AccountSettings")

public actor AccountSettingsStore: WalletCoreData.EventsObserver {
    @MainActor private var byAccountId: MainActorByAccountIdStore<AccountSettings> = .init(initialValue: AccountSettings.init(accountId:))

    private var db: (any DatabaseWriter)?

    init() {
    }

    func use(db: any DatabaseWriter) async {
        self.db = db
        await loadFromDb()
        WalletCoreData.add(eventObserver: self)
    }

    @MainActor func clean() {
        byAccountId.removeAll()
    }

    @MainActor public func `for`(accountId: String) -> AccountSettings {
        byAccountId.for(accountId: accountId)
    }

    func persist(_ row: MAccountSettings) {
        guard let db else {
            assertionFailure("database not ready")
            return
        }

        do {
            try db.write { db in
                var row = row
                // An older settings write can arrive after a dismissal or a verified publication.
                let saved = try MAccountSettings.fetchOne(db, key: row.accountId)
                if let confirmed = saved?.reserveKeyRegistration, confirmed.txHash != nil,
                   confirmed.address == row.reserveKeyRegistration?.address {
                    row.reserveKeyRegistration = confirmed
                }
                let dismissedIds = Set(saved?.dismissedHomeBannerIds ?? []).union(row.dismissedHomeBannerIds ?? [])
                row.dismissedHomeBannerIds = dismissedIds.isEmpty ? nil : dismissedIds.sorted()
                if row.hasData {
                    try row.upsert(db)
                } else {
                    try MAccountSettings.deleteOne(db, key: row.accountId)
                }
            }
        } catch {
            log.error("persist failed accountId=\(row.accountId, .public) error=\(error, .public)")
        }
    }

    @MainActor public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .accountDeleted(let accountId):
            byAccountId.remove(accountId: accountId)
        case .accountsReset:
            byAccountId.removeAll()
        default:
            break
        }
    }

    private func loadFromDb() async {
        do {
            guard let db else {
                assertionFailure("database not ready")
                return
            }
            let rows = try await db.read { db in
                try MAccountSettings.fetchAll(db)
            }
            await MainActor.run {
                for row in rows {
                    `for`(accountId: row.accountId).replace(row: row)
                }
            }
        } catch {
            log.error("initial load failed: \(error, .public)")
        }
    }
}

extension AccountSettingsStore: DependencyKey {
    public static let liveValue: AccountSettingsStore = AccountSettingsStore()
}

extension DependencyValues {
    public var accountSettings: AccountSettingsStore {
        self[AccountSettingsStore.self]
    }
}

@MainActor
@Perceptible
public final class AccountSettings: Sendable {
    public let accountId: String
    public private(set) var backgroundNft: ApiNft?
    public private(set) var accentColorNft: ApiNft?
    public private(set) var accentColorIndex: Int?
    public private(set) var isAllowSuspiciousActions = false
    public private(set) var portfolioTimeRange: String?
    public private(set) var dismissedHomeBannerIds: Set<String> = []
    public private(set) var reserveKeyRegistration: ApiReserveKeyPublication?

    nonisolated init(accountId: String) {
        self.accountId = accountId
    }

    public func setBackgroundNft(_ nft: ApiNft?) {
        log.info("cardBackground.set accountId=\(accountId, .public) oldAddress=\(backgroundNft?.address as Any, .public) oldChain=\(backgroundNft?.chain.rawValue as Any, .public) oldMwId=\(backgroundNft?.metadata?.mtwCardId as Any, .public) newAddress=\(nft?.address as Any, .public) newChain=\(nft?.chain.rawValue as Any, .public) newMwId=\(nft?.metadata?.mtwCardId as Any, .public)")
        backgroundNft = nft
        persist()
        WalletCoreData.notify(event: .cardBackgroundChanged(accountId, nft))
    }

    public func setAccentColorNft(_ nft: ApiNft?) {
        log.info("accentColorNft.set accountId=\(accountId, .public) oldAddress=\(accentColorNft?.address as Any, .public) oldChain=\(accentColorNft?.chain.rawValue as Any, .public) oldMwId=\(accentColorNft?.metadata?.mtwCardId as Any, .public) newAddress=\(nft?.address as Any, .public) newChain=\(nft?.chain.rawValue as Any, .public) newMwId=\(nft?.metadata?.mtwCardId as Any, .public)")
        accentColorNft = nft
        persist()
        installAccentColorFromNft(accountId: accountId, nft: nft)
    }

    private func installAccentColorFromNft(accountId: String, nft: ApiNft?) {
        Task {
            let color: Int? = if let nft {
                await getAccentColorIndexFromNft(nft: nft)
            } else {
                nil
            }
            self.setAccentColorIndex(index: color, for: nft)
        }
    }

    public func setIsAllowSuspiciousActions(_ isEnabled: Bool) {
        isAllowSuspiciousActions = isEnabled
        persist()
    }

    public func setPortfolioTimeRange(_ range: String?) {
        portfolioTimeRange = range
        persist()
    }

    public func dismissHomeBanner(id: String) {
        guard dismissedHomeBannerIds.insert(id).inserted else { return }
        persist()
    }

    /// `walletAddress` is the account's current TON address; a record made for another address is dropped
    public func rememberReserveKeyPublication(
        _ publication: ApiReserveKeyPublication, walletAddress: String?, preparedBodyHash: String? = nil
    ) {
        guard walletAddress == publication.address else { return }
        let previous = reserveKeyRegistration
        let isSameWallet = previous?.address == publication.address
        let isSameDraft = isSameWallet && previous?.bodyHash == publication.bodyHash
        if isSameWallet, previous?.txHash != nil { return }
        if publication.txHash != nil {
            // Only the final check of this unsent draft can substitute a verified legacy record.
            guard isSameWallet, previous?.bodyHash == (preparedBodyHash ?? publication.bodyHash) else { return }
            if !isSameDraft, previous?.submittedAt != nil { return }
        } else if isSameDraft {
            return
        }
        var kept = publication
        // The chain answer carries no time, so the moment of sending stays as the date the record was added
        if kept.submittedAt == nil, isSameDraft { kept.submittedAt = previous?.submittedAt }
        reserveKeyRegistration = kept
        persist()
    }

    /// Returns once the mark is on disk, so a transfer sent right after it cannot outlive a mark kept only in memory
    public func markReserveKeySubmitted(bodyHash: String) async {
        guard var registration = reserveKeyRegistration, registration.bodyHash == bodyHash,
              registration.txHash == nil else { return }
        registration.submittedAt = Date().timeIntervalSince1970 * 1000
        reserveKeyRegistration = registration
        @Dependency(\.accountSettings) var accountSettingsStore
        await accountSettingsStore.persist(row)
    }

    /// A late answer of an earlier attempt must not clear another record stored under this account id
    public func clearReserveKeySubmission(bodyHash: String) {
        guard reserveKeyRegistration?.bodyHash == bodyHash, reserveKeyRegistration?.submittedAt != nil,
              reserveKeyRegistration?.txHash == nil else { return }
        reserveKeyRegistration?.submittedAt = nil
        persist()
    }

    func setAccentColorIndex(index newValue: Int?, for nft: ApiNft?) {
        guard accentColorNft?.id == nft?.id else { return }
        accentColorIndex = newValue
        @Dependency(\.accountStore) var accountStore
        if accountId == accountStore.currentAccountId {
            changeThemeColors(to: newValue)
            DispatchQueue.main.async {
                UIApplication.shared.sceneWindows.forEach { $0.updateTheme() }
            }
        }
        persist()
    }

    fileprivate func replace(row: MAccountSettings?) {
        backgroundNft = row?.cardBackgroundNft
        accentColorNft = row?.accentColorNft
        accentColorIndex = row?.accentColorIndex
        isAllowSuspiciousActions = row?.isAllowSuspiciousActions ?? false
        portfolioTimeRange = row?.portfolioTimeRange
        dismissedHomeBannerIds = Set(row?.dismissedHomeBannerIds ?? [])
        reserveKeyRegistration = row?.reserveKeyRegistration
    }

    private var row: MAccountSettings {
        MAccountSettings(
            accountId: accountId,
            cardBackgroundNft: backgroundNft,
            accentColorNft: accentColorNft,
            accentColorIndex: accentColorIndex,
            isAllowSuspiciousActions: isAllowSuspiciousActions ? true : nil,
            portfolioTimeRange: portfolioTimeRange,
            dismissedHomeBannerIds: dismissedHomeBannerIds.isEmpty ? nil : dismissedHomeBannerIds.sorted(),
            reserveKeyRegistration: reserveKeyRegistration
        )
    }

    private func persist() {
        @Dependency(\.accountSettings) var accountSettingsStore
        let row = self.row
        Task {
            await accountSettingsStore.persist(row)
        }
    }
}
