import Foundation
import NativeEnclave
import Security
import Testing
import WalletContext
@testable import WalletCore

@Suite("Passcode setup recovery", .serialized)
@MainActor
struct PasscodeSetupRecoveryTests {
    @Test
    func `allows setup without software wallets including Ledger and watch-only installs`() throws {
        let accountLists: [[String: [String: Any]]?] = [
            nil,
            [:],
            ["watch": ["type": "view"]],
            ["ledger": ["type": "ledger"]],
            ["watch": ["type": "view"], "ledger": ["type": "ledger"]],
        ]
        for accounts in accountLists {
            try AuthSupportImpl.validatePasscodeSetup(hasEncryptedAccounts: false, loadStoredAccounts: { accounts })
        }
    }

    @Test
    func `native software wallets prevent replacement even when keychain accounts are missing`() {
        #expect(throws: AuthSupportError.self) {
            try AuthSupportImpl.validatePasscodeSetup(hasEncryptedAccounts: true, loadStoredAccounts: { nil })
        }
    }

    @Test
    func `keychain failure does not read as having no accounts`() {
        #expect(throws: KeychainStorageProviderError.self) {
            _ = try DatabaseBootstrap.keychainAccountCount {
                throw KeychainStorageProviderError.keychain(errSecInteractionNotAllowed)
            }
        }
    }

    @Test
    func `malformed keychain accounts count as none`() throws {
        #expect(try DatabaseBootstrap.keychainAccountCount { throw KeychainStorageProviderError.invalidValue } == 0)
        #expect(try DatabaseBootstrap.keychainAccountCount { nil } == 0)
        #expect(try DatabaseBootstrap.keychainAccountCount { ["id": [:]] } == 1)
    }

    @Test
    func `keychain failure on a supplemental legacy source stops the migration`() throws {
        #expect(throws: KeychainStorageProviderError.self) {
            let _: [String: String] = try AuthSupportLegacy.loadSupplementalLegacySource(key: "backup_accounts", emptyValue: [:]) { _ in
                throw KeychainStorageProviderError.keychain(errSecInteractionNotAllowed)
            }
        }
        let malformed: [String: String] = try AuthSupportLegacy.loadSupplementalLegacySource(key: "backup_accounts", emptyValue: [:]) { _ in
            throw KeychainStorageProviderError.invalidValue
        }
        #expect(malformed.isEmpty)
    }

    @Test
    func `a missing data key surfaces as lost wallet data`() async throws {
        await #expect(throws: AuthSupportError.walletDataMissing) {
            _ = try await AuthSupportImpl.surfaceMissingWalletData {
                throw EnclaveError.keychainError(errSecItemNotFound)
            }
        }
        await #expect(throws: EnclaveError.self) {
            _ = try await AuthSupportImpl.surfaceMissingWalletData {
                throw EnclaveError.keychainError(errSecInteractionNotAllowed)
            }
        }
        #expect(try await AuthSupportImpl.surfaceMissingWalletData { nil } == nil)
    }

    @Test
    func `Classic accounts remain protected before SQLite migration`() {
        // Older Classic records can omit type and keep ciphertext in a separate map.
        let accounts: [String: [String: Any]] = ["0-ton-mainnet": ["address": "legacy-address"]]
        for legacyState in [StartupLegacyAccountsState.unknown, .present] {
            let evidence = StartupWalletEvidence(
                databaseAccountCount: 0,
                keychainAccountCount: accounts.count,
                legacyAccountsState: legacyState
            )
            #expect(!evidence.shouldDeletePreviousInstallAccountsOnFirstLaunch)
            #expect(!evidence.canContinueWithoutBlockingLegacyFailure)
        }
        #expect(throws: AuthSupportError.self) {
            try AuthSupportImpl.validatePasscodeSetup(hasEncryptedAccounts: false, loadStoredAccounts: { accounts })
        }
    }

    @Test
    func `persisted software wallets and unknown account formats prevent replacement`() {
        let accounts: [[String: Any]] = [
            ["type": "ton"],
            ["type": "bip39"],
            ["type": "ton", "mnemonicEncrypted": "legacy-ciphertext"],
            ["mnemonicEncrypted": "legacy-ciphertext"],
            ["type": "view", "mnemonicEncrypted": "legacy-ciphertext"],
            ["type": "ledger", "mnemonicEncrypted": "legacy-ciphertext"],
            ["type": "hardware"],
            ["type": "future-type"],
            [:],
        ]
        for account in accounts {
            #expect(throws: AuthSupportError.self) {
                try AuthSupportImpl.validatePasscodeSetup(hasEncryptedAccounts: false, loadStoredAccounts: { ["0-mainnet": account] })
            }
        }
    }

    @Test
    func `storage failures do not authorize destructive recovery`() {
        enum ReadFailure: Error { case locked, malformed }
        for error in [ReadFailure.locked, .malformed] {
            #expect(throws: ReadFailure.self) {
                try AuthSupportImpl.validatePasscodeSetup(hasEncryptedAccounts: false, loadStoredAccounts: { throw error })
            }
        }
    }

}
