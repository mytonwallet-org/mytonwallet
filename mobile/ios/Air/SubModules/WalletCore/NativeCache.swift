import Foundation
import GRDB
import Kingfisher
import WalletContext

extension WalletCoreData {
    @MainActor public static func configureImageCache() {
        // Decoded images share the app's memory with view caches and Metal resources.
        ImageCache.default.memoryStorage.config.totalCostLimit = min(128 * 1024 * 1024, Int(ProcessInfo.processInfo.physicalMemory / 32))
        ImageCache.default.diskStorage.config.sizeLimit = 512 * 1024 * 1024
    }

    static func discardLegacyTokenCaches(db: any DatabaseWriter) async throws {
        let defaults = UserDefaults.standard
        let didMigrate = try await db.write { db in
            try db.execute(sql: "INSERT OR IGNORE INTO one_time_migrations (id, executedAt) VALUES ('discardSlugTokenCaches', CURRENT_TIMESTAMP)")
            guard db.changesCount > 0 else { return false }
            try preserveLegacyTokenPreferences(db)
            try db.execute(sql: "DELETE FROM account_activities")
            try db.execute(sql: "DELETE FROM account_balances")
            try db.execute(sql: "DELETE FROM account_staking")
            return true
        }
        guard didMigrate || !defaults.bool(forKey: "didDiscardSlugCaches") else { return }
        for key in ["cache.tokens", "cache.swapAssets", "tokenIdentityMigration.completed", "tokenIdentityMigration.aliases", "tokenIdentityMigration.pending"] {
            defaults.removeObject(forKey: key)
        }
        let directory = URL.cachesDirectory.appending(component: "air")
        let spotlightDirectory = appGroupContainerUrl ?? URL.applicationSupportDirectory
        let files = [
            directory.appending(component: "token-details-cache.json"),
            directory.appending(component: "price-history-cache.json"),
            URL.applicationSupportDirectory.appending(components: "air", "market-assets.json"),
            spotlightDirectory.appending(component: "token-spotlight-v1.json"),
            appGroupContainerUrl?.appending(component: "cache.json"),
        ]
        var didRemoveFiles = true
        for file in files.compactMap({ $0 }) {
            do {
                try FileManager.default.removeItem(at: file)
            } catch CocoaError.fileNoSuchFile {
                continue
            } catch {
                didRemoveFiles = false
                Log("NativeCache").error("failed to discard \(file.lastPathComponent, .public): \(error, .public)")
            }
        }
        defaults.set(didRemoveFiles, forKey: "didDiscardSlugCaches")
    }

    /// Clears native downloaded data only. Account settings, credentials, SDK storage and dapp sessions are preserved.
    @MainActor public static func clearCaches() async throws {
        try await ActivityStore.clearCache()
        await TokenStore.clearCache()
        try await NftStore.clearCache()
        await PerpsStore.shared.clearCache()
        await WalletCoreAddons.clearCaches()
        ImageDownloader.default.cancelAll()
        await ImageCache.default.clearCache()
    }
}
