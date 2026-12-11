//
//  KeychainHelper.swift
//  WalletContext
//
//  Created by Sina on 3/16/24.
//

import Foundation
import WalletKeychain

private let log = Log("KeychainHelper")

private let reportedMigrationStateKey = "walletKeychainMigration.reportedState"

public struct KeychainHelper {

    private static var walletStores: [WalletKeychainStore] {
        WalletKeychainStore.all(credentialsServer: NATIVE_BIOMETRICS_SERVER)
    }

    // MARK: - Access group migration

    /// Moves wallet items into the wallet access group. Must run before anything classifies, creates or
    /// removes wallet data. Throws when wallet data may be out of reach, and the app must not start then.
    @discardableResult
    public static func migrateToWalletAccessGroup() throws -> WalletKeychainMigrationReport? {
        guard !E2EFileKeychain.isEnabled else {
            return nil
        }
        _ = isReportingMigrationChanges
        do {
            let report = try WalletKeychainMigration.run(stores: walletStores)
            log.info("wallet access group migration state=\(report.state.rawValue, .public) moved=\(report.movedItems, .public) duplicates=\(report.removedDuplicates, .public) conflicts=\(report.conflictingItems, .public) unmoved=\(report.unmovedItems, .public) biometricPending=\(report.isBiometricKeyPending, .public) biometricConflict=\(report.isBiometricKeyConflicting, .public) sources=\(report.sourceGroups, .public)")
            if !report.conflictingKeys.isEmpty {
                log.info("wallet access group conflicting keys=\(report.conflictingKeys, .public)")
            }
            reportMigrationStateIfChanged(report)
            return report
        } catch {
            if let report = WalletKeychainMigration.lastReport {
                reportMigrationStateIfChanged(report)
            }
            throw error
        }
    }

    public static func verifyWalletAccessGroup() throws {
        guard !E2EFileKeychain.isEnabled else {
            return
        }
        try WalletKeychainMigration.verifyAccess()
    }

    public static var walletAccessGroupMigrationReport: WalletKeychainMigrationReport? {
        WalletKeychainMigration.lastReport
    }

    /// A biometric key moves after authentication, long after the launch that reports everything else.
    private static let isReportingMigrationChanges: Bool = {
        NotificationCenter.default.addObserver(
            forName: WalletKeychainMigration.reportDidChangeNotification, object: nil, queue: nil
        ) { _ in
            if let report = WalletKeychainMigration.lastReport {
                reportMigrationStateIfChanged(report)
            }
        }
        return true
    }()

    /// Crashlytics is the only native channel that reaches the fleet, so each state change is one non-fatal
    /// report carrying the state, for completion as well as failure.
    private static func reportMigrationStateIfChanged(_ report: WalletKeychainMigrationReport) {
        let defaults = UserDefaults.standard
        guard report.state != .notApplicable,
              defaults.string(forKey: reportedMigrationStateKey) != report.state.rawValue else {
            return
        }
        defaults.set(report.state.rawValue, forKey: reportedMigrationStateKey)
        log.fault("wallet access group migration state=\(report.state.rawValue, .public) moved=\(report.movedItems, .public) duplicates=\(report.removedDuplicates, .public) conflicts=\(report.conflictingItems, .public) unmoved=\(report.unmovedItems, .public) biometricConflict=\(report.isBiometricKeyConflicting, .public) failure=\(report.failure ?? "none", .public) sources=\(report.sourceGroups, .public)")
    }

    public static func deleteAccountsFromPreviousInstall() {
        let accountsCount = KeychainHelper.getAccounts()?.count ?? 0
        log.info("Detected \(accountsCount) accounts from previous install")
        if accountsCount > 0 {
            log.info("Deleting now")
            do {
                try deleteAllWallets()
            } catch {
                log.fault("failed to delete wallet keychain items: \(error, .public)")
            }
        }
    }
    
    // MARK: - StorageDB Replacement to prevent WKWebView dexie issues
    public static func getStorage(key: String) -> String? {
        KeychainStorageProvider.get(key: key).1
    }
    public static func saveStorage(key: String, value: String?) {
        if let value {
            _ = KeychainStorageProvider.set(key: key, value: value)
        } else {
            removeStorage(key: key)
        }
    }
    public static func removeStorage(key: String) {
        _ = KeychainStorageProvider.remove(key: key)
    }
    public static func clearStorage() {
        KeychainStorageProvider.keys().forEach { key in
            _ = KeychainStorageProvider.remove(key: key)
        }
    }
    // only a shortcut to make accounts available to swift without fetching accounts one by one :)
    public static func getAccounts() -> [String: [String: Any]]? {
        try? loadAccounts()
    }

    public static func loadAccounts(key: String = "accounts") throws -> [String: [String: Any]]? {
        guard let accounts = try KeychainStorageProvider.load(key: key) else {
            return nil
        }
        guard let accountsData = accounts.data(using: .utf8),
              let jsonDictionary = try JSONSerialization.jsonObject(
                with: accountsData,
                options: []
              ) as? [String: [String: Any]] else {
            throw KeychainStorageProviderError.invalidValue
        }
        return jsonDictionary
    }

    public static func loadLegacyMnemonicCiphertexts(
        key: String = "mnemonicsEncrypted"
    ) throws -> [String: String]? {
        guard let stored = try KeychainStorageProvider.load(key: key) else {
            return nil
        }
        guard let data = stored.data(using: .utf8),
              let jsonDictionary = try JSONSerialization.jsonObject(
                with: data,
                options: []
              ) as? [String: Any] else {
            throw KeychainStorageProviderError.invalidValue
        }

        return jsonDictionary.reduce(into: [String: String]()) { result, item in
            guard let ciphertext = item.value as? String, !ciphertext.isEmpty else {
                return
            }
            result[item.key] = ciphertext
        }
    }

    public static func saveAccounts(_ accounts: [String: [String: Any]]) throws {
        let data = try JSONSerialization.data(withJSONObject: accounts)
        guard let json = String(data: data, encoding: .utf8) else {
            throw KeychainStorageProviderError.invalidUTF8
        }
        try KeychainStorageProvider.store(key: "accounts", value: json)
    }

    // MARK: - Biometric passcode
    public static func save(biometricPasscode: String?) {
        guard let biometricPasscode else {
            _ = CapacitorCredentialsStorage.deleteCredentials()
            return
        }
        _ = CapacitorCredentialsStorage.setCredentials(password: biometricPasscode)
    }
    public static func biometricPasscode() -> String {
        return CapacitorCredentialsStorage.getCredentials()?.password ?? ""
    }

    public static func loadBiometricPasscode() throws -> String? {
        try CapacitorCredentialsStorage.loadCredentials()?.password
    }

    public static func deleteBiometricPasscode() throws {
        try CapacitorCredentialsStorage.deleteCredentialsOrThrow()
    }
    
    // MARK: - Keys
    public static func keys() -> [String] {
        KeychainStorageProvider.keys()
    }

    // MARK: - Delete Wallet
    public static func deleteAllWallets() throws {
        log.info("deleteAllWallets")
        try WalletKeychainStore.deleteAll(walletStores)
    }

    /// Deletes all wallets and keeps the device's support push token, which the next Agent identity takes over from the
    /// forgotten one if support still has it there. `supportPush.ts` names the records.
    public static func resetWallets() throws {
        log.info("resetWallets")
        try WalletKeychainStore.deleteAll(
            walletStores,
            keptSdkRecords: ["agentV2SupportPushToken", "agentV2SupportPushRegisteredToken"]
        )
    }
}
