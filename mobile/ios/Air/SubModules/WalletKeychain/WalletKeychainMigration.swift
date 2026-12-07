import Foundation
import LocalAuthentication
import Security

public enum WalletKeychainMigrationError: LocalizedError, Equatable {
    case keychainLocked
    case missingEntitlement
    case keychain(OSStatus)
    case verificationFailed
    case incompatiblePreviewProfile

    /// While these last, nothing can tell an item this build cannot see from one that does not exist.
    var blocksStartup: Bool {
        self == .keychainLocked || self == .missingEntitlement
    }

    init(status: OSStatus) {
        switch status {
        case errSecInteractionNotAllowed:
            self = .keychainLocked
        case errSecMissingEntitlement:
            self = .missingEntitlement
        default:
            self = .keychain(status)
        }
    }

    public var errorDescription: String? {
        switch self {
        case .keychainLocked:
            "The keychain is locked"
        case .missingEntitlement:
            "This build is not entitled to the wallet keychain group"
        case let .keychain(status):
            "Keychain error: \(status)"
        case .verificationFailed:
            "A moved keychain item did not match its original"
        case .incompatiblePreviewProfile:
            "The Preview wallet records could not be verified for downgrade. Return to 26.11.12 or retry with biometrics."
        }
    }
}

/// Non-sensitive outcome of the latest migration run, recorded for rollout measurement and support diagnostics.
/// `movedItems`, `removedDuplicates`, `sourceGroups` and a biometric key conflict cover every run so far; the rest
/// describe the latest one.
public struct WalletKeychainMigrationReport: Codable, Equatable, Sendable {
    public enum State: String, Codable, Sendable {
        case notApplicable
        case complete
        case pendingBiometricKey
        case conflict
        case incomplete
        case failed
    }

    public var state: State
    public var movedItems = 0
    public var removedDuplicates = 0
    public var conflictingItems = 0
    public fileprivate(set) var conflictingKeys: [String: Int] = [:]
    public var unmovedItems = 0
    public var isBiometricKeyPending = false
    /// Only an authenticated context sees both copies, so a launch that reads nothing about the key keeps it.
    public var isBiometricKeyConflicting = false
    public var sourceGroups: [String] = []
    public var failure: String?

    init(state: State, failure: String? = nil) {
        self.state = state
        self.failure = failure
    }

    /// A report stored by an earlier build lacks the fields added since, and must still carry its totals over.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        state = try container.decode(State.self, forKey: .state)
        movedItems = try container.decodeIfPresent(Int.self, forKey: .movedItems) ?? 0
        removedDuplicates = try container.decodeIfPresent(Int.self, forKey: .removedDuplicates) ?? 0
        conflictingItems = try container.decodeIfPresent(Int.self, forKey: .conflictingItems) ?? 0
        conflictingKeys = try container.decodeIfPresent([String: Int].self, forKey: .conflictingKeys)?.filter {
            WalletKeychainDiagnosticKey.isKnown($0.key) && $0.value > 0
        } ?? [:]
        unmovedItems = try container.decodeIfPresent(Int.self, forKey: .unmovedItems) ?? 0
        isBiometricKeyPending = try container.decodeIfPresent(Bool.self, forKey: .isBiometricKeyPending) ?? false
        isBiometricKeyConflicting = try container.decodeIfPresent(Bool.self, forKey: .isBiometricKeyConflicting) ?? false
        sourceGroups = try container.decodeIfPresent([String].self, forKey: .sourceGroups) ?? []
        failure = try container.decodeIfPresent(String.self, forKey: .failure)
    }

    mutating func recordUnmovedItem(_ error: WalletKeychainMigrationError) {
        unmovedItems += 1
        failure = failure ?? String(describing: error)
    }

    mutating func includeEarlierRuns(_ earlier: WalletKeychainMigrationReport?, keepingBiometricKeyConflict: Bool = false) {
        guard let earlier else {
            return
        }
        movedItems += earlier.movedItems
        removedDuplicates += earlier.removedDuplicates
        sourceGroups = Set(sourceGroups).union(earlier.sourceGroups).sorted()
        if keepingBiometricKeyConflict {
            isBiometricKeyConflicting = earlier.isBiometricKeyConflicting
        }
    }

    mutating func updateState() {
        if unmovedItems > 0 {
            state = .incomplete
        } else if conflictingItems > 0 || isBiometricKeyConflicting {
            state = .conflict
        } else if isBiometricKeyPending {
            state = .pendingBiometricKey
        } else {
            state = .complete
        }
    }
}

