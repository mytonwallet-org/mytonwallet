import Foundation
import Security
import Testing
import WalletContext
import WalletKeychain
@testable import AirAsFramework

@Suite("Startup failure classification")
struct StartupFailureClassifierTests {
    private static let lockStatusErrors: [any Error] = [
        WalletKeychainMigrationError.keychainLocked,
        KeychainStorageProviderError.keychain(errSecInteractionNotAllowed),
    ]

    @Test
    func `locked keychain asks the user to unlock`() {
        for error in Self.lockStatusErrors {
            let failure = StartupFailureClassifier.classify(
                error,
                phase: .databaseBootstrap,
                isProtectedDataAvailable: false
            )
            #expect(failure.kind == .keychainLocked)
        }
    }

    @Test
    func `lock status on an unlocked device reports an unavailable keychain`() {
        for error in Self.lockStatusErrors {
            #expect(StartupFailureClassifier.hasKeychainLockStatus(error))
            let failure = StartupFailureClassifier.classify(
                error,
                phase: .databaseBootstrap,
                isProtectedDataAvailable: true
            )
            #expect(failure.kind == .keychainUnavailable)
        }
    }

    @Test(arguments: [
        WalletKeychainMigrationError.missingEntitlement,
        .keychain(errSecAuthFailed),
        .verificationFailed,
    ])
    func `other migration failures report an unavailable keychain`(error: WalletKeychainMigrationError) {
        #expect(!StartupFailureClassifier.hasKeychainLockStatus(error))
        for isProtectedDataAvailable in [false, true] {
            let failure = StartupFailureClassifier.classify(
                error,
                phase: .databaseBootstrap,
                isProtectedDataAvailable: isProtectedDataAvailable
            )
            #expect(failure.kind == .keychainUnavailable)
        }
    }

    @Test
    func `keychain read failure while counting accounts reports an unavailable keychain`() {
        let failure = StartupFailureClassifier.classify(
            KeychainStorageProviderError.keychain(errSecAuthFailed),
            phase: .databaseBootstrap,
            isProtectedDataAvailable: true
        )
        #expect(failure.kind == .keychainUnavailable)
    }
}
