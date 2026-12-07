import NativeEnclave

enum EnclaveSecretReplication {
    /// The SDK keeps an account as soon as it is added, so a grant that is already dead (revoked by
    /// an app lock, or a lapsed one-shot) is refused before that write, not by the secret import after it.
    /// Reading the grant here also restarts its deadline, so it cannot lapse between the two.
    static func addAccounts<Result>(
        ensureGrant: () async throws -> Void,
        add: () async throws -> Result
    ) async throws -> Result {
        try await ensureGrant()
        return try await add()
    }

    static func importSecret(
        accountIds: [String],
        importPrimary: (String) async throws -> Void,
        duplicate: (String, String) async throws -> Void,
        existingIds: (Set<String>) async throws -> Set<String>
    ) async throws {
        let expectedIds = Set(accountIds)
        guard let primaryId = accountIds.first,
              expectedIds.count == accountIds.count else {
            throw EnclaveError.malformedEncryptedPayload
        }

        try await importPrimary(primaryId)
        for accountId in accountIds.dropFirst() {
            try await duplicate(primaryId, accountId)
        }
        try await verify(expectedIds: expectedIds, existingIds: existingIds)
    }

    static func duplicateSecret(
        from sourceId: String,
        to targetIds: [String],
        duplicate: (String, String) async throws -> Void,
        existingIds: (Set<String>) async throws -> Set<String>
    ) async throws {
        let expectedIds = Set(targetIds)
        guard expectedIds.count == targetIds.count,
              !expectedIds.contains(sourceId) else {
            throw EnclaveError.malformedEncryptedPayload
        }

        for targetId in targetIds {
            try await duplicate(sourceId, targetId)
        }
        try await verify(expectedIds: expectedIds, existingIds: existingIds)
    }

    private static func verify(
        expectedIds: Set<String>,
        existingIds: (Set<String>) async throws -> Set<String>
    ) async throws {
        guard try await existingIds(expectedIds) == expectedIds else {
            throw EnclaveError.malformedEncryptedPayload
        }
    }
}