/// Moves wallet Keychain items in place into the wallet access group.
///
/// Runs on every launch: the outcome comes from scanning the Keychain, so a restored backup or an
/// interrupted run resumes by itself and no marker can claim completion. Items move one at a time because
/// a batch update that hits a duplicate still moves the rest of the batch.
public enum WalletKeychainMigration {
    private static let reportKey = "walletKeychainMigration.report"
    /// Lets the layer that reports to the fleet send a change made after authentication without waiting for a launch.
    public static let reportDidChangeNotification = Notification.Name("WalletKeychainMigration.reportDidChange")
    static let accessCheckService = "org.mytonwallet.wallet-keychain.access-check"

    public static var lastReport: WalletKeychainMigrationReport? {
        lastReport(in: .standard)
    }

    /// Throws when wallet data may be out of reach: a locked device, a missing entitlement or a failed scan.
    /// Everything about a single item is reported instead, because reads still find it where it is: a biometric
    /// key that needs authentication, conflicting copies, and an item that fails to move.
    @discardableResult
    public static func run(
        stores: [WalletKeychainStore],
        accessGroup: String? = WalletKeychain.accessGroup
    ) throws -> WalletKeychainMigrationReport {
        try run(stores: stores, accessGroup: accessGroup, client: .live, defaults: .standard)
    }

    /// For a launch that cannot run the migration, such as one on a locked device. Without membership an
    /// empty read of the wallet group says nothing about what the group holds.
    public static func verifyAccess(accessGroup: String? = WalletKeychain.accessGroup) throws {
        try verifyAccess(accessGroup: accessGroup, client: .live)
    }

    static func verifyAccess(accessGroup: String?, client: WalletKeychainClient) throws {
        guard let accessGroup else {
            return
        }
        try verifyAccess(to: accessGroup, client: client)
    }

    /// Moves a biometric key that the launch migration could not move silently. Takes the context of a
    /// completed biometric authorization, so it never prompts; any failure leaves the key usable where it is.
    @discardableResult
    public static func finishBiometricKeyMove(
        context: LAContext,
        accessGroup: String? = WalletKeychain.accessGroup
    ) -> Bool {
        finishBiometricKeyMove(context: context, accessGroup: accessGroup, client: .live, defaults: .standard)
    }

    static func run(
        stores: [WalletKeychainStore],
        accessGroup: String?,
        client: WalletKeychainClient,
        defaults: UserDefaults,
        afterItem: (() throws -> Void)? = nil
    ) throws -> WalletKeychainMigrationReport {
        guard let accessGroup else {
            return WalletKeychainMigrationReport(state: .notApplicable)
        }
        do {
            var (report, isBiometricKeyUnverifiable) = try WalletKeychain.withMutationLock {
                try migrate(stores: stores, to: accessGroup, client: client, afterItem: afterItem)
            }
            report.includeEarlierRuns(lastReport(in: defaults), keepingBiometricKeyConflict: isBiometricKeyUnverifiable)
            report.updateState()
            record(report, in: defaults)
            return report
        } catch {
            var report = WalletKeychainMigrationReport(state: .failed, failure: String(describing: error))
            report.includeEarlierRuns(lastReport(in: defaults), keepingBiometricKeyConflict: true)
            record(report, in: defaults)
            throw error
        }
    }

    static func finishBiometricKeyMove(
        context: LAContext,
        accessGroup: String?,
        client: WalletKeychainClient,
        defaults: UserDefaults
    ) -> Bool {
        guard let accessGroup else {
            return false
        }
        let (isMoved, isReportChanged) = WalletKeychain.withMutationLock {
            context.interactionNotAllowed = true
            let outcome = try? moveBiometricKey(to: accessGroup, context: context, client: client)
            guard let earlier = lastReport(in: defaults) else {
                return (outcome == .moved, false)
            }
            var report = earlier
            switch outcome {
            case .moved:
                report.isBiometricKeyPending = false
                report.isBiometricKeyConflicting = false
                report.movedItems += 1
            case .conflict:
                report.isBiometricKeyPending = false
                report.isBiometricKeyConflicting = true
            case .nothingToMove:
                report.isBiometricKeyPending = false
                report.isBiometricKeyConflicting = false
            case .pendingAuthentication, .unverifiable, nil:
                break
            }
            guard report != earlier else {
                return (outcome == .moved, false)
            }
            if earlier.state != .failed {
                report.updateState()
            }
            record(report, in: defaults)
            return (outcome == .moved, true)
        }
        if isReportChanged {
            NotificationCenter.default.post(name: reportDidChangeNotification, object: nil)
        }
        return isMoved
    }

