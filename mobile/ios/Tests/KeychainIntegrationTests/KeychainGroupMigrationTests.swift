import CryptoKit
import Foundation
import LocalAuthentication
import Security
import XCTest
@testable import NativeEnclave
@testable import WalletContext
@testable import WalletKeychain

final class KeychainGroupMigrationTests: XCTestCase {
    private let destination = "group.org.mytonwallet.keychain-tests"
    private let historicalGroup = "group.org.mytonwallet.keychain-tests.other"
    private let manager = EnclaveManager.shared

    private var service = ""
    private var server = ""
    private var defaults: UserDefaults!
    private var stores: [WalletKeychainStore] {
        [
            WalletKeychainStore(selector: .service(service)),
            WalletKeychainStore(selector: .server(server)),
        ]
    }

    override func setUp() async throws {
        service = "keychain-group-tests.\(UUID())"
        server = "https://keychain-group-tests.\(UUID()).example"
        defaults = UserDefaults(suiteName: UUID().uuidString)
        await manager.reset()
        try KeychainHelper.deleteAllWallets()
    }

    override func tearDown() async throws {
        await manager.reset()
        try KeychainHelper.deleteAllWallets()
        _ = WalletKeychain.delete(genericQuery())
        _ = WalletKeychain.delete(internetQuery())
    }

    // MARK: - Moving

