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

    /// Deletes the stores from every accessible group, except the SDK records named in `keptSdkRecords`, and confirms that
    /// nothing else remains. When the SDK records can't be listed, the kept ones go too, so no wallet data stays for them.
    public static func deleteAll(_ stores: [WalletKeychainStore], keptSdkRecords: Set<String> = []) throws {
        let keptAccounts = Set(keptSdkRecords.map { Data($0.utf8) })
        func isKept(_ item: WalletKeychainItem) -> Bool {
            item.store.selector == .service(WalletKeychain.sdkRecordsService) && keptAccounts.contains(item.accountBytes)
        }

        try WalletKeychain.withMutationLock {
            let client = WalletKeychainClient.live
            var failure: OSStatus?
            for store in stores {
                var storeQuery = store.query
                storeQuery[kSecAttrSynchronizable as String] = kSecAttrSynchronizableAny
                var queries = [storeQuery]
                if !keptAccounts.isEmpty, let items = try? client.items(in: store), items.contains(where: isKept) {
                    queries = items.filter { !isKept($0) }.map(\.referenceQuery)
                }
                for query in queries {
                    let status = WalletKeychain.delete(query)
                    if status != errSecSuccess && status != errSecItemNotFound {
                        failure = status
                    }
                }
            }
            if let failure {
                throw WalletKeychainMigrationError(status: failure)
            }
            for store in stores where try !client.isEmpty(store) {
                let items = try client.items(in: store)
                guard !items.isEmpty, items.allSatisfy(isKept) else {
                    throw WalletKeychainMigrationError.verificationFailed
                }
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