    static func lastReport(in defaults: UserDefaults) -> WalletKeychainMigrationReport? {
        guard let data = defaults.data(forKey: reportKey) else {
            return nil
        }
        return try? JSONDecoder().decode(WalletKeychainMigrationReport.self, from: data)
    }

    private static func record(_ report: WalletKeychainMigrationReport, in defaults: UserDefaults) {
        defaults.set(try? JSONEncoder().encode(report), forKey: reportKey)
    }

    private static func migrate(
        stores: [WalletKeychainStore],
        to accessGroup: String,
        client: WalletKeychainClient,
        afterItem: (() throws -> Void)?
    ) throws -> (report: WalletKeychainMigrationReport, isBiometricKeyUnverifiable: Bool) {
        try verifyAccess(to: accessGroup, client: client)

        var report = WalletKeychainMigrationReport(state: .complete)
        var isBiometricKeyUnverifiable = false
        var sourceGroups = Set<String>()
        var itemsLeftInPlace = Set<WalletKeychainItem.Identity>()

        for store in stores {
            for item in try client.items(in: store) where item.accessGroup != accessGroup && !item.isBiometricKey {
                sourceGroups.insert(item.accessGroup)
                do {
                    switch try migrate(item, to: accessGroup, client: client) {
                    case .moved:
                        report.movedItems += 1
                    case .removedDuplicate:
                        report.removedDuplicates += 1
                    case .conflict:
                        report.conflictingItems += 1
                        report.conflictingKeys[WalletKeychainDiagnosticKey.label(for: item), default: 0] += 1
                        itemsLeftInPlace.insert(item.identity)
                    case .alreadyRemoved:
                        break
                    }
                } catch let error as WalletKeychainMigrationError where !error.blocksStartup {
                    report.recordUnmovedItem(error)
                    itemsLeftInPlace.insert(item.identity)
                }
                try afterItem?()
            }

            guard store.holdsBiometricKey else {
                continue
            }
            do {
                let context = WalletKeychainClient.silentContext()
                switch try moveBiometricKey(to: accessGroup, context: context, client: client) {
                case .moved:
                    report.movedItems += 1
                case .conflict:
                    report.isBiometricKeyConflicting = true
                case .pendingAuthentication:
                    report.isBiometricKeyPending = true
                case .unverifiable:
                    isBiometricKeyUnverifiable = true
                case .nothingToMove:
                    break
                }
            } catch let error as WalletKeychainMigrationError where !error.blocksStartup {
                report.recordUnmovedItem(error)
                isBiometricKeyUnverifiable = true
            }
            try afterItem?()
        }

        // An item that the moves above did not account for must not pass as migrated. The biometric key
        // has its own check after its move.
        for store in stores {
            for item in try client.items(in: store)
            where item.accessGroup != accessGroup && !item.isBiometricKey
                && !itemsLeftInPlace.contains(item.identity) {
                report.recordUnmovedItem(WalletKeychainMigrationError.verificationFailed)
            }
        }

        report.sourceGroups = sourceGroups.sorted()
        report.updateState()
        return (report, isBiometricKeyUnverifiable)
    }

    /// Only a write proves membership. Apple documents that a read of a group the app does not belong to
    /// finds nothing, which is also what an empty group answers.
    private static func verifyAccess(to accessGroup: String, client: WalletKeychainClient) throws {
        let probe: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: accessCheckService,
            kSecAttrAccount as String: accessCheckService,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
        var item = probe
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = client.add(item)
        // A duplicate is a probe left by an interrupted launch, which proves membership just as well
        guard status == errSecSuccess || status == errSecDuplicateItem else {
            throw WalletKeychainMigrationError(status: status)
        }
        _ = client.delete(probe)
    }

    private enum MoveOutcome: Equatable {
        case moved
        case removedDuplicate
        case conflict
        case alreadyRemoved
    }

