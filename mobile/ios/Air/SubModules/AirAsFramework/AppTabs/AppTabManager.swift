import UIKit
import UIAgent
import UIHome
import UIAssets
import UIBrowser
import UIPortfolio
import UISettings
import UIComponents
import WalletCore
import WalletContext

@MainActor
struct AppTabRegistration {
    let id: AppTabId
    let titleProvider: () -> String
    let compactIcon: UIImage
    let sidebarIcon: UIImage
    let makeNavigationController: (RootContainerLayout) -> WNavigationController
    let sidebarEdgeCoverColor: UIColor?
}

/// A tab an add-on adds, which shows while the add-on is on
struct AppTabAddon: Sendable {
    let id: AppTabId
    let makeRegistration: @MainActor @Sendable () -> AppTabRegistration
    let menuDescription: @MainActor @Sendable () -> String
    let menuIcon: @MainActor @Sendable () -> UIImage
    /// The tab takes its default place after the first of these the order has
    let placedAfter: [AppTabId]
    let isEnabled: @MainActor @Sendable () -> Bool
    let availabilityDidChange: Notification.Name
    let makePage: @MainActor @Sendable () -> UIViewController
    /// The search the toolbar's field opens on this tab, in place of the universal one
    let search: TabSearchAddon?
}

enum AppTabAddons {
    static let hooks = AddonHooks<AppTabAddon>()

    static func addon(for id: AppTabId) -> AppTabAddon? {
        hooks.all.first { $0.id == id }
    }
}

@MainActor
final class AppTabManager {
    static let shared = AppTabManager()
    private static let builtInTabIds: [AppTabId] = [.wallet, .market, .news, .futures, .agent, .explore, .settings]
    static var defaultTabIds: [AppTabId] {
        var ids = builtInTabIds
        for addon in AppTabAddons.hooks.all where !ids.contains(addon.id) {
            ids.insert(addon.id, at: (addon.placedAfter.lazy.compactMap { ids.firstIndex(of: $0) }.first ?? 0) + 1)
        }
        return ids
    }

    private var registrations: [AppTabId: AppTabRegistration] = [:]
    private var registrationOrder: [AppTabId] = []
    /// The saved order, which keeps the places of the tabs hidden now
    private(set) var configuredTabIds: [AppTabId] = [] {
        didSet { updateOrderedTabIds() }
    }
    private(set) var isFuturesEnabled = ConfigStore.shared.config?.isFuturesEnabled == true
    private(set) var enabledAddonTabIds: Set<AppTabId> = []
    private(set) var orderedTabIds: [AppTabId] = []
    var toolbarTabIds: [AppTabId] { orderedTabIds.filter { $0 != .settings } }
    private var observers: [ObjectIdentifier: ([AppTabId]) -> Void] = [:]