    func testEveryStoreMovesInPlaceKeepingBytesAndProtection() throws {
        let binary = Data([0, 255, 128, 42])
        addRecord("accounts", data: binary, accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
        addRecord("clientId", data: Data("client".utf8), accessible: kSecAttrAccessibleAfterFirstUnlock)
        addRecord("historical", data: Data("old prefix".utf8), group: historicalGroup)
        addGeneric(account: "master_key:biometric", data: Data("wrapped".utf8), accessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly)
        addGeneric(account: "unknown-record", data: Data("kept".utf8), accessible: kSecAttrAccessibleWhenUnlocked)
        addCredential(username: "HistoricalName")
        addCredential(username: "CurrentName")

        let originals = try allItems()
        XCTAssertEqual(originals.count, 7)
        XCTAssertGreaterThan(Set(originals.map(\.accessGroup)).count, 1)

        let report = try migrate()

        XCTAssertEqual(report.state, .complete)
        XCTAssertEqual(report.movedItems, 7)
        XCTAssertEqual(report.sourceGroups.count, 2)
        XCTAssertTrue(report.sourceGroups.contains(historicalGroup))

        let moved = try allItems()
        XCTAssertEqual(moved.count, 7)
        XCTAssertEqual(Set(moved.map(\.accessGroup)), [destination])
        for original in originals {
            let copy = try XCTUnwrap(moved.first { $0.identity.account == original.identity.account })
            XCTAssertTrue(copy.preservesProtection(of: original))
        }
        XCTAssertEqual(try provider().load(key: "clientId"), "client")
        XCTAssertEqual(try recordData("accounts", in: destination), binary)
        XCTAssertEqual(try accessible(account: Data("accounts".utf8)), kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String)
        XCTAssertEqual(try accessible(account: "master_key:biometric"), kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    }

    func testRepeatedRunsAndAnEmptyKeychainChangeNothing() throws {
        let empty = try migrate()
        XCTAssertEqual(empty.state, .complete)
        XCTAssertEqual(empty.movedItems, 0)

        addRecord("accounts", data: Data("value".utf8))
        let first = try migrate()
        XCTAssertEqual(first.movedItems, 1)
        XCTAssertEqual(first.sourceGroups.count, 1)

        // Later launches must not erase the record of what moved, or from where.
        let repeated = try migrate()
        XCTAssertEqual(repeated.state, .complete)
        XCTAssertEqual(repeated.movedItems, 1)
        XCTAssertEqual(repeated.sourceGroups, first.sourceGroups)
        XCTAssertEqual(try allItems().map(\.accessGroup), [destination])
        XCTAssertEqual(try provider().load(key: "accounts"), "value")
    }

    func testTerminationAfterAnyMoveLosesNothingAndTheNextRunFinishes() throws {
        let keys = ["accounts", "mnemonicsEncrypted", "backup_accounts", "backup_mnemonicsEncrypted", "clientId"]
        for stopAfter in 1...keys.count {
            _ = WalletKeychain.delete(genericQuery())
            for key in keys {
                addRecord(key, data: Data("value of \(key)".utf8))
            }

            var moves = 0
            XCTAssertThrowsError(try migrate {
                moves += 1
                if moves == stopAfter { throw SimulatedTermination() }
            })

            for key in keys {
                XCTAssertEqual(try provider().load(key: key), "value of \(key)")
                XCTAssertEqual(provider().get(key: key).1, "value of \(key)")
            }
            XCTAssertEqual(Set(try provider().listKeys()), Set(keys))
            XCTAssertEqual(Set(try allItems().filter { $0.accessGroup == destination }.map(\.identity.account)).count, stopAfter)

            XCTAssertEqual(try migrate().state, .complete)
            XCTAssertEqual(Set(try allItems().map(\.accessGroup)), [destination])
        }
    }

    func testReadsNeverMissAnItemWhileItMoves() throws {
        let keys = (0..<40).map { "record-\($0)" }
        for key in keys {
            addRecord(key, data: Data(key.utf8))
        }
        let provider = provider()
        let isDone = OSAllocatedFlag()
        let reader = DispatchGroup()
        let misses = OSAllocatedCounter()
        DispatchQueue.global().async(group: reader) {
            while !isDone.value {
                for key in keys where (try? provider.load(key: key)) != key {
                    misses.increment()
                }
            }
        }

        XCTAssertEqual(try migrate().movedItems, keys.count)
        isDone.set()
        reader.wait()

        XCTAssertEqual(misses.value, 0)
    }

    // MARK: - Conflicts

    func testConflictReportIdentifiesKnownKeysAndGroupsPrivateNames() throws {
        let sdk = WalletKeychain.sdkRecordsService
        for (service, name) in [
            (sdk, "clientId"), (sdk, "agentV2DeviceIdentity"), (sdk, "private-sdk-name"),
            (WalletKeychain.enclaveStorageService, "secret#private-wallet-one"),
            (WalletKeychain.enclaveStorageService, "secret#private-wallet-two"),
        ] {
            addRecord(name, data: Data("private-source-value".utf8), service: service)
            addRecord(name, data: Data("private-destination-value".utf8), group: destination, service: service)
        }
        for group in [try defaultAccessGroup(), destination] {
            XCTAssertEqual(SecItemAdd([
                kSecClass as String: kSecClassInternetPassword,
                kSecAttrServer as String: NATIVE_BIOMETRICS_SERVER,
                kSecAttrAccount as String: "private-username",
                kSecAttrAccessGroup as String: group,
                kSecValueData as String: Data(group.utf8),
            ] as CFDictionary, nil), errSecSuccess)
        }

        let report = try WalletKeychainMigration.run(stores: realStores, accessGroup: destination, client: .live, defaults: defaults)
        XCTAssertEqual(report.conflictingItems, 6)
        XCTAssertEqual(report.conflictingKeys, [
            "clientId": 1, "agentV2DeviceIdentity": 1, "sdk.other": 1, "enclave.secret": 2, "legacy.credential": 1,
        ])
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.conflictingKeys, report.conflictingKeys)
        let json = String(decoding: try JSONEncoder().encode(report), as: UTF8.self)
        XCTAssertFalse(json.contains("private-"))

        try KeychainHelper.deleteAllWallets()
        let next = try WalletKeychainMigration.run(stores: realStores, accessGroup: destination, client: .live, defaults: defaults)
        XCTAssertEqual(next.state, .complete)
        XCTAssertTrue(next.conflictingKeys.isEmpty)
    }

    func testDifferingCopiesAreBothKeptAndTheDestinationIsRead() throws {
        addRecord("accounts", data: Data("source".utf8))
        addRecord("accounts", data: Data("destination".utf8), group: destination)
        addRecord("clientId", data: Data("neighbour".utf8))

        for _ in 0..<2 {
            let report = try migrate()
            XCTAssertEqual(report.state, .conflict)
            XCTAssertEqual(report.conflictingItems, 1)
            XCTAssertEqual(try provider().load(key: "accounts"), "destination")
        }

        XCTAssertEqual(try recordData("clientId", in: destination), Data("neighbour".utf8))
        XCTAssertEqual(try recordData("accounts", in: nil), Data("source".utf8), "An unscoped read prefers the source copy")
    }

    func testWritesKeepARecordedConflictAndDeletesCannotResurrectIt() throws {
        addRecord("accounts", data: Data("source".utf8))
        addRecord("accounts", data: Data("destination".utf8), group: destination)

        try provider().store(key: "accounts", value: "updated")

        XCTAssertEqual(try recordData("accounts", in: destination), Data("updated".utf8))
        XCTAssertEqual(try recordData("accounts", in: nil), Data("source".utf8))

        try provider().removeOrThrow(key: "accounts")

        XCTAssertNil(try provider().load(key: "accounts"))
        XCTAssertFalse(provider().get(key: "accounts").0)
        XCTAssertEqual(try provider().listKeys(), [])
    }

    func testIdenticalCopiesCollapseIntoTheDestination() throws {
        // Builds differ in accessibility for the same record, which must not keep the copies apart
        addRecord("accounts", data: Data("same".utf8), accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
        addRecord("accounts", data: Data("same".utf8), group: destination)

        let report = try migrate()

        XCTAssertEqual(report.state, .complete)
        XCTAssertEqual(report.removedDuplicates, 1)
        XCTAssertEqual(try allItems().map(\.accessGroup), [destination])
    }

    func testCopiesWithTheSameBytesAndAnotherGenericAttributeAreBothKept() throws {
        addRecord("accounts", data: Data("same".utf8))
        addRecord("accounts", data: Data("same".utf8), group: destination, generic: Data("other".utf8))

        for _ in 0..<2 {
            let report = try migrate()
            XCTAssertEqual(report.state, .conflict)
            XCTAssertEqual(report.removedDuplicates, 0)
            XCTAssertEqual(try allItems().count, 2)
            // The provider matches on the generic attribute, so the source copy is the only one it reads
            XCTAssertEqual(try provider().load(key: "accounts"), "same")
        }
    }

    func testWritesReachTheCopyThatReadsFindWhenAnotherItemHoldsItsPlace() throws {
        addRecord("accounts", data: Data("same".utf8))
        addRecord("accounts", data: Data("same".utf8), group: destination, generic: Data("other".utf8))
        XCTAssertEqual(try migrate().state, .conflict)

        for value in ["first", "second"] {
            try provider().store(key: "accounts", value: value)
            XCTAssertEqual(try provider().load(key: "accounts"), value)
        }

        XCTAssertEqual(try recordData("accounts", in: destination), Data("same".utf8))
        XCTAssertEqual(try allItems().count, 2)
    }

    // MARK: - Failures stay distinct from absence

    func testUnentitledDestinationFailsWithoutTouchingAnything() throws {
        addRecord("accounts", data: Data("value".utf8))
        let before = try allItems().map(\.accessGroup)
        let unentitled = "group.org.mytonwallet.not-entitled"

        XCTAssertThrowsError(try migrate(accessGroup: unentitled)) { error in
            XCTAssertEqual(error as? WalletKeychainMigrationError, .missingEntitlement)
        }

        XCTAssertEqual(try allItems().map(\.accessGroup), before)
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .failed)

        let blocked = CapacitorKeychainStorageProvider(serviceName: service, accessGroup: unentitled)
        XCTAssertThrowsError(try blocked.load(key: "accounts"))
        XCTAssertThrowsError(try blocked.store(key: "new", value: "value"))
    }

    func testUnentitledDestinationFailsWhenReadsFindNothingAndNothingIsLeftToMove() {
        // Apple documents this answer for a read of a group the app does not belong to
        let unentitled = "group.org.mytonwallet.not-entitled"
        var client = WalletKeychainClient.live
        let live = client.copyMatching
        client.copyMatching = { query in
            query[kSecAttrAccessGroup as String] as? String == unentitled ? (errSecItemNotFound, nil) : live(query)
        }

        XCTAssertThrowsError(try migrate(accessGroup: unentitled, client: client)) { error in
            XCTAssertEqual(error as? WalletKeychainMigrationError, .missingEntitlement)
        }
    }

    func testAccessCheckAloneRefusesAnUnentitledGroupAndMovesNothing() throws {
        addRecord("accounts", data: Data("value".utf8))
        let before = try allItems().map(\.accessGroup)

        XCTAssertThrowsError(
            try WalletKeychainMigration.verifyAccess(accessGroup: "group.org.mytonwallet.not-entitled", client: .live)
        ) { error in
            XCTAssertEqual(error as? WalletKeychainMigrationError, .missingEntitlement)
        }
        XCTAssertNoThrow(try WalletKeychainMigration.verifyAccess(accessGroup: destination, client: .live))
        XCTAssertNoThrow(try WalletKeychainMigration.verifyAccess(accessGroup: nil, client: .live))

        XCTAssertEqual(try allItems().map(\.accessGroup), before)
        XCTAssertNil(WalletKeychainMigration.lastReport(in: defaults))
    }

    func testAccessCheckLeavesNothingInTheGroup() throws {
        try migrate()

        let (status, _) = WalletKeychain.copyMatching([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WalletKeychainMigration.accessCheckService,
            kSecReturnAttributes as String: true,
        ], accessGroup: nil)
        XCTAssertEqual(status, errSecItemNotFound)
    }

    func testWalletGroupsAreOutOfReachForOtherSignatures() {
        for bundleIdentifier in ["org.mytonwallet.app", "org.mytonwallet.app.preview", "io.gramwallet.app"] {
            let group = WalletKeychain.accessGroup(forBundleIdentifier: bundleIdentifier)
            let (status, _) = WalletKeychain.copyMatching(genericQuery(returnsAttributes: true), accessGroup: group)
            XCTAssertEqual(status, errSecMissingEntitlement, bundleIdentifier)
        }
    }

    func testLockedKeychainDuringAMoveIsRetryableAndLosesNothing() throws {
        addRecord("accounts", data: Data("value".utf8))
        addRecord("clientId", data: Data("client".utf8))
        var client = WalletKeychainClient.live
        let live = client.update
        var updates = 0
        client.update = { query, attributes in
            updates += 1
            return updates == 2 ? errSecInteractionNotAllowed : live(query, attributes)
        }

        XCTAssertThrowsError(try migrate(client: client)) { error in
            XCTAssertEqual(error as? WalletKeychainMigrationError, .keychainLocked)
        }

        XCTAssertEqual(try provider().load(key: "accounts"), "value")
        XCTAssertEqual(try provider().load(key: "clientId"), "client")
        XCTAssertEqual(try migrate().state, .complete)
    }

    func testFailedScanIsNotAnEmptyKeychain() throws {
        addRecord("accounts", data: Data("value".utf8))
        var client = WalletKeychainClient.live
        let live = client.copyMatching
        client.copyMatching = { query in
            query[kSecMatchLimit as String] as? String == kSecMatchLimitAll as String
                ? (errSecInteractionNotAllowed, nil)
                : live(query)
        }

        XCTAssertThrowsError(try migrate(client: client)) { error in
            XCTAssertEqual(error as? WalletKeychainMigrationError, .keychainLocked)
        }
        XCTAssertNotEqual(try allItems().map(\.accessGroup), [destination])
    }

    func testMoveThatDidNotHappenIsReportedAndStaysReadable() throws {
        addRecord("accounts", data: Data("value".utf8))
        // The first status claims a move; the second claims the item is gone, which only the final scan can refute.
        for claimedStatus in [errSecSuccess, errSecItemNotFound] {
            var client = WalletKeychainClient.live
            client.update = { _, _ in claimedStatus }

            let report = try migrate(client: client)

            XCTAssertEqual(report.state, .incomplete)
            XCTAssertEqual(report.unmovedItems, 1)
            XCTAssertNotNil(report.failure)
            XCTAssertEqual(try provider().load(key: "accounts"), "value")
        }
    }

    func testOneUnreadableItemDoesNotBlockTheOthersAndIsRetried() throws {
        for (key, value) in [("accounts", "first"), ("clientId", "second"), ("mnemonicsEncrypted", "third")] {
            addRecord(key, data: Data(value.utf8))
        }
        var client = WalletKeychainClient.live
        let live = client.copyMatching
        var dataReads = 0
        client.copyMatching = { query in
            guard query[kSecValuePersistentRef as String] != nil else {
                return live(query)
            }
            dataReads += 1
            return dataReads == 1 ? (errSecDecode, nil) : live(query)
        }

        let report = try migrate(client: client)

        XCTAssertEqual(report.state, .incomplete)
        XCTAssertEqual(report.unmovedItems, 1)
        XCTAssertEqual(report.movedItems, 2)
        XCTAssertEqual(report.failure, String(describing: WalletKeychainMigrationError.keychain(errSecDecode)))
        for (key, value) in [("accounts", "first"), ("clientId", "second"), ("mnemonicsEncrypted", "third")] {
            XCTAssertEqual(try provider().load(key: key), value)
        }

        let retried = try migrate()
        XCTAssertEqual(retried.state, .complete)
        XCTAssertEqual(retried.unmovedItems, 0)
        XCTAssertEqual(Set(try allItems().map(\.accessGroup)), [destination])
    }

    // MARK: - Writes

    func testWritesTargetTheDestinationAndCarryASourceCopyAlong() throws {
        addRecord("existing", data: Data("old".utf8), accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)

        try provider().store(key: "existing", value: "new")
        try provider().store(key: "fresh", value: "value")

        XCTAssertEqual(try allItems().map(\.accessGroup), [destination, destination])
        XCTAssertEqual(try recordData("existing", in: destination), Data("new".utf8))
        XCTAssertEqual(try accessible(account: Data("existing".utf8)), kSecAttrAccessibleAfterFirstUnlock as String)
    }

    func testProtectionMigrationWorksInEitherOrder() throws {
        for protectionFirst in [true, false] {
            _ = WalletKeychain.delete(genericQuery())
            addRecord("accounts", data: Data("value".utf8), accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)

            if protectionFirst { try provider().migrateToTransferableProtection() }
            try migrate()
            if !protectionFirst { try provider().migrateToTransferableProtection() }

            XCTAssertEqual(try allItems().map(\.accessGroup), [destination])
            XCTAssertEqual(try accessible(account: Data("accounts".utf8)), kSecAttrAccessibleAfterFirstUnlock as String)
        }
    }

    // MARK: - Credentials

    func testLegacyBiometricPasscodeStaysReadableAndIsRemovedFromEveryGroup() throws {
        addRealCredential(username: "HistoricalName", password: "1234")

        XCTAssertEqual(try KeychainHelper.loadBiometricPasscode(), "1234")
        try WalletKeychainMigration.run(stores: realStores)
        XCTAssertEqual(try KeychainHelper.loadBiometricPasscode(), "1234")

        addRealCredential(username: "StaleCopy", password: "5678")
        try KeychainHelper.deleteBiometricPasscode()

        XCTAssertNil(try KeychainHelper.loadBiometricPasscode())
    }

    // MARK: - Enclave

    func testEnclaveUnlocksThroughEveryPartialMoveWithItsOriginalKeys() async throws {
        let session = try await manager.setupAuth(authType: .passcode, passcode: "1234", shortSessionLifetimeMs: EnclaveManager.defaultShortSessionLifetimeMs)
        try await manager.importSecret(id: "wallet", secret: "enclave test secret", token: session.token)
        try EnclaveStorage().storeBiometricMasterKey("wrapped master key")
        let dataKey = try XCTUnwrap(enclaveKeyData("mtw_enclave_data"))
        let recordCount = try enclaveRecords().count
        XCTAssertGreaterThan(recordCount, 3)

        for stopAfter in 0...recordCount {
            try moveEnclaveRecordsToDefaultGroup()
            var moves = 0
            do {
                try WalletKeychainMigration.run(
                    stores: realStores,
                    accessGroup: destination,
                    client: .live,
                    defaults: defaults
                ) {
                    moves += 1
                    if moves == stopAfter { throw SimulatedTermination() }
                }
            } catch is SimulatedTermination {}

            // A partial move must not read as a fresh install, which would allow replacing the enclave.
            XCTAssertFalse(EnclaveManager.isLegacyMigrationAllowed())
            XCTAssertEqual(EnclaveManager.configuredAuthTypes(), [.passcode, .biometric])
            let hasSecrets = try await manager.hasStoredSecrets()
            XCTAssertTrue(hasSecrets)
            await manager.invalidateSessions()
            let restored = try await manager.authorize(authType: .passcode, isLong: true, passcode: "1234")
            let secret = try await manager.exportSecret(id: "wallet", token: try XCTUnwrap(restored).token)
            XCTAssertEqual(secret, "enclave test secret")
            XCTAssertEqual(try enclaveKeyData("mtw_enclave_data"), dataKey)
            XCTAssertEqual(try enclaveItems(account: "mtw_enclave_data").count, 1)
        }

        try WalletKeychainMigration.run(stores: realStores)
        XCTAssertEqual(Set(try enclaveRecords().map(\.accessGroup)), [destination])
    }

    func testReadingWithoutADataKeyCreatesNoReplacement() async throws {
        let session = try await manager.setupAuth(authType: .passcode, passcode: "1234", shortSessionLifetimeMs: EnclaveManager.defaultShortSessionLifetimeMs)
        try await manager.importSecret(id: "wallet", secret: "enclave test secret", token: session.token)
        HardwareKeyManager.deleteDataKey()

        XCTAssertThrowsError(try HardwareKeyManager.decrypt("anything")) { error in
            guard case EnclaveError.keychainError(errSecItemNotFound) = error else {
                return XCTFail("Expected a missing key, got \(error)")
            }
        }
        // Not a wrong passcode: nil would feed the attempt counter behind the offer to remove wallets.
        do {
            _ = try await manager.authorize(authType: .passcode, isLong: true, passcode: "1234")
            XCTFail("A missing key must not read as a wrong passcode")
        } catch EnclaveError.keychainError(errSecItemNotFound) {
            // Expected: the secrets stay in storage for a build that can still reach the key.
        }
        XCTAssertNil(try enclaveKeyData("mtw_enclave_data"))
        let hasSecrets = try await manager.hasStoredSecrets()
        XCTAssertTrue(hasSecrets)
    }

    // MARK: - Biometric key

    func testBiometricKeyThatNeedsAuthenticationStaysPendingAndUsable() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        addEnclaveKey("mtw_enclave_data", data: Data([4, 5, 6]))
        var client = WalletKeychainClient.live
        let live = client.update
        client.update = { query, attributes in
            query[kSecUseAuthenticationContext as String] == nil ? live(query, attributes) : errSecInteractionNotAllowed
        }

        for _ in 0..<2 {
            let report = try WalletKeychainMigration.run(
                stores: realStores, accessGroup: destination, client: client, defaults: defaults
            )
            XCTAssertEqual(report.state, .pendingBiometricKey)
            XCTAssertTrue(report.isBiometricKeyPending)
        }
        XCTAssertEqual(try enclaveItems(account: "mtw_enclave_data").map(\.accessGroup), [destination])
        XCTAssertNotEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).map(\.accessGroup), [destination])
        XCTAssertEqual(try HardwareKeyManager.loadBiometricKey(context: LAContext()), SymmetricKey(data: Data([1, 2, 3])))

        let context = LAContext()
        XCTAssertTrue(WalletKeychainMigration.finishBiometricKeyMove(
            context: context, accessGroup: destination, client: .live, defaults: defaults
        ))

        XCTAssertTrue(context.interactionNotAllowed, "Finishing the move must never prompt")
        XCTAssertEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).map(\.accessGroup), [destination])
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .complete)
        XCTAssertEqual(try HardwareKeyManager.loadBiometricKey(context: LAContext()), SymmetricKey(data: Data([1, 2, 3])))
    }

    func testNoBiometricKeyRefusalBlocksStartup() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        // "Not found" comes from a key that enrollment changes invalidated, which scans still list.
        for status in [errSecInteractionNotAllowed, errSecItemNotFound, errSecAuthFailed, errSecUserCanceled] {
            var client = WalletKeychainClient.live
            client.update = { _, _ in status }

            let report = try WalletKeychainMigration.run(
                stores: realStores, accessGroup: destination, client: client, defaults: defaults
            )

            XCTAssertEqual(report.state, .pendingBiometricKey, "status \(status)")
            XCTAssertEqual(report.unmovedItems, 0, "status \(status)")
        }
    }

    func testDeviceThatReadsNothingAboutTheBiometricKeyStartsAndMovesItAfterAuthentication() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        addEnclaveKey("mtw_enclave_data", data: Data([4, 5, 6]))
        let authenticatedContext = LAContext()
        let client = deviceClient(authenticatedContext: authenticatedContext)

        for _ in 0..<2 {
            let report = try WalletKeychainMigration.run(
                stores: realStores, accessGroup: destination, client: client, defaults: defaults
            )
            XCTAssertEqual(report.state, .pendingBiometricKey)
            XCTAssertEqual(report.unmovedItems, 0)
        }
        XCTAssertEqual(try enclaveItems(account: "mtw_enclave_data").map(\.accessGroup), [destination])
        XCTAssertNotEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).map(\.accessGroup), [destination])

        XCTAssertFalse(WalletKeychainMigration.finishBiometricKeyMove(
            context: LAContext(), accessGroup: destination, client: client, defaults: defaults
        ))
        XCTAssertNotEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).map(\.accessGroup), [destination])

        XCTAssertTrue(WalletKeychainMigration.finishBiometricKeyMove(
            context: authenticatedContext, accessGroup: destination, client: client, defaults: defaults
        ))
        XCTAssertEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).map(\.accessGroup), [destination])
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .complete)

        // In place the key still answers nothing, which a launch must not take for a key left to move
        let report = try WalletKeychainMigration.run(
            stores: realStores, accessGroup: destination, client: client, defaults: defaults
        )
        XCTAssertEqual(report.state, .complete)
        XCTAssertEqual(try HardwareKeyManager.loadBiometricKey(context: LAContext()), SymmetricKey(data: Data([1, 2, 3])))
    }

    func testBiometricKeyConflictSeenAfterAuthenticationIsReportedUntilItIsGone() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([7, 8, 9]), accessGroup: destination)
        let authenticatedContext = LAContext()
        let client = deviceClient(authenticatedContext: authenticatedContext)
        func launch() throws -> WalletKeychainMigrationReport.State {
            try WalletKeychainMigration.run(
                stores: realStores, accessGroup: destination, client: client, defaults: defaults
            ).state
        }
        func finishMove() -> Bool {
            WalletKeychainMigration.finishBiometricKeyMove(
                context: authenticatedContext, accessGroup: destination, client: client, defaults: defaults
            )
        }

        XCTAssertEqual(try launch(), .complete, "A launch reads nothing about either copy")

        XCTAssertFalse(finishMove())
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .conflict)
        XCTAssertEqual(try launch(), .conflict, "A launch that cannot read the key must not clear the conflict")
        XCTAssertEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).count, 2)

        let sourceGroup = try defaultAccessGroup()
        XCTAssertEqual(SecItemDelete([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WalletKeychain.enclaveKeysService,
            kSecAttrAccount as String: WalletKeychain.biometricKeyAccount,
            kSecAttrAccessGroup as String: sourceGroup,
        ] as CFDictionary), errSecSuccess)
        XCTAssertFalse(finishMove())
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .complete)
        XCTAssertEqual(try launch(), .complete)
    }

    func testBiometricKeyConflictSeenAtLaunchClearsOnceAuthenticationSeesOneCopy() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([7, 8, 9]), accessGroup: destination)

        let report = try WalletKeychainMigration.run(
            stores: realStores, accessGroup: destination, client: .live, defaults: defaults
        )
        XCTAssertEqual(report.state, .conflict)
        XCTAssertTrue(report.isBiometricKeyConflicting)
        XCTAssertEqual(report.conflictingItems, 0)

        XCTAssertEqual(SecItemDelete([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WalletKeychain.enclaveKeysService,
            kSecAttrAccount as String: WalletKeychain.biometricKeyAccount,
            kSecAttrAccessGroup as String: try defaultAccessGroup(),
        ] as CFDictionary), errSecSuccess)
        WalletKeychainMigration.finishBiometricKeyMove(
            context: LAContext(), accessGroup: destination, client: .live, defaults: defaults
        )
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .complete)
    }

    func testReportStoredWithoutLaterFieldsKeepsItsTotals() throws {
        let stored = Data(#"{"state":"complete","movedItems":7,"sourceGroups":["a"]}"#.utf8)

        let report = try JSONDecoder().decode(WalletKeychainMigrationReport.self, from: stored)

        XCTAssertEqual(report.movedItems, 7)
        XCTAssertEqual(report.sourceGroups, ["a"])
        XCTAssertTrue(report.conflictingKeys.isEmpty)
        XCTAssertFalse(report.isBiometricKeyConflicting)
    }

    func testFinishingTheBiometricKeyMoveAnnouncesAChangedReportOnce() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        let authenticatedContext = LAContext()
        let client = deviceClient(authenticatedContext: authenticatedContext)
        XCTAssertEqual(try WalletKeychainMigration.run(
            stores: realStores, accessGroup: destination, client: client, defaults: defaults
        ).state, .pendingBiometricKey)
        let announcements = OSAllocatedCounter()
        let observer = NotificationCenter.default.addObserver(
            forName: WalletKeychainMigration.reportDidChangeNotification, object: nil, queue: nil
        ) { _ in announcements.increment() }
        defer { NotificationCenter.default.removeObserver(observer) }

        for _ in 0..<2 {
            _ = WalletKeychainMigration.finishBiometricKeyMove(
                context: authenticatedContext, accessGroup: destination, client: client, defaults: defaults
            )
        }

        XCTAssertEqual(announcements.value, 1)
        XCTAssertEqual(WalletKeychainMigration.lastReport(in: defaults)?.state, .complete)
    }

    func testStoreHoldingOnlyTheBiometricKeyIsNotEmptyOnADevice() throws {
        let keysStore = WalletKeychainStore(selector: .service(WalletKeychain.enclaveKeysService))
        let client = deviceClient()
        XCTAssertTrue(try client.isEmpty(keysStore))

        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))

        XCTAssertEqual(try client.items(in: keysStore).count, 0)
        XCTAssertFalse(try client.isEmpty(keysStore))
    }

    func testBiometricProtectionSurvivesAMove() throws {
        var error: Unmanaged<CFError>?
        let accessControl = try XCTUnwrap(SecAccessControlCreateWithFlags(
            nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .biometryCurrentSet, &error
        ))
        let status = SecItemAdd([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WalletKeychain.enclaveKeysService,
            kSecAttrAccount as String: WalletKeychain.biometricKeyAccount,
            kSecValueData as String: Data([1, 2, 3]),
            kSecAttrAccessControl as String: accessControl,
        ] as CFDictionary, nil)
        try XCTSkipIf(status != errSecSuccess, "This simulator cannot create biometric items: \(status)")
        let original = try XCTUnwrap(enclaveItems(account: WalletKeychain.biometricKeyAccount).first)

        XCTAssertEqual(try WalletKeychainMigration.run(stores: realStores).state, .complete)

        let moved = try XCTUnwrap(enclaveItems(account: WalletKeychain.biometricKeyAccount).first)
        XCTAssertEqual(moved.accessGroup, destination)
        XCTAssertEqual(moved.attributes[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
        XCTAssertTrue(moved.preservesProtection(of: original))
    }

    func testEnablingBiometricsDoesNotReplaceAKeyStillInAnotherGroup() throws {
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        let before = try enclaveItems(account: WalletKeychain.biometricKeyAccount)

        try HardwareKeyManager.ensureBiometricKey()

        let after = try enclaveItems(account: WalletKeychain.biometricKeyAccount)
        XCTAssertEqual(after.count, 1)
        XCTAssertEqual(after.map(\.accessGroup), before.map(\.accessGroup))
        XCTAssertEqual(try HardwareKeyManager.loadBiometricKey(context: LAContext()), SymmetricKey(data: Data([1, 2, 3])))
    }

    func testPrepareForOldPreviewPreservesAccountsAndUnlocksAcrossBothUpgrades() async throws {
        let oldGroup = try defaultAccessGroup()
        let accounts = #"{"6-mainnet":{"type":"ledger"}}"#
        addRealRecord("accounts", data: Data(accounts.utf8))
        addRealRecord("currentAccountId", data: Data(#""6-mainnet""#.utf8))
        let session = try await manager.setupAuth(authType: .passcode, passcode: "1234", shortSessionLifetimeMs: EnclaveManager.defaultShortSessionLifetimeMs)
        try await manager.importSecret(id: "wallet", secret: "test wallet secret", token: session.token)
        try moveEnclaveRecordsToDefaultGroup()
        let key = try XCTUnwrap(enclaveKeyData("mtw_enclave_data"))
        XCTAssertEqual(try WalletKeychainMigration.run(stores: realStores).state, .complete)

        try WalletKeychainMigration.moveBackForTesting(
            stores: realStores, from: destination, to: oldGroup, context: LAContext(),
            isResuming: false, client: .live, beforeMoving: {}
        )
        for store in realStores {
            XCTAssertTrue(try WalletKeychainClient.live.isEmpty(store, in: destination))
        }
        XCTAssertEqual(try CapacitorKeychainStorageProvider(serviceName: WalletKeychain.sdkRecordsService, accessGroup: nil).load(key: "accounts"), accounts)
        await manager.invalidateSessions()
        let unlocked = try await manager.authorize(authType: .passcode, isLong: true, passcode: "1234")
        let secret = try await manager.exportSecret(id: "wallet", token: try XCTUnwrap(unlocked).token)
        XCTAssertEqual(secret, "test wallet secret")
        XCTAssertEqual(try enclaveKeyData("mtw_enclave_data"), key)
        XCTAssertEqual(try WalletKeychainMigration.run(stores: realStores).state, .complete)
        XCTAssertEqual(try CapacitorKeychainStorageProvider().load(key: "currentAccountId"), #""6-mainnet""#)
    }

    func testPrepareForOldPreviewRefusesPopulatedTargetAndBiometricRefusalBeforeMoving() throws {
        let oldGroup = try defaultAccessGroup()
        addRealRecord("accounts", data: Data("older".utf8))
        addRecord("accounts", data: Data("current".utf8), group: destination, service: WalletKeychain.sdkRecordsService)
        func prepare(client: WalletKeychainClient = .live, isResuming: Bool = false) throws {
            try WalletKeychainMigration.moveBackForTesting(
                stores: realStores, from: destination, to: oldGroup, context: LAContext(),
                isResuming: isResuming, client: client, beforeMoving: {}
            )
        }
        XCTAssertThrowsError(try prepare())
        XCTAssertThrowsError(try prepare(isResuming: true))
        XCTAssertEqual(try CapacitorKeychainStorageProvider().load(key: "accounts"), "current")
        let oldProvider = CapacitorKeychainStorageProvider(serviceName: WalletKeychain.sdkRecordsService, accessGroup: oldGroup)
        XCTAssertEqual(try oldProvider.load(key: "accounts"), "older")

        let query = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: WalletKeychain.sdkRecordsService,
                     kSecAttrAccessGroup as String: oldGroup] as [String: Any]
        XCTAssertEqual(SecItemDelete(query as CFDictionary), errSecSuccess)
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([42]), accessGroup: destination)
        XCTAssertThrowsError(try prepare(client: deviceClient()))
        XCTAssertTrue(try WalletKeychainClient.live.isEmpty(realStores[0], in: oldGroup))

        let context = LAContext()
        try WalletKeychainMigration.moveBackForTesting(
            stores: realStores, from: destination, to: oldGroup, context: context,
            isResuming: false, client: deviceClient(authenticatedContext: context), beforeMoving: {}
        )
        XCTAssertEqual(try enclaveItems(account: WalletKeychain.biometricKeyAccount).map(\.accessGroup), [oldGroup])
    }

    func testPrepareForOldPreviewResumesAfterAnInterruptedMove() throws {
        let oldGroup = try defaultAccessGroup()
        let storage = CapacitorKeychainStorageProvider()
        try storage.store(key: "accounts", value: "wallets")
        try storage.store(key: "currentAccountId", value: "6-mainnet")
        var client = WalletKeychainClient.live
        let update = client.update
        var count = 0
        client.update = { query, attributes in
            count += 1
            return count == 2 ? errSecNotAvailable : update(query, attributes)
        }
        XCTAssertThrowsError(try WalletKeychainMigration.moveBackForTesting(
            stores: realStores, from: destination, to: oldGroup, context: LAContext(),
            isResuming: false, client: client, beforeMoving: {}
        ))
        XCTAssertFalse(try WalletKeychainClient.live.isEmpty(realStores[0], in: oldGroup))
        try WalletKeychainMigration.moveBackForTesting(
            stores: realStores, from: destination, to: oldGroup, context: LAContext(),
            isResuming: true, client: .live, beforeMoving: {}
        )
        let items = try WalletKeychainClient.live.items(in: realStores[0])
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(Set(items.map(\.accessGroup)), [oldGroup])
    }

    // MARK: - Wallet removal

    func testRemovingWalletsClearsEveryGroupAndSparesOtherItems() async throws {
        let session = try await manager.setupAuth(authType: .passcode, passcode: "1234", shortSessionLifetimeMs: EnclaveManager.defaultShortSessionLifetimeMs)
        try await manager.importSecret(id: "wallet", secret: "enclave test secret", token: session.token)
        let realProvider = CapacitorKeychainStorageProvider()
        try realProvider.store(key: "accounts", value: "in destination")
        addRealRecord("mnemonicsEncrypted", data: Data("in source".utf8))
        addRealRecord("accounts", data: Data("stale source copy".utf8))
        addEnclaveKey(WalletKeychain.biometricKeyAccount, data: Data([1, 2, 3]))
        addRealCredential(username: "HistoricalName", password: "1234")
        addRecord("unrelated", data: Data("spared".utf8), group: destination)

        try KeychainHelper.deleteAllWallets()

        for store in realStores {
            XCTAssertEqual(try WalletKeychainClient.live.items(in: store).count, 0)
        }
        XCTAssertNil(try realProvider.load(key: "accounts"))
        XCTAssertNil(try KeychainHelper.loadAccounts())
        XCTAssertNil(try KeychainHelper.loadBiometricPasscode())
        XCTAssertTrue(EnclaveManager.isLegacyMigrationAllowed())
        XCTAssertTrue(EnclaveManager.configuredAuthTypes().isEmpty)
        XCTAssertEqual(try recordData("unrelated", in: destination), Data("spared".utf8))
    }

    func testResettingWalletsKeepsOnlyWhatTheNextAgentIdentityTakesThePushTokenOverBy() async throws {
        let session = try await manager.setupAuth(authType: .passcode, passcode: "1234", shortSessionLifetimeMs: EnclaveManager.defaultShortSessionLifetimeMs)
        try await manager.importSecret(id: "wallet", secret: "enclave test secret", token: session.token)
        let realProvider = CapacitorKeychainStorageProvider()
        let pushToken = #"{"platform":"ios","token":"device-token"}"#
        try realProvider.store(key: "agentV2SupportPushToken", value: pushToken)
        try realProvider.store(key: "agentV2SupportPushRegisteredToken", value: #""device-token""#)
        for key in ["accounts", "agentV2DeviceIdentity", "agentV2SupportPushConfirmedToken"] {
            try realProvider.store(key: key, value: "forgotten")
        }
        addRealRecord("accounts", data: Data("stale source copy".utf8))
        addRealRecord("mnemonicsEncrypted", data: Data("in source".utf8))
        addRealCredential(username: "HistoricalName", password: "1234")

        try KeychainHelper.resetWallets()

        let remaining = try realStores.flatMap { try WalletKeychainClient.live.items(in: $0) }
        XCTAssertEqual(remaining.count, 2)
        XCTAssertEqual(Set(try realProvider.listKeys()), ["agentV2SupportPushToken", "agentV2SupportPushRegisteredToken"])
        XCTAssertEqual(try realProvider.load(key: "agentV2SupportPushToken"), pushToken)
        XCTAssertEqual(try realProvider.load(key: "agentV2SupportPushRegisteredToken"), #""device-token""#)
    }

    // MARK: - Helpers

    private struct SimulatedTermination: Error {}

    private var realStores: [WalletKeychainStore] {
        WalletKeychainStore.all(credentialsServer: NATIVE_BIOMETRICS_SERVER)
    }

    private func provider() -> CapacitorKeychainStorageProvider {
        CapacitorKeychainStorageProvider(serviceName: service, accessGroup: destination)
    }

    /// Answers like a device, which reads and changes nothing about the biometric key without an
    /// authenticated context. A simulator stores the key without that constraint.
    private func deviceClient(authenticatedContext: LAContext? = nil) -> WalletKeychainClient {
        let live = WalletKeychainClient.live

        func isAuthenticated(_ query: [String: Any]) -> Bool {
            guard let authenticatedContext else {
                return false
            }
            return query[kSecUseAuthenticationContext as String] as? LAContext === authenticatedContext
        }

        func matchesBiometricKey(_ query: [String: Any]) -> Bool {
            let account = query[kSecAttrAccount as String] as? String
            guard query[kSecAttrService as String] as? String == WalletKeychain.enclaveKeysService,
                  account == nil || account == WalletKeychain.biometricKeyAccount else {
                return false
            }
            var probe: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: WalletKeychain.enclaveKeysService,
                kSecAttrAccount as String: WalletKeychain.biometricKeyAccount,
                kSecReturnAttributes as String: true,
            ]
            probe[kSecAttrAccessGroup as String] = query[kSecAttrAccessGroup as String] as? String
            return live.copyMatching(probe).status == errSecSuccess
        }

        var client = live
        client.copyMatching = { query in
            guard !isAuthenticated(query), matchesBiometricKey(query) else {
                return live.copyMatching(query)
            }
            guard query[kSecUseAuthenticationUI as String] as? String == kSecUseAuthenticationUISkip as String else {
                return (errSecInteractionNotAllowed, nil)
            }
            let rows = (live.copyMatching(query).result as? [[String: Any]] ?? []).filter { row in
                row[kSecAttrAccount as String] as? String != WalletKeychain.biometricKeyAccount
            }
            guard !rows.isEmpty else {
                return (errSecItemNotFound, nil)
            }
            return (errSecSuccess, rows as CFArray)
        }
        client.update = { query, attributes in
            query[kSecUseAuthenticationContext as String] == nil || isAuthenticated(query)
                ? live.update(query, attributes)
                : errSecInteractionNotAllowed
        }
        return client
    }

    @discardableResult
    private func migrate(
        accessGroup: String? = nil,
        client: WalletKeychainClient = .live,
        afterItem: (() throws -> Void)? = nil
    ) throws -> WalletKeychainMigrationReport {
        try WalletKeychainMigration.run(
            stores: stores,
            accessGroup: accessGroup ?? destination,
            client: client,
            defaults: defaults,
            afterItem: afterItem
        )
    }

    private func allItems() throws -> [WalletKeychainItem] {
        try stores.flatMap { try WalletKeychainClient.live.items(in: $0) }
    }

    private func enclaveRecords() throws -> [WalletKeychainItem] {
        try realStores
            .filter { $0.selector != .service(WalletKeychain.sdkRecordsService) }
            .flatMap { try WalletKeychainClient.live.items(in: $0) }
    }

    private func enclaveItems(account: String) throws -> [WalletKeychainItem] {
        try enclaveRecords().filter { $0.identity.account == Data(account.utf8) }
    }

    private func enclaveKeyData(_ account: String) throws -> Data? {
        let (status, result) = WalletKeychain.copyMatching([
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WalletKeychain.enclaveKeysService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
        ])
        if status == errSecItemNotFound { return nil }
        XCTAssertEqual(status, errSecSuccess)
        return result as? Data
    }

    /// Recreates the upgrade starting point by putting enclave records where a pre-migration build wrote them.
    private func moveEnclaveRecordsToDefaultGroup() throws {
        let defaultGroup = try defaultAccessGroup()
        for item in try enclaveRecords() where item.accessGroup != defaultGroup {
            XCTAssertEqual(
                SecItemUpdate(item.referenceQuery as CFDictionary, [kSecAttrAccessGroup as String: defaultGroup] as CFDictionary),
                errSecSuccess
            )
        }
    }

    private func defaultAccessGroup() throws -> String {
        let account = "default-group-probe"
        let query = genericQuery().merging([kSecAttrAccount as String: account]) { _, new in new }
        XCTAssertEqual(SecItemAdd(query.merging([kSecValueData as String: Data([0])]) { _, new in new } as CFDictionary, nil), errSecSuccess)
        defer { SecItemDelete(query as CFDictionary) }
        var result: CFTypeRef?
        XCTAssertEqual(SecItemCopyMatching(query.merging([kSecReturnAttributes as String: true]) { _, new in new } as CFDictionary, &result), errSecSuccess)
        return try XCTUnwrap((result as? [String: Any])?[kSecAttrAccessGroup as String] as? String)
    }

    private func genericQuery(returnsAttributes: Bool = false) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
        ]
        if returnsAttributes {
            query[kSecReturnAttributes as String] = true
        }
        return query
    }

    private func internetQuery() -> [String: Any] {
        [kSecClass as String: kSecClassInternetPassword, kSecAttrServer as String: server]
    }

    /// Writes an SDK record the way the Capacitor plugin did: `Data` account and generic attributes.
    private func addRecord(
        _ key: String,
        data: Data,
        accessible: CFString = kSecAttrAccessibleAfterFirstUnlock,
        group: String? = nil,
        service recordService: String? = nil,
        generic: Data? = nil
    ) {
        var item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: recordService ?? service,
            kSecAttrAccount as String: Data(key.utf8),
            kSecAttrGeneric as String: generic ?? Data(key.utf8),
            kSecAttrSynchronizable as String: false,
            kSecValueData as String: data,
            kSecAttrAccessible as String: accessible,
        ]
        item[kSecAttrAccessGroup as String] = group
        XCTAssertEqual(SecItemAdd(item as CFDictionary, nil), errSecSuccess, key)
    }

    private func addRealRecord(_ key: String, data: Data) {
        addRecord(key, data: data, service: WalletKeychain.sdkRecordsService)
    }

    private func addGeneric(account: String, data: Data, accessible: CFString) {
        XCTAssertEqual(SecItemAdd(genericQuery().merging([
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessible as String: accessible,
        ]) { _, new in new } as CFDictionary, nil), errSecSuccess, account)
    }

    private func addEnclaveKey(_ account: String, data: Data, accessGroup: String? = nil) {
        var attributes: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: WalletKeychain.enclaveKeysService,
            kSecAttrAccount as String: account,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,
        ]
        attributes[kSecAttrAccessGroup as String] = accessGroup
        XCTAssertEqual(SecItemAdd(attributes as CFDictionary, nil), errSecSuccess, account)
    }

    private func addCredential(username: String) {
        XCTAssertEqual(SecItemAdd(internetQuery().merging([
            kSecAttrAccount as String: username,
            kSecValueData as String: Data("1234".utf8),
        ]) { _, new in new } as CFDictionary, nil), errSecSuccess, username)
    }

    private func addRealCredential(username: String, password: String) {
        XCTAssertEqual(SecItemAdd([
            kSecClass as String: kSecClassInternetPassword,
            kSecAttrServer as String: NATIVE_BIOMETRICS_SERVER,
            kSecAttrAccount as String: username,
            kSecValueData as String: Data(password.utf8),
        ] as CFDictionary, nil), errSecSuccess, username)
    }

    private func recordData(_ key: String, in group: String?) throws -> Data? {
        var query = genericQuery().merging([
            kSecAttrAccount as String: Data(key.utf8),
            kSecReturnData as String: true,
        ]) { _, new in new }
        query[kSecAttrAccessGroup as String] = group
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        XCTAssertEqual(status, errSecSuccess)
        return result as? Data
    }

    private func accessible(account: Any) throws -> String? {
        let query = genericQuery().merging([
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: destination,
            kSecReturnAttributes as String: true,
        ]) { _, new in new }
        var result: CFTypeRef?
        XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &result), errSecSuccess)
        return (result as? [String: Any])?[kSecAttrAccessible as String] as? String
    }
}

private final class OSAllocatedFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var isSet = false

    var value: Bool { lock.withLock { isSet } }

    func set() { lock.withLock { isSet = true } }
}

private final class OSAllocatedCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var count = 0

    var value: Int { lock.withLock { count } }

    func increment() { lock.withLock { count += 1 } }
}