    private static func migrate(
        _ item: WalletKeychainItem,
        to accessGroup: String,
        client: WalletKeychainClient,
        canRemoveDuplicates: Bool = true
    ) throws -> MoveOutcome {
        guard let sourceData = try client.data(of: item) else {
            return .alreadyRemoved
        }

        let status = client.update(item.referenceQuery, [kSecAttrAccessGroup as String: accessGroup])
        switch status {
        case errSecSuccess:
            let moved = try client.copy(of: item, in: accessGroup)
            guard moved.data == sourceData, moved.preservesProtection(of: item) else {
                throw WalletKeychainMigrationError.verificationFailed
            }
            return .moved
        case errSecDuplicateItem:
            guard canRemoveDuplicates else { return .conflict }
            // Protection is left out: builds differ in accessibility for the same record, while a copy
            // with another generic attribute is one that the record's reader does not find
            let existing = try client.copy(of: item, in: accessGroup)
            guard existing.data == sourceData, existing.hasSameValue(kSecAttrGeneric, as: item) else {
                return .conflict
            }
            let deleteStatus = client.delete(item.referenceQuery)
            guard deleteStatus == errSecSuccess || deleteStatus == errSecItemNotFound else {
                throw WalletKeychainMigrationError(status: deleteStatus)
            }
            return .removedDuplicate
        case errSecItemNotFound:
            return .alreadyRemoved
        default:
            throw WalletKeychainMigrationError(status: status)
        }
    }

    private enum BiometricKeyMoveOutcome: Equatable {
        case moved
        case conflict
        case pendingAuthentication
        /// The key is in the destination, and the context cannot tell whether another group holds a copy.
        case unverifiable
        case nothingToMove
    }

    /// Moves the biometric key as far as `context` allows. A device answers nothing about the key, not even
    /// its access group, to a context that has not authenticated: the key then stays pending, usable where
    /// it is. Nothing compares its bytes, which would need authentication on their own; its protection is
    /// compared after the move.
    private static func moveBiometricKey(
        to accessGroup: String,
        context: LAContext,
        client: WalletKeychainClient
    ) throws -> BiometricKeyMoveOutcome {
        guard let keys = try client.biometricKeys(context: context) else {
            // The destination is the only group a query can name: a key that is not there is in another group
            let destinationKeys = try client.biometricKeys(in: accessGroup, context: context)
            return destinationKeys?.isEmpty == true ? .pendingAuthentication : .unverifiable
        }
        guard let key = keys.first(where: { $0.accessGroup != accessGroup }) else {
            return .nothingToMove
        }

        var query = key.referenceQuery
        query[kSecUseAuthenticationContext as String] = context
        switch client.update(query, [kSecAttrAccessGroup as String: accessGroup]) {
        case errSecSuccess:
            guard let moved = try client.biometricKeys(in: accessGroup, context: context)?.first,
                  moved.preservesProtection(of: key) else {
                throw WalletKeychainMigrationError.verificationFailed
            }
            return .moved
        case errSecDuplicateItem:
            return .conflict
        default:
            // Includes "not found", which is what a key invalidated by biometric changes answers
            return .pendingAuthentication
        }
    }
}

struct WalletKeychainItem {
    struct Identity: Hashable {
        let selector: String
        let account: Data
        let accessGroup: String
    }

    let store: WalletKeychainStore
    let attributes: [String: Any]
    let reference: Data

    var accessGroup: String {
        attributes[kSecAttrAccessGroup as String] as? String ?? ""
    }

    var data: Data? {
        attributes[kSecValueData as String] as? Data
    }

    /// Items keep the attribute type they were written with: SDK records use `Data` accounts.
    private var account: Any? {
        attributes[kSecAttrAccount as String]
    }

    var accountBytes: Data {
        switch account {
        case let data as Data: data
        case let string as String: Data(string.utf8)
        default: Data()
        }
    }

    var isBiometricKey: Bool {
        store.holdsBiometricKey && accountBytes == Data(WalletKeychain.biometricKeyAccount.utf8)
    }

    var identity: Identity {
        Identity(selector: String(describing: store.selector), account: accountBytes, accessGroup: accessGroup)
    }

    var referenceQuery: [String: Any] {
        [
            kSecClass as String: store.query[kSecClass as String] as Any,
            kSecValuePersistentRef as String: reference,
            kSecAttrSynchronizable as String: kSecAttrSynchronizableAny,
        ]
    }

