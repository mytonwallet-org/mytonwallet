import Dependencies
import Foundation
import GRDB
import NativeEnclave
import WalletContext
import WalletCoreTypes

/// Provider documents the user accepts once for all wallets on this install, each kind on its own
public struct ProviderTerms: Hashable, Sendable {
    public let rawValue: String
    /// Increasing it asks every user to accept the documents again
    public let version: Int

    public init(rawValue: String, version: Int) {
        self.rawValue = rawValue
        self.version = version
    }

    /// The documents of the swap, buy and sell providers, listed on the third-party provider page
    public static let thirdPartyProviders = Self(rawValue: "thirdPartyProviders", version: THIRD_PARTY_PROVIDERS_TERMS_VERSION)
    /// The risks of futures and the statement of not being a U.S. person, under the key Android keeps them
    public static let futures = Self(rawValue: "futures", version: FUTURES_RISK_DISCLOSURE_VERSION)
}

private let log = Log("SettingsStore")

private func makeAuthConfigJson(kind: String) -> String? {
    let value = AnyCodable.dictionary([
        "kind": .string(kind),
    ])
    guard let data = try? JSONEncoder().encode(value) else {
        return nil
    }
    return String(data: data, encoding: .utf8)
}

public final class SettingsStore: Sendable {
    private let _row: UnfairLock<MSettings> = .init(initialState: .init())
    private let _db: UnfairLock<(any DatabaseWriter)?> = .init(initialState: nil)

    private let initialSettingsLoaded = UnfairLock(initialState: false)

    var hasLoadedSettings: Bool { initialSettingsLoaded.withLock { $0 } }

    init() {}

    func use(db: any DatabaseWriter) {
        _db.withLock { $0 = db }
        initialSettingsLoaded.withLock { $0 = false }
        loadFromDb()
    }

    func clean() {
        initialSettingsLoaded.withLock { $0 = false }
        _db.withLock { $0 = nil }
        _row.withLock { $0 = .init() }
    }

    public var theme: NightMode {
        NightMode(rawValue: _row.withLock { $0.theme }) ?? .system
    }

    public func setTheme(_ theme: NightMode) {
        update {
            $0.theme = theme.rawValue
        }
    }

    public var areAnimationsDisabled: Bool {
        _row.withLock { $0.areAnimationsDisabled }
    }

    public func setAreAnimationsDisabled(_ areAnimationsDisabled: Bool) {
        update {
            $0.areAnimationsDisabled = areAnimationsDisabled
        }
    }

    public var is3dCardDisabled: Bool {
        _row.withLock { $0.is3dCardDisabled }
    }

    public func areProviderTermsAccepted(_ terms: ProviderTerms) -> Bool {
        _row.withLock {
            ($0.acceptedTermsVersions[terms.rawValue] ?? 0) >= terms.version
        }
    }

    public func acceptProviderTerms(_ terms: ProviderTerms) {
        update {
            $0.acceptedTermsVersions[terms.rawValue] = terms.version
        }
    }

    #if DEBUG
    public func resetProviderTerms() {
        update {
            $0.acceptedTermsVersions = [:]
        }
    }
    #endif

    public func setIs3dCardDisabled(_ isDisabled: Bool) {
        update {
            $0.is3dCardDisabled = isDisabled
        }
    }

    public var isSeasonalThemingDisabled: Bool {
        _row.withLock { $0.isSeasonalThemingDisabled }
    }

    public func setIsSeasonalThemingDisabled(_ isDisabled: Bool) {
        update {
            $0.isSeasonalThemingDisabled = isDisabled
        }
    }

    public var canPlaySounds: Bool {
        _row.withLock { $0.canPlaySounds }
    }

    public func setCanPlaySounds(_ canPlaySounds: Bool) {
        update {
            $0.canPlaySounds = canPlaySounds
        }
    }

    public var areTinyTransfersHidden: Bool {
        _row.withLock { $0.areTinyTransfersHidden }
    }

    public func setAreTinyTransfersHidden(_ areTinyTransfersHidden: Bool) {
        update {
            $0.areTinyTransfersHidden = areTinyTransfersHidden
        }
    }

    public var areUnverifiedNftsHidden: Bool {
        _row.withLock { $0.areUnverifiedNftsHidden }
    }

    public func setAreUnverifiedNftsHidden(_ areUnverifiedNftsHidden: Bool) {
        update {
            $0.areUnverifiedNftsHidden = areUnverifiedNftsHidden
        }
    }

    public var areTokensWithNoCostHidden: Bool {
        _row.withLock { $0.areTokensWithNoCostHidden }
    }

    public func setAreTokensWithNoCostHidden(_ areTokensWithNoCostHidden: Bool) {
        update {
            $0.areTokensWithNoCostHidden = areTokensWithNoCostHidden
        }
    }

    public var useLocalizedTokenNames: Bool {
        _row.withLock { $0.useLocalizedTokenNames }
    }

    public func setUseLocalizedTokenNames(_ useLocalizedTokenNames: Bool) {
        update {
            $0.useLocalizedTokenNames = useLocalizedTokenNames
        }
    }

    public var authConfigJson: String? {
        _row.withLock { $0.authConfig }
    }

    public var isBiometricActivated: Bool {
        _row.withLock { $0.authConfigKind == "native-biometrics" }
    }

    public func setIsBiometricActivated(_ isBiometricActivated: Bool) {
        update {
            $0.authConfig = makeAuthConfigJson(kind: isBiometricActivated ? "native-biometrics" : "password")
        }
    }

    public var autolockOption: MAutolockOption {
        guard
            let option = MAutolockOption(rawValue: _row.withLock({ $0.autolockValue }))
        else {
            return DEFAULT_AUTOLOCK_OPTION
        }
        return option
    }

