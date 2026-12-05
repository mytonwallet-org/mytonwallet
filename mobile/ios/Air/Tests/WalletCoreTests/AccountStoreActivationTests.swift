import Foundation
import GRDB
import Testing
import WalletContext
@testable import WalletCore

@Suite("Account Store Activation")
struct AccountStoreActivationTests {
    @Test(arguments: [ApiMfaRecoveryState.Phase.inProgress, .readyToFinish])
    func cachedRecoverySurvivesRelaunchAndAcceptsCancellation(phase: ApiMfaRecoveryState.Phase) async throws {
        let db = try makeDatabase()
        let account = MAccount(
            id: "recovery-mainnet", title: "Recovery", type: .mnemonic,
            byChain: [.ton: AccountChain(address: "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")]
        )
        try await db.write { try account.insert($0) }
        func update(_ recovery: String) throws -> ApiUpdate.UpdateAccount {
            try JSONDecoder().decode(ApiUpdate.UpdateAccount.self, from: Data(
                "{\"type\":\"updateAccount\",\"accountId\":\"recovery-mainnet\",\"chain\":\"ton\",\"mfaRecovery\":\(recovery)}".utf8
            ))
        }
        let first = _AccountStore(db: db)
        _ = try await first.accountForActivation(accountId: account.id)
        await first.handleUpdateAccount(update: try update(
            "{\"phase\":\"\(phase.rawValue)\",\"blockedUntil\":4000000000}"
        ))

        let reopened = _AccountStore(db: db)
        let cached = try await reopened.accountForActivation(accountId: account.id)
        #expect(cached.getChainInfo(chain: .ton)?.mfaRecovery?.isRunning == true)
        #expect(!cached.supportsSend)

        await reopened.handleUpdateAccount(update: try update(
            "{\"phase\":\"cooldown\",\"blockedUntil\":4000000000}"
        ))
        #expect(reopened.accountsById[account.id]?.supportsSend == true)
        let restarted = try await _AccountStore(db: db).accountForActivation(accountId: account.id)
        #expect(restarted.getChainInfo(chain: .ton)?.mfaRecovery?.phase == .cooldown)
        #expect(restarted.getChainInfo(chain: .ton)?.mfaRecovery?.isRunning == false)
        #expect(restarted.supportsSend)
    }

    @Test(arguments: [ApiMfaRecoveryState.Phase.inProgress, .removed])
    func recoveryReadUpdatesHomeCapabilitiesAndSecurityState(phase: ApiMfaRecoveryState.Phase) async throws {
        let db = try makeDatabase()
        var chain = AccountChain(address: "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")
        chain.mfa = AccountMfa(address: "test-extension")
        let account = MAccount(id: "1-mainnet", title: "Recovery", type: .mnemonic, byChain: [.ton: chain])
        try await db.write { try account.insert($0) }
        let store = _AccountStore(db: db)
        _ = try await store.accountForActivation(accountId: account.id)
        let recovery = try JSONDecoder().decode(ApiMfaRecoveryState.self, from: Data(
            "{\"phase\":\"\(phase.rawValue)\",\"blockedUntil\":4000000000}".utf8
        ))

        try await store.updateMfaRecovery(accountId: account.id, recovery: recovery)

        let updated = try #require(store.accountsById[account.id])
        #expect(updated.supportsSend == (phase == .removed))
        #expect((updated.getChainInfo(chain: .ton)?.mfa == nil) == (phase == .removed))
        let restored = try await _AccountStore(db: db).accountForActivation(accountId: account.id)
        #expect(restored.getChainInfo(chain: .ton)?.mfaRecovery == recovery)
        #expect(restored.getChainInfo(chain: .ton)?.mfa == updated.getChainInfo(chain: .ton)?.mfa)
    }