    func query(in accessGroup: String) -> [String: Any] {
        var query = store.query
        query[kSecAttrAccount as String] = account
        query[kSecAttrAccessGroup as String] = accessGroup
        query[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnAttributes as String] = true
        return query
    }

    func preservesProtection(of original: WalletKeychainItem) -> Bool {
        hasSameValue(kSecAttrAccessible, as: original)
            && hasSameValue(kSecAttrAccessControl, as: original)
            && hasSameValue(kSecAttrSynchronizable, as: original)
            && hasSameValue(kSecAttrGeneric, as: original)
    }

    func hasSameValue(_ attribute: CFString, as other: WalletKeychainItem) -> Bool {
        let key = attribute as String
        switch (attributes[key], other.attributes[key]) {
        case (nil, nil):
            return true
        case let (lhs?, rhs?):
            return CFEqual(lhs as CFTypeRef, rhs as CFTypeRef)
        default:
            return false
        }
    }
}

/// The Keychain calls a migration makes, separable so tests can inject statuses that a simulator cannot
/// produce, such as a locked device, on top of a real Keychain.
struct WalletKeychainClient {
    var copyMatching: ([String: Any]) -> (status: OSStatus, result: CFTypeRef?)
    var add: ([String: Any]) -> OSStatus
    var update: ([String: Any], [String: Any]) -> OSStatus
    var delete: ([String: Any]) -> OSStatus

    static var live: WalletKeychainClient {
        WalletKeychainClient(
            copyMatching: { query in
                var result: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &result)
                return (status, result)
            },
            add: { attributes in
                SecItemAdd(attributes as CFDictionary, nil)
            },
            update: { query, attributes in
                SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
            },
            delete: { query in
                SecItemDelete(query as CFDictionary)
            }
        )
    }

    /// Keeps Keychain calls from ever prompting. An item that needs authentication fails instead.
    static func silentContext() -> LAContext {
        let context = LAContext()
        context.interactionNotAllowed = true
        return context
    }

    /// Lists a store across every accessible group. A device reads nothing about an item that needs
    /// authentication, attributes included, and one such item fails a whole listing unless it is skipped.
    /// The biometric key is the only such item; `biometricKeys` looks it up.
    func items(in store: WalletKeychainStore) throws -> [WalletKeychainItem] {
        var query = store.listingQuery
        query[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUISkip

        let (status, result) = copyMatching(query)
        if status == errSecItemNotFound {
            return []
        }
        guard status == errSecSuccess else {
            throw WalletKeychainMigrationError(status: status)
        }
        return try Self.items(from: result, in: store)
    }

    /// Copies of the biometric key in `accessGroup`, or in every accessible group. `nil` when the key is
    /// there and `context` is refused: only an existing item can be refused, so the refusal that hides
    /// everything else about the key still proves it exists.
    func biometricKeys(in accessGroup: String? = nil, context: LAContext) throws -> [WalletKeychainItem]? {
        let store = WalletKeychainStore(selector: .service(WalletKeychain.enclaveKeysService))
        var query = store.listingQuery
        query[kSecAttrAccount as String] = WalletKeychain.biometricKeyAccount
        query[kSecAttrAccessGroup as String] = accessGroup
        query[kSecUseAuthenticationContext as String] = context

        let (status, result) = copyMatching(query)
        if status == errSecItemNotFound {
            return []
        }
        if WalletKeychain.isAuthenticationRefusal(status) {
            return nil
        }
        guard status == errSecSuccess else {
            throw WalletKeychainMigrationError(status: status)
        }
        return try Self.items(from: result, in: store)
    }

    /// Checks the selected group, or all accessible groups, including items that require authentication.
    func isEmpty(_ store: WalletKeychainStore, in group: String? = nil) throws -> Bool {
        var query = store.query
        query[kSecAttrAccessGroup as String] = group
        query[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecUseAuthenticationContext as String] = Self.silentContext()

        let status = copyMatching(query).status
        if status == errSecItemNotFound {
            return true
        }
        guard status == errSecSuccess || WalletKeychain.isAuthenticationRefusal(status) else {
            throw WalletKeychainMigrationError(status: status)
        }
        return false
    }

    private static func items(from result: CFTypeRef?, in store: WalletKeychainStore) throws -> [WalletKeychainItem] {
        guard let rows = result as? [[String: Any]] else {
            throw WalletKeychainMigrationError.verificationFailed
        }
        return try rows.map { row in
            guard let reference = row[kSecValuePersistentRef as String] as? Data else {
                throw WalletKeychainMigrationError.verificationFailed
            }
            return WalletKeychainItem(store: store, attributes: row, reference: reference)
        }
    }

    func data(of item: WalletKeychainItem) throws -> Data? {
        var query = item.referenceQuery
        query[kSecReturnData as String] = true
        let (status, result) = copyMatching(query)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess, let data = result as? Data else {
            throw WalletKeychainMigrationError(status: status)
        }
        return data
    }

    /// The copy of an item in `accessGroup`, with its data.
    func copy(of item: WalletKeychainItem, in accessGroup: String) throws -> WalletKeychainItem {
        var query = item.query(in: accessGroup)
        query[kSecReturnData as String] = true
        return WalletKeychainItem(store: item.store, attributes: try matchingAttributes(query), reference: item.reference)
    }

    private func matchingAttributes(_ query: [String: Any]) throws -> [String: Any] {
        let (status, result) = copyMatching(query)
        guard status == errSecSuccess, let attributes = result as? [String: Any] else {
            throw status == errSecItemNotFound
                ? WalletKeychainMigrationError.verificationFailed
                : WalletKeychainMigrationError(status: status)
        }
        return attributes
    }
}

