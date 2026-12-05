import Foundation
import Security

/// One set of wallet records, selected by item class and service or server, whichever group holds them.
public struct WalletKeychainStore: Sendable {
    enum Selector: Sendable, Equatable {
        case service(String)
        case server(String)
    }

    let selector: Selector

    /// Every store holding wallet data. The legacy biometric passcode is an internet-password item,
    /// so its server selects all of its historical usernames.
    public static func all(credentialsServer: String) -> [WalletKeychainStore] {
        [
            WalletKeychainStore(selector: .service(WalletKeychain.sdkRecordsService)),
            WalletKeychainStore(selector: .server(credentialsServer)),
            WalletKeychainStore(selector: .service(WalletKeychain.enclaveStorageService)),
            WalletKeychainStore(selector: .service(WalletKeychain.enclaveKeysService)),
        ]
    }

    /// Deletes the stores from every accessible group and confirms that nothing remains.
    public static func deleteAll(_ stores: [WalletKeychainStore]) throws {
        try WalletKeychain.withMutationLock {
            var failure: OSStatus?
            for store in stores {
                var query = store.query
                query[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
                let status = WalletKeychain.delete(query)
                if status != errSecSuccess && status != errSecItemNotFound {
                    failure = status
                }
            }
            if let failure {
                throw WalletKeychainMigrationError(status: failure)
            }
            let client = WalletKeychainClient.live
            for store in stores where try !client.isEmpty(store) {
                throw WalletKeychainMigrationError.verificationFailed
            }
        }
    }

    var holdsBiometricKey: Bool {
        selector == .service(WalletKeychain.enclaveKeysService)
    }

    /// Selects every item of the store in every accessible group, with attributes and a persistent reference.
    var listingQuery: [String: Any] {
        var listingQuery = query
        listingQuery[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
        listingQuery[kSecReturnAttributes as String] = true
        listingQuery[kSecReturnPersistentRef as String] = true
        listingQuery[kSecMatchLimit as String] = kSecMatchLimitAll
        return listingQuery
    }

    var query: [String: Any] {
        switch selector {
        case let .service(service):
            [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
            ]
        case let .server(server):
            [
                kSecClass as String: kSecClassInternetPassword,
                kSecAttrServer as String: server,
            ]
        }
    }
}