    @Test
    func `saved view wallet can activate before database observation arrives`() async throws {
        let db = try makeDatabase()
        let store = _AccountStore(db: db)
        let account = viewAccount(id: "1-mainnet")
        try await db.write { db in
            try account.insert(db)
        }
        #expect(store.accountsById[account.id] == nil)

        let resolved = try await store.accountForActivation(accountId: account.id)

        #expect(resolved == account)
        #expect(store.accountsById[account.id] == account)
        #expect(Array(store.orderedAccountIds) == [account.id])
        #expect(store.orderedAccounts == [account])
        let persistedOrder = try await db.read { db in
            try MOrderedAccountIds.fetchOne(db, key: SINGLETON_TABLE_ROW_ID)?.orderedAccountIds
        }
        #expect(persistedOrder == [account.id])
    }

    @Test
    func `resolving another saved wallet preserves custom order without duplicates`() async throws {
        let db = try makeDatabase()
        let store = _AccountStore(db: db)
        let first = viewAccount(id: "1-mainnet")
        let second = viewAccount(id: "2-mainnet")
        let third = viewAccount(id: "3-mainnet")
        try await db.write { db in
            try first.insert(db)
            try second.insert(db)
            try third.insert(db)
        }

        _ = try await store.accountForActivation(accountId: first.id)
        _ = try await store.accountForActivation(accountId: second.id)
        store.reorderAccounts(newOrderHint: [second.id, first.id])
        _ = try await store.accountForActivation(accountId: third.id)
        _ = try await store.accountForActivation(accountId: second.id)

        #expect(store.accountsById == [first.id: first, second.id: second, third.id: third])
        #expect(store.orderedAccounts == [second, first, third])
        let persistedOrder = try await db.read { db in
            try MOrderedAccountIds.fetchOne(db, key: SINGLETON_TABLE_ROW_ID)?.orderedAccountIds
        }
        #expect(persistedOrder == [second.id, first.id, third.id])
    }

    @Test
    func `temporary view wallet stays outside the saved wallet order`() async throws {
        let db = try makeDatabase()
        let store = _AccountStore(db: db)
        let saved = viewAccount(id: "1-mainnet")
        let temporaryAccount = viewAccount(id: "2-mainnet", isTemporary: true)
        try await db.write { db in
            try saved.insert(db)
            try temporaryAccount.insert(db)
        }
        _ = try await store.accountForActivation(accountId: saved.id)

        let resolved = try await store.accountForActivation(accountId: temporaryAccount.id)

        #expect(resolved == temporaryAccount)
        #expect(store.accountsById[temporaryAccount.id] == temporaryAccount)
        #expect(store.orderedAccounts == [saved])
        let persistedOrder = try await db.read { db in
            try MOrderedAccountIds.fetchOne(db, key: SINGLETON_TABLE_ROW_ID)?.orderedAccountIds
        }
        #expect(persistedOrder == [saved.id])
    }

    @Test
    func `cached wallet activation does not need a database read`() async throws {
        let db = try makeDatabase()
        let store = _AccountStore(db: db)
        let account = viewAccount(id: "1-mainnet")
        try await db.write { db in
            try account.insert(db)
        }
        _ = try await store.accountForActivation(accountId: account.id)
        try db.close()

        let resolved = try await store.accountForActivation(accountId: account.id)

        #expect(resolved == account)
    }

    @Test
    func `unknown wallet still fails activation without changing the store`() async throws {
        let db = try makeDatabase()
        let store = _AccountStore(db: db)

        await #expect(throws: SdkError.self) {
            try await store.activateAccount(accountId: "missing-mainnet")
        }

        #expect(store.accountsById.isEmpty)
        #expect(store.orderedAccountIds.isEmpty)
        #expect(store.accountId == nil)
        let persistedAccountId = try await db.read { db in
            try String.fetchOne(db, sql: "SELECT current_account_id FROM common")
        }
        #expect(persistedAccountId == nil)
    }
}

private func makeDatabase() throws -> DatabaseQueue {
    let db = try DatabaseQueue()
    try makeMigrator().migrate(db)
    return db
}

private func viewAccount(id: String, isTemporary: Bool? = nil) -> MAccount {
    MAccount(
        id: id,
        title: "wolf.t.me",
        type: .view,
        byChain: [.ton: AccountChain(address: "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")],
        isTemporary: isTemporary
    )
}