extension WalletKeychainMigration {
    // This is the application identifier in the signed 26.11.11 Preview build
    private static let previousPreviewGroup = "Y54Z4K69Z9.org.mytonwallet.app.preview"

    public static var canPreparePreviewDowngrade: Bool {
        guard WalletKeychain.accessGroup == "group.org.mytonwallet.app.preview.keychain", let report = lastReport else { return false }
        return report.state == .complete && report.sourceGroups == [previousPreviewGroup]
    }

    public static func preparePreviewDowngrade(
        credentialsServer: String, context: LAContext, isResuming: Bool, beforeMoving: () throws -> Void
    ) throws {
        guard canPreparePreviewDowngrade, let group = WalletKeychain.accessGroup else {
            throw WalletKeychainMigrationError.incompatiblePreviewProfile
        }
        try moveBackForTesting(
            stores: WalletKeychainStore.all(credentialsServer: credentialsServer), from: group, to: previousPreviewGroup,
            context: context, isResuming: isResuming, client: .live, beforeMoving: beforeMoving
        )
    }

    static func moveBackForTesting(
        stores: [WalletKeychainStore], from source: String, to target: String,
        context: LAContext, isResuming: Bool, client: WalletKeychainClient, beforeMoving: () throws -> Void
    ) throws {
        try WalletKeychain.withMutationLock {
            try verifyAccess(to: source, client: client)
            try verifyAccess(to: target, client: client)
            let items = try stores.flatMap { try client.items(in: $0) }.filter { !$0.isBiometricKey }
            guard let keys = try client.biometricKeys(context: context),
                  keys.count <= 1,
                  (items + keys).allSatisfy({ $0.accessGroup == source || (isResuming && $0.accessGroup == target) }),
                  items.contains(where: {
                      $0.store.selector == .service(WalletKeychain.sdkRecordsService) && $0.identity.account == Data("accounts".utf8)
                  }) else {
                throw WalletKeychainMigrationError.incompatiblePreviewProfile
            }
            if isResuming {
                for item in items where item.accessGroup == source {
                    let status = client.copyMatching(item.query(in: target)).status
                    guard status == errSecItemNotFound else {
                        throw WalletKeychainMigrationError.incompatiblePreviewProfile
                    }
                }
            } else {
                for store in stores where try !client.isEmpty(store, in: target) {
                    throw WalletKeychainMigrationError.incompatiblePreviewProfile
                }
            }

            try beforeMoving()
            for item in items where item.accessGroup == source {
                guard try migrate(item, to: target, client: client, canRemoveDuplicates: false) == .moved else {
                    throw WalletKeychainMigrationError.verificationFailed
                }
            }
            if keys.first?.accessGroup == source {
                guard try moveBiometricKey(to: target, context: context, client: client) == .moved else {
                    throw WalletKeychainMigrationError.verificationFailed
                }
            }
            for store in stores where try !client.isEmpty(store, in: source) {
                throw WalletKeychainMigrationError.verificationFailed
            }
        }
    }
}