    private init() {
        AddonLoader.installBundledAddons()
        registerDefaults()
        configuredTabIds = Self.defaultTabIds
        enabledAddonTabIds = Self.makeEnabledAddonTabIds()
        applyStoredTabOrder()
        updateOrderedTabIds()
        NotificationCenter.default.addObserver(self, selector: #selector(updateFuturesAvailability),
                                               name: ConfigStore.futuresAvailabilityDidChange, object: nil)
        for name in Set(AppTabAddons.hooks.all.map(\.availabilityDidChange)) {
            NotificationCenter.default.addObserver(self, selector: #selector(updateAddonAvailability), name: name, object: nil)
        }
    }

    @objc func updateFuturesAvailability() {
        let enabled = ConfigStore.shared.config?.isFuturesEnabled == true
        guard enabled != isFuturesEnabled else { return }
        isFuturesEnabled = enabled
        updateOrderedTabIds()
        notifyObservers()
    }

    @objc func updateAddonAvailability() {
        let enabled = Self.makeEnabledAddonTabIds()
        guard enabled != enabledAddonTabIds else { return }
        enabledAddonTabIds = enabled
        updateOrderedTabIds()
        notifyObservers()
    }

    func isAddonTabEnabled(_ id: AppTabId) -> Bool {
        enabledAddonTabIds.contains(id)
    }

    /// Hidden while the config leaves out its feature
    func isAvailable(_ id: AppTabId) -> Bool {
        if id == .futures { return isFuturesEnabled }
        return AppTabAddons.addon(for: id) == nil || isAddonTabEnabled(id)
    }

    private static func makeEnabledAddonTabIds() -> Set<AppTabId> {
        Set(AppTabAddons.hooks.all.filter { $0.isEnabled() }.map(\.id))
    }

    func registration(for id: AppTabId) -> AppTabRegistration? {
        registrations[id]
    }

    func isRegistered(_ id: AppTabId) -> Bool {
        registrations[id] != nil
    }

    func makeNavigationController(for id: AppTabId, layout: RootContainerLayout) -> WNavigationController? {
        guard let reg = registrations[id] else { return nil }
        let nc = reg.makeNavigationController(layout)
        nc.tabBarItem.image = reg.compactIcon
        nc.tabBarItem.title = reg.titleProvider()
        return nc
    }

    func title(for id: AppTabId) -> String? {
        registrations[id]?.titleProvider()
    }

    func contains(_ id: AppTabId) -> Bool {
        orderedTabIds.contains(id)
    }

    func setTabIds(_ ids: [AppTabId]) {
        let requiredIds = registeredTabIds.filter(\.isRequired)
        let missingRequired = requiredIds.filter { !ids.contains($0) }
        guard missingRequired.isEmpty else {
            assertionFailure("Missing required tabs: \(missingRequired)")
            return
        }
        guard Set(ids).count == ids.count else {
            assertionFailure("Tab list contains duplicate identifiers")
            return
        }
        for id in ids where !isRegistered(id) {
            assertionFailure("Tab '\(id)' is not registered")
            return
        }
        configuredTabIds = ids
        AppStorageHelper.appTabOrder = storedTabOrder(ids)
        notifyObservers()
    }

    /// Puts `ids` in their new order on the places they take, keeping every other tab where it is,
    /// so a list that shows only some of the tabs can reorder them
    func reorderTabs(_ ids: [AppTabId]) {
        let movedIds = Set(ids)
        guard movedIds.count == ids.count, movedIds.isSubset(of: orderedTabIds) else { return }
        var remainingIds = ids[...]
        let newOrder = configuredTabIds.map { id in
            movedIds.contains(id) ? remainingIds.removeFirst() : id
        }
        guard newOrder != configuredTabIds else { return }
        setTabIds(newOrder)
    }

    /// Shows `ids`, in that order, out of the tabs in `arrangeableIds`, and hides the rest of those. The other tabs,
    /// such as the settings, keep their places before the tabs they preceded, or at the end.
    func setShownTabs(_ ids: [AppTabId], among arrangeableIds: Set<AppTabId>) {
        var newIds = ids
        for (index, id) in configuredTabIds.enumerated().reversed() where !arrangeableIds.contains(id) {
            let next = configuredTabIds[(index + 1)...].first { newIds.contains($0) }
            newIds.insert(id, at: next.flatMap { newIds.firstIndex(of: $0) } ?? newIds.count)
        }
        guard newIds != configuredTabIds else { return }
        setTabIds(newIds)
    }

    var isCustomized: Bool {
        configuredTabIds != Self.defaultTabIds
    }

    func resetToDefault() {
        guard isCustomized else { return }
        setTabIds(Self.defaultTabIds)
    }

    func addObserver(_ observer: AnyObject, handler: @escaping ([AppTabId]) -> Void) {
        observers[ObjectIdentifier(observer)] = handler
    }

    func removeObserver(_ observer: AnyObject) {
        observers.removeValue(forKey: ObjectIdentifier(observer))
    }

    private func updateOrderedTabIds() {
        orderedTabIds = configuredTabIds.filter(isAvailable)
    }

    private func notifyObservers() {
        let ids = orderedTabIds
        for handler in observers.values {
            handler(ids)
        }
        NotificationCenter.default.post(name: AppTabsArrangement.didChangeNotification, object: nil)
    }

    /// Set once a stored order has taken in the pages it left out
    private static let missingPagesShownKey = "appTabOrder.missingPagesShown"

    /// `defaults` holds the one-time migration flags
    func applyStoredTabOrder(in defaults: UserDefaults = .standard) {
        let migrationKey = "appTabOrder.futuresAdded"
        let addsFutures = !defaults.bool(forKey: migrationKey)
        let addonKeys = AppTabAddons.hooks.all.map { (id: $0.id, key: "appTabOrder.\($0.id.rawValue)Added") }
        let addsAddonTabs = Set(addonKeys.filter { !defaults.bool(forKey: $0.key) }.map(\.id))
        let newsKey = "appTabOrder.newsAdded"
        let addsNews = !defaults.bool(forKey: newsKey)
        let shouldAddMissingPages = !defaults.bool(forKey: Self.missingPagesShownKey)
        defer {
            defaults.set(true, forKey: migrationKey)
            addonKeys.forEach { defaults.set(true, forKey: $0.key) }
            defaults.set(true, forKey: newsKey)
            defaults.set(true, forKey: Self.missingPagesShownKey)
        }
        let saved = AppStorageHelper.appTabOrder
        guard !saved.isEmpty else { return }
        var validated = validatedTabOrder(
            from: saved, addsFutures: addsFutures, addsAddonTabs: addsAddonTabs, addsNews: addsNews
        )
        if shouldAddMissingPages {
            // A stored order can leave out pages registered after it was stored: they go before Settings
            for id in Self.defaultTabIds where id != .settings && isRegistered(id) && !validated.contains(id) {
                validated.insert(id, at: validated.firstIndex(of: .settings) ?? validated.count)
            }
        }
        configuredTabIds = validated
        if addsFutures || !addsAddonTabs.isEmpty || addsNews || shouldAddMissingPages {
            AppStorageHelper.appTabOrder = storedTabOrder(validated)
        }
    }

    /// `ids` with the stored tabs this build doesn't register, each after the tab it followed, so a build without an
    /// add-on keeps the add-on's place for a build that has it
    private func storedTabOrder(_ ids: [AppTabId]) -> [String] {
        var result = ids.map(\.rawValue)
        let saved = AppStorageHelper.appTabOrder
        for (index, rawValue) in saved.enumerated() where !isRegistered(AppTabId(rawValue)) && !result.contains(rawValue) {
            let previous = saved[..<index].last(where: result.contains)
            result.insert(rawValue, at: previous.flatMap { result.firstIndex(of: $0) }.map { $0 + 1 } ?? 0)
        }
        return result
    }

    /// The stored order's registered tabs, each once. A tab that cannot be hidden comes back if the order leaves it out:
    /// the wallet and the settings at the end, the market after the tab it follows in the default order. A tab that came
    /// out after the order was saved takes its default place once: Futures and News after the Market, an add-on's tab
    /// where it asks.
    func validatedTabOrder(
        from rawValues: [String],
        addsFutures: Bool = false,
        addsAddonTabs: Set<AppTabId> = [],
        addsNews: Bool = false
    ) -> [AppTabId] {
        var seen = Set<AppTabId>()
        var result = rawValues
            .map(AppTabId.init(_:))
            .filter { isRegistered($0) && seen.insert($0).inserted }
        for req in Self.defaultTabIds where req.isRequired && !result.contains(req) {
            result.append(req)
        }
        for (index, id) in Self.defaultTabIds.enumerated() where !id.isHideable && isRegistered(id) {
            guard !result.contains(id) else { continue }
            let previous = Self.defaultTabIds[..<index].last(where: result.contains)
            result.insert(id, at: previous.flatMap { result.firstIndex(of: $0) }.map { $0 + 1 } ?? 0)
        }
        if addsFutures && !result.contains(.futures) {
            let precedingIndex = result.firstIndex(of: .market) ?? result.firstIndex(of: .wallet)!
            result.insert(.futures, at: precedingIndex + 1)
        }
        for addon in AppTabAddons.hooks.all where addsAddonTabs.contains(addon.id) && !result.contains(addon.id) {
            let precedingIndex = addon.placedAfter.lazy.compactMap { result.firstIndex(of: $0) }.first ?? result.firstIndex(of: .wallet)!
            result.insert(addon.id, at: precedingIndex + 1)
        }
        if addsNews && !result.contains(.news) {
            let precedingIndex = result.firstIndex(of: .market) ?? result.firstIndex(of: .wallet)!
            result.insert(.news, at: precedingIndex + 1)
        }
        return result
    }

    var registeredTabIds: [AppTabId] { registrationOrder }

    private func register(_ registration: AppTabRegistration) {
        if registrations[registration.id] == nil {
            registrationOrder.append(registration.id)
        }
        registrations[registration.id] = registration
    }

    private func registerDefaults() {
        register(AppTabRegistration(
            id: .wallet,
            titleProvider: { lang("Wallet") },
            compactIcon: UIImage(named: "tab_home", in: AirBundle, compatibleWith: nil) ?? UIImage(),
            sidebarIcon: UIImage.airBundle("SidebarWallet"),
            makeNavigationController: { layout in
                switch layout {
                case .tab:   WNavigationController(rootViewController: HomeVC())
                case .split: WNavigationController(rootViewController: SplitHomeVC())
                }
            },
            sidebarEdgeCoverColor: .air.groupedBackground
        ))
        let marketIcon = UIImage.airBundle("MarketTabIcon")
        register(AppTabRegistration(
            id: .market,
            titleProvider: { lang("Market") },
            compactIcon: marketIcon,
            sidebarIcon: marketIcon,
            makeNavigationController: { layout in
                AppTabLazyNavigationController { MarketVC(usesTopTabsChrome: layout == .split) }
            },
            sidebarEdgeCoverColor: .air.background
        ))
        let newsIcon = UIImage.airBundle("TabMenuNews").withRenderingMode(.alwaysTemplate)
        register(AppTabRegistration(
            id: .news,
            titleProvider: { lang("News") },
            compactIcon: newsIcon,
            sidebarIcon: newsIcon,
            makeNavigationController: { _ in
                AppTabLazyNavigationController { AgentNewsTabVC(userDefaults: .standard) }
            },
            sidebarEdgeCoverColor: .air.background
        ))
        let futuresIcon = UIImage.airBundle("ExploreFutures").withRenderingMode(.alwaysTemplate)
        register(AppTabRegistration(
            id: .futures,
            titleProvider: { lang("Futures") },
            compactIcon: futuresIcon,
            sidebarIcon: futuresIcon,
            makeNavigationController: { _ in
                AppTabLazyNavigationController { PerpsTabVC() }
            },
            sidebarEdgeCoverColor: .air.groupedBackground
        ))
        for addon in AppTabAddons.hooks.all {
            register(addon.makeRegistration())
        }
        register(AppTabRegistration(
            id: .agent,
            titleProvider: { lang("Agent") },
            // The Agent's mark, 90% as tall as the other tabs' glyphs on their canvases
            compactIcon: AgentSpinningTopIcon.makeTemplateImage(canvas: CGSize(width: 40, height: 32), markHeight: 24 * 0.9),
            sidebarIcon: AgentSpinningTopIcon.makeTemplateImage(canvas: CGSize(width: 34, height: 34), markHeight: 22 * 0.9),
            makeNavigationController: { _ in
                AppTabLazyNavigationController { AgentThreadListVC(userDefaults: .standard) }
            },
            sidebarEdgeCoverColor: .air.background
        ))
        register(AppTabRegistration(
            id: .explore,
            titleProvider: { lang("Explore") },
            compactIcon: UIImage(named: "tab_explore", in: AirBundle, compatibleWith: nil) ?? UIImage(),
            sidebarIcon: UIImage.airBundle("SidebarExplore"),
            makeNavigationController: { layout in
                AppTabLazyNavigationController { ExploreTabVC(showsSearchBar: layout != .split, usesTopTabsChrome: layout == .split) }
            },
            sidebarEdgeCoverColor: .air.background
        ))
        register(AppTabRegistration(
            id: .settings,
            titleProvider: { lang("Settings") },
            compactIcon: UIImage(named: "tab_settings", in: AirBundle, compatibleWith: nil) ?? UIImage(),
            sidebarIcon: UIImage.airBundle("SidebarSettings"),
            makeNavigationController: { _ in
                AppTabLazyNavigationController { SettingsVC() }
            },
            sidebarEdgeCoverColor: nil
        ))
        register(AppTabRegistration(
            id: .portfolio,
            titleProvider: { lang("Portfolio") },
            compactIcon: UIImage(systemName: "chart.line.uptrend.xyaxis") ?? UIImage(),
            sidebarIcon: UIImage(systemName: "chart.line.uptrend.xyaxis") ?? UIImage(),
            makeNavigationController: { _ in
                AppTabLazyNavigationController {
                    PortfolioVC(accountContext: AccountContext(source: .current))
                }
            },
            sidebarEdgeCoverColor: nil
        ))
    }
}
