import Dependencies
import GRDB
import XCTest
import WalletContext
@testable import WalletCore
@testable import AirAsFramework

@MainActor
final class AppTabManagerTests: XCTestCase {
    private var previousConfig: ApiUpdate.UpdateConfig?
    private var previousTabIds: [AppTabId] = []
    private var defaultsName = ""
    private var defaults = UserDefaults.standard

    private var tabs: AppTabManager { AppTabManager.shared }

    override func invokeTest() {
        withDependencies {
            $0.context = .live
        } operation: {
            super.invokeTest()
        }
    }

    override func setUpWithError() throws {
        try super.setUpWithError()
        try MainActor.assumeIsolated {
            AddonLoader.installBundledAddons()
            let db = try DatabaseQueue()
            try makeMigrator().migrate(db)
            SettingsStore.liveValue.use(db: db)
            previousConfig = ConfigStore.shared.config
            // Futures and the add-ons' pages show only while the config enables them, so every page is in `orderedTabIds`
            let flags = ["isFuturesEnabled"] + ApiUpdate.UpdateConfig.addonFlagKeys.all
            ConfigStore.shared.config = try JSONDecoder().decode(
                ApiUpdate.UpdateConfig.self,
                from: JSONSerialization.data(withJSONObject: Dictionary(uniqueKeysWithValues: flags.map { ($0, true) }))
            )
            tabs.updateFuturesAvailability()
            tabs.updateAddonAvailability()
            previousTabIds = tabs.configuredTabIds
            tabs.resetToDefault()
            defaultsName = "AppTabManagerTests.\(UUID().uuidString)"
            defaults = try XCTUnwrap(UserDefaults(suiteName: defaultsName))
        }
    }

    override func tearDown() {
        MainActor.assumeIsolated {
            tabs.setTabIds(previousTabIds)
            ConfigStore.shared.config = previousConfig
            tabs.updateFuturesAvailability()
            tabs.updateAddonAvailability()
            if !defaultsName.isEmpty { defaults.removePersistentDomain(forName: defaultsName) }
            SettingsStore.liveValue.clean()
        }
        super.tearDown()
    }

    private var registeredDefaultIds: [AppTabId] {
        AppTabManager.defaultTabIds.filter(tabs.isRegistered)
    }

    /// Marks the migrations that came before the missing pages one as done, as on an install that ran them
    private func markEarlierMigrationsDone() {
        let addonKeys = AppTabAddons.hooks.all.map { "appTabOrder.\($0.id.rawValue)Added" }
        for key in ["appTabOrder.futuresAdded", "appTabOrder.newsAdded"] + addonKeys {
            defaults.set(true, forKey: key)
        }
    }

    func testSavingAnOrderKeepsTheStoredPlaceOfATabThisBuildLacks() {
        AppStorageHelper.appTabOrder = ["wallet", "market", "elsewhere", "futures", "settings"]
        tabs.setTabIds([.wallet, .futures, .market, .settings])
        XCTAssertEqual(AppStorageHelper.appTabOrder, ["wallet", "futures", "market", "elsewhere", "settings"])
    }

    func testAStoredOrderTakesInTheMissingPagesOnceBeforeTheSettings() {
        markEarlierMigrationsDone()
        AppStorageHelper.appTabOrder = ["wallet", "market", "settings"]

        tabs.applyStoredTabOrder(in: defaults)

        XCTAssertEqual(tabs.orderedTabIds, registeredDefaultIds)
        XCTAssertEqual(tabs.orderedTabIds.last, .settings)
        XCTAssertEqual(AppStorageHelper.appTabOrder, registeredDefaultIds.map(\.rawValue))
        XCTAssertTrue(defaults.bool(forKey: "appTabOrder.missingPagesShown"))

        // The user hides the pages again, and the next launch keeps them hidden
        tabs.setTabIds([.wallet, .market, .settings])
        tabs.applyStoredTabOrder(in: defaults)

        XCTAssertEqual(tabs.orderedTabIds, [.wallet, .market, .settings])
        XCTAssertEqual(AppStorageHelper.appTabOrder, ["wallet", "market", "settings"])
    }

    func testTheMissingPagesKeepTheStoredOrderOfTheOthers() {
        markEarlierMigrationsDone()
        AppStorageHelper.appTabOrder = ["explore", "wallet", "market", "settings"]

        tabs.applyStoredTabOrder(in: defaults)

        let added = registeredDefaultIds.filter { ![.explore, .wallet, .market, .settings].contains($0) }
        XCTAssertFalse(added.isEmpty)
        XCTAssertEqual(tabs.orderedTabIds, [.explore, .wallet, .market] + added + [.settings])
    }

    func testWithoutAStoredOrderTheMigrationOnlyMarksItselfDone() {
        AppStorageHelper.appTabOrder = []

        tabs.applyStoredTabOrder(in: defaults)

        XCTAssertEqual(tabs.orderedTabIds, registeredDefaultIds)
        XCTAssertEqual(AppStorageHelper.appTabOrder, [])
        XCTAssertTrue(defaults.bool(forKey: "appTabOrder.missingPagesShown"))
    }

    func testShownTabsKeepTheSettingsAtTheEnd() {
        let arrangeable = Set(registeredDefaultIds.filter { $0 != .settings })

        tabs.setShownTabs([.explore, .wallet, .market], among: arrangeable)

        XCTAssertEqual(tabs.orderedTabIds, [.explore, .wallet, .market, .settings])
        XCTAssertTrue(tabs.isCustomized)
    }

    func testShownTabsKeepTheSettingsBeforeTheTabItPreceded() {
        tabs.setTabIds([.wallet, .settings, .market, .explore])
        let arrangeable = Set(registeredDefaultIds.filter { $0 != .settings })

        tabs.setShownTabs([.market, .wallet], among: arrangeable)

        XCTAssertEqual(tabs.orderedTabIds, [.settings, .market, .wallet])
    }

    func testShowingTheSameTabsChangesNothing() {
        var changes = 0
        let observer = NSObject()
        tabs.addObserver(observer) { _ in changes += 1 }
        defer { tabs.removeObserver(observer) }
        let arrangeable = Set(registeredDefaultIds.filter { $0 != .settings })

        tabs.setShownTabs(registeredDefaultIds.filter { $0 != .settings }, among: arrangeable)

        XCTAssertEqual(changes, 0)
        XCTAssertFalse(tabs.isCustomized)
    }

    func testResettingTabsThatAreNotCustomizedChangesNothing() {
        var changes = 0
        let observer = NSObject()
        tabs.addObserver(observer) { _ in changes += 1 }
        defer { tabs.removeObserver(observer) }
        XCTAssertFalse(tabs.isCustomized)

        tabs.resetToDefault()
        XCTAssertEqual(changes, 0)

        tabs.reorderTabs([.market, .wallet])
        XCTAssertTrue(tabs.isCustomized)
        XCTAssertEqual(changes, 1)

        tabs.resetToDefault()
        XCTAssertFalse(tabs.isCustomized)
        XCTAssertEqual(changes, 2)
        XCTAssertEqual(tabs.orderedTabIds, registeredDefaultIds)
    }
}
