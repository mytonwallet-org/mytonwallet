import Dependencies
import Foundation
import GRDB
import Testing
@testable import WalletCore

@MainActor
struct AccountBannersTests {
    @Test func staleMintOfferCannotHideTheNextBannerWhenTheLastTierSellsOut() {
        let account = MAccount(id: "0-mainnet", title: "Wallet", type: .mnemonic, byChain: ["ton": AccountChain(address: "test-address")])
        let config = AccountConfigStore()
        let mint = ApiPromotion(id: "office-card", infoBanner: .init(
            title: "Cards", description: "New wave", actionButton: .init(title: "Mint", onClickAction: .openMintCardModal)
        ))
        let next = banner("next")
        withDependencies {
            $0[AccountSettingsStore.self] = AccountSettingsStore()
            $0[AccountConfigStore.self] = config
            $0.accountStore = .makePreview(accounts: [account], selectedAccountId: account.id)
            $0.systemUpdateNotice = .testValue
        } operation: {
            let banners = config.for(accountId: account.id).banners
            banners.replace(home: [mint, next], staking: [])
            #expect(banners.home == [next])
            let cards = ApiCardsInfo(byType: [.standard: ApiCardInfo(all: 10, notMinted: 1, price: 10)])
            config.walletCore(event: .updateAccountConfig(.init(accountId: account.id, accountConfig: .init(cardsInfo: cards))))
            #expect(banners.home == [mint, next])
            let soldOut = ApiCardsInfo(byType: [.standard: ApiCardInfo(all: 10, notMinted: 0, price: 10)])
            config.walletCore(event: .updateAccountConfig(.init(accountId: account.id, accountConfig: .init(cardsInfo: soldOut))))
            #expect(banners.home == [next])
        }
    }

    @Test func dismissSystemUpdateAcrossAllWalletsAndReloads() throws {
        let suiteName = "SystemUpdateTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let version = OperatingSystemVersion(majorVersion: 18, minorVersion: 7, patchVersion: 6)
        let offer = banner("offer")
        try withDependencies {
            $0[AccountSettingsStore.self] = AccountSettingsStore()
            $0.systemUpdateNotice = SystemUpdateNotice(version: version, platform: .ios, defaults: defaults)
        } operation: {
            let first = AccountConfig(accountId: "first").banners
            let second = AccountConfig(accountId: "second").banners
            let notice = try #require(first.home.first)
            #expect(notice.infoBanner?.actionButton.onClickAction == .openSystemUpdate)
            first.replace(home: [offer], staking: [])
            second.replace(home: [offer], staking: [])
            #expect(first.home == [notice, offer])
            #expect(second.home == [notice, offer])

            first.dismissHome(id: offer.id)
            #expect(first.home == [notice, offer])
            first.dismissHome(id: notice.id)
            #expect(first.home == [offer])
            #expect(second.home == [offer])

            first.replace(home: [], staking: [])
            first.replace(home: [offer], staking: [])
            #expect(first.home == [offer])
        }

        let reloadedDefaults = try #require(UserDefaults(suiteName: suiteName))
        withDependencies {
            $0[AccountSettingsStore.self] = AccountSettingsStore()
            $0.systemUpdateNotice = SystemUpdateNotice(version: version, platform: .ios, defaults: reloadedDefaults)
        } operation: {
            for accountId in ["first", "second", "new-wallet"] {
                let banners = AccountConfig(accountId: accountId).banners
                banners.replace(home: [offer], staking: [])
                #expect(banners.home == [offer])
            }
        }
    }

    @Test func showSystemUpdateOnlyBelowPlatformSecurityBaselines() throws {
        let suiteName = "SystemUpdateTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }
        let cases: [(SystemUpdateNotice.Platform, Int, Int, Int, Bool)] = [
            (.ios, 16, 7, 14, true),
            (.ios, 16, 7, 15, false),
            (.ios, 16, 7, 16, false),
            (.ios, 17, 7, 2, true),
            (.ipados, 16, 7, 15, false),
            (.ipados, 17, 7, 9, true),
            (.ipados, 17, 7, 10, false),
            (.ipados, 17, 7, 11, false),
            (.ios, 18, 6, 2, true),
            (.ios, 18, 7, 6, true),
            (.ios, 18, 7, 7, false),
            (.ios, 18, 7, 12, false),
            (.ipados, 18, 7, 6, true),
            (.ipados, 18, 7, 7, false),
            (.macos, 13, 7, 7, true),
            (.macos, 13, 7, 8, false),
            (.macos, 14, 7, 7, true),
            (.macos, 14, 7, 8, false),
            (.macos, 15, 6, 0, true),
            (.macos, 15, 6, 1, false),
            (.ios, 26, 0, 0, false),
            (.ipados, 26, 0, 0, false),
            (.macos, 26, 0, 0, false),
            (.ios, 27, 0, 0, false),
            (.macos, 27, 0, 0, false),
        ]
        for (platform, major, minor, patch, shouldShow) in cases {
            withDependencies {
                $0[AccountSettingsStore.self] = AccountSettingsStore()
                $0.systemUpdateNotice = SystemUpdateNotice(
                    version: .init(majorVersion: major, minorVersion: minor, patchVersion: patch),
                    platform: platform, defaults: defaults
                )
            } operation: {
                let banners = AccountConfig(accountId: "first").banners.home
                #expect(!banners.isEmpty == shouldShow, "\(platform.rawValue) \(major).\(minor).\(patch)")
            }
        }
    }