    public func setAutolockOption(_ option: MAutolockOption) {
        update {
            $0.autolockValue = option.rawValue
        }
    }

    public var isAutoConfirmEnabled: Bool {
        _row.withLock { $0.isAutoConfirmEnabled }
    }

    @MainActor public func setIsAutoConfirmEnabled(_ isEnabled: Bool) async {
        update {
            $0.isAutoConfirmEnabled = isEnabled
        }
        if !isEnabled {
            await EnclaveManager.shared.invalidateRememberedSessions()
        }
    }

    public var isSensitiveDataHidden: Bool {
        _row.withLock { $0.isSensitiveDataHidden }
    }

    public func setIsSensitiveDataHidden(_ isHidden: Bool) {
        update {
            $0.isSensitiveDataHidden = isHidden
        }
    }

    public var selectedExplorerIds: [String: String] {
        _row.withLock { $0.selectedExplorerIds }
    }

    public func selectedExplorerId(for chain: ApiChain) -> String? {
        selectedExplorerIds[chain.rawValue]
    }

    public func setSelectedExplorerId(_ explorerId: String, for chain: ApiChain) {
        update {
            var selectedExplorerIds = $0.selectedExplorerIds
            selectedExplorerIds[chain.rawValue] = explorerId
            $0.selectedExplorerIds = selectedExplorerIds
        }
    }

    public var isTokenChartExpanded: Bool {
        _row.withLock { $0.isTokenChartExpanded }
    }

    public func setIsTokenChartExpanded(_ isExpanded: Bool) {
        update {
            $0.isTokenChartExpanded = isExpanded
        }
    }

    public var isTokenInfoExpanded: Bool {
        _row.withLock { $0.isTokenInfoExpanded }
    }

    public func setIsTokenInfoExpanded(_ isExpanded: Bool) {
        update {
            $0.isTokenInfoExpanded = isExpanded
        }
    }

    public var pushNotifications: GlobalPushNotifications? {
        _row.withLock { $0.pushNotifications }
    }

    public func setPushNotifications(_ pushNotifications: GlobalPushNotifications?) {
        update {
            $0.pushNotifications = pushNotifications
        }
    }

    public var currentTokenPeriod: String {
        _row.withLock { $0.currentTokenPeriod }
    }

    public func setCurrentTokenPeriod(_ currentTokenPeriod: String) {
        update {
            $0.currentTokenPeriod = currentTokenPeriod
        }
    }

    public var homeWalletVisibleTokensLimit: HomeWalletVisibleTokensLimit {
        HomeWalletVisibleTokensLimit(storedValue: _row.withLock { $0.walletTokensLimit })
    }

    public func setHomeWalletVisibleTokensLimit(_ limit: HomeWalletVisibleTokensLimit) {
        update {
            $0.walletTokensLimit = limit.rawValue
        }
    }

    public var homeActivityVisibleItemsLimit: HomeActivityVisibleItemsLimit {
        HomeActivityVisibleItemsLimit(storedValue: _row.withLock { $0.homeActivityLimit })
    }

    public func setHomeActivityVisibleItemsLimit(_ limit: HomeActivityVisibleItemsLimit) {
        update {
            $0.homeActivityLimit = limit.rawValue
        }
    }
    
    public var walletSettingsListLayout: String? {
        _row.withLock { $0.walletSettingsListLayout }
    }

    public func setWalletSettingsListLayout(_ layout: String?) {
        update {
            $0.walletSettingsListLayout = layout
        }
    }

    public var walletSettingsCurrentFilter: String? {
        _row.withLock { $0.walletSettingsCurrentFilter }
    }

    public func setWalletSettingsCurrentFilter(_ layout: String?) {
        update {
            $0.walletSettingsCurrentFilter = layout
        }
    }

    public var walletSettingsFilterOrder: [String] {
        _row.withLock { $0.walletSettingsFilterOrder }
    }

    public func setWalletSettingsFilterOrder(_ order: [String]) {
        update {
            $0.walletSettingsFilterOrder = order
        }
    }

    public var appTabOrder: [String] {
        _row.withLock { $0.appTabOrder }
    }

    public func setAppTabOrder(_ order: [String]) {
        update {
            $0.appTabOrder = order
        }
    }

    private func update(_ mutate: (inout MSettings) -> Void) {
        var row = _row.withLock { $0 }
        let oldRow = row
        mutate(&row)
        guard row != oldRow else { return }
        let nextRow = row
        _row.withLock { $0 = nextRow }
        persist(nextRow)
    }

    private func persist(_ row: MSettings) {
        guard let db = _db.withLock({ $0 }) else {
            assertionFailure("database not ready")
            return
        }

        do {
            try db.write { db in
                try row.upsert(db)
            }
        } catch {
            log.error("persist failed error=\(error, .public)")
        }
    }

    private func loadFromDb() {
        do {
            guard let db = _db.withLock({ $0 }) else {
                assertionFailure("database not ready")
                return
            }
            let row = try db.read { db in
                try MSettings.fetchOne(db, key: SINGLETON_TABLE_ROW_ID)
            } ?? .init()
            try db.write { db in
                try row.upsert(db)
            }
            _row.withLock { $0 = row }
            initialSettingsLoaded.withLock { $0 = true }
        } catch {
            log.error("initial load failed: \(error, .public)")
        }
    }
}

extension SettingsStore: DependencyKey {
    public static let liveValue: SettingsStore = SettingsStore()
}

public extension DependencyValues {
    var settingsStore: SettingsStore {
        get { self[SettingsStore.self] }
        set { self[SettingsStore.self] = newValue }
    }
}