    @Test func hideSystemUpdateOnPatchedIos16() throws {
        let suiteName = "SystemUpdateTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }
        withDependencies {
            $0[AccountSettingsStore.self] = AccountSettingsStore()
            $0.systemUpdateNotice = SystemUpdateNotice(version: .init(majorVersion: 16, minorVersion: 7, patchVersion: 15), defaults: defaults)
        } operation: {
            #expect(AccountConfig(accountId: "first").banners.home.isEmpty)
        }
    }

    @Test func submittedProvidersHideOnlyTheirLinkedHomeOfferUntilTheyDisappear() {
        withDependencies {
            $0[AccountSettingsStore.self] = AccountSettingsStore()
            $0.systemUpdateNotice = .testValue
        } operation: {
            let state = AccountConfig(accountId: "first").banners
            let first = banner("first", link: "home")
            let second = banner("second", link: "home")
            let home = [banner("home"), banner("unrelated")]
            state.replace(home: home, staking: [first, second])
            state.didSubmitUnstake(id: first.id)
            #expect(state.staking.map(\.id) == [second.id])
            #expect(state.home.map(\.id) == ["home", "unrelated"])
            state.didSubmitUnstake(id: second.id)
            state.replace(home: home, staking: [first, second])
            #expect(state.staking.isEmpty)
            #expect(state.home.map(\.id) == ["unrelated"])
            state.replace(home: [banner("unrelated")], staking: [])
            state.didSubmitUnstake(id: first.id)
            state.replace(home: home, staking: [first])
            #expect(state.staking == [first])
            #expect(state.home == home)
        }
    }

    @Test(.timeLimit(.minutes(1)))
    func closingHomeSurvivesReloadWithoutAffectingOtherAccountsOrStaking() async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        try await db.write { db in
            for accountId in ["first", "second"] {
                try MAccount(id: accountId, title: accountId, type: .mnemonic, byChain: ["ton": AccountChain(address: "test-address")]).insert(db)
            }
        }
        let store = AccountSettingsStore()
        await store.use(db: db)
        let home = [banner("home"), banner("next")]
        let staking = [banner("provider", link: "home")]
        withDependencies {
            $0[AccountSettingsStore.self] = store
            $0.systemUpdateNotice = .testValue
        } operation: {
            let firstAccount = AccountConfig(accountId: "first").banners
            let secondAccount = AccountConfig(accountId: "second").banners
            firstAccount.replace(home: home, staking: staking)
            secondAccount.replace(home: home, staking: staking)
            firstAccount.dismissHome(id: "next")
            #expect(firstAccount.home == home)
            firstAccount.dismissHome(id: "home")
            firstAccount.replace(home: [], staking: [])
            firstAccount.replace(home: home, staking: staking)
            #expect(firstAccount.home.map(\.id) == ["next"])
            #expect(firstAccount.staking == staking)
            #expect(secondAccount.home == home)
        }

        // Wait for the real asynchronous settings write before recreating the stores.
        let saved = try await ValueObservation.tracking {
            try MAccountSettings.fetchOne($0, key: "first")
        }.values(in: db).first { $0?.dismissedHomeBannerIds == ["home"] }
        #expect(saved != nil)

        let reloaded = AccountSettingsStore()
        await reloaded.use(db: db)
        withDependencies {
            $0[AccountSettingsStore.self] = reloaded
            $0.systemUpdateNotice = .testValue
        } operation: {
            let firstAccount = AccountConfig(accountId: "first").banners
            let secondAccount = AccountConfig(accountId: "second").banners
            firstAccount.replace(home: home, staking: staking)
            secondAccount.replace(home: home, staking: staking)
            #expect(firstAccount.home.map(\.id) == ["next"])
            #expect(firstAccount.staking == staking)
            #expect(secondAccount.home == home)
        }
    }

    @Test func olderSettingsWritesCannotRestoreDismissedHomeBanners() async throws {
        let db = try DatabaseQueue()
        try makeMigrator().migrate(db)
        try await db.write { db in
            try MAccount(id: "first", title: "First", type: .mnemonic, byChain: ["ton": AccountChain(address: "test-address")]).insert(db)
        }
        let store = AccountSettingsStore()
        await store.use(db: db)
        for ids in [["home", "next"], ["home"], []] {
            await store.persist(MAccountSettings(accountId: "first", settingsDict: ["dismissedHomeBannerIds": ids]))
        }

        let reloaded = AccountSettingsStore()
        await reloaded.use(db: db)
        #expect(reloaded.for(accountId: "first").dismissedHomeBannerIds == ["home", "next"])
    }

    @Test func migrationPreservesExistingSettingsAndImportsClassicDismissals() throws {
        let db = try DatabaseQueue()
        let migrator = makeMigrator()
        try migrator.migrate(db, upTo: "v28")
        try db.write { db in
            try MAccount(id: "first", title: "First", type: .mnemonic, byChain: ["ton": AccountChain(address: "test-address")]).insert(db)
            try db.execute(sql: "INSERT INTO account_settings (accountId, portfolioTimeRange) VALUES ('first', '1M')")
        }
        try migrator.migrate(db)
        let existing = try #require(db.read { try MAccountSettings.fetchOne($0, key: "first") })
        #expect(existing.portfolioTimeRange == "1M")
        #expect(existing.dismissedHomeBannerIds == nil)

        let imported = MAccountSettings(accountId: "first", settingsDict: ["dismissedHomeBannerIds": ["home"]])
        #expect(imported.hasData)
        try db.write { try imported.upsert($0) }
        #expect(try db.read { try MAccountSettings.fetchOne($0, key: "first")?.dismissedHomeBannerIds } == ["home"])
    }

    private func banner(_ id: String, link: String? = nil) -> ApiPromotion {
        ApiPromotion(id: id, infoBanner: .init(title: "Title", description: "Body", actionButton: .init(title: "Earn", onClickAction: .openEarn)), linkedBannerId: link)
    }
}
