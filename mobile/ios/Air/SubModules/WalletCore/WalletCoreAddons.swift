import Foundation
import WalletContext

/// What an add-on adds to the wallet core: its caches, the SDK updates it reads and how it names activity rows
public protocol WalletCoreAddon: Sendable {
    func restoreCaches(accountIds: Set<String>) async
    func clearCaches() async
    /// The app locked; sessions that sign must end
    func appDidLock() async
    /// Decodes an SDK update of a type the core doesn't know. False leaves it unknown.
    func handleUpdate(type: String, object: [String: Any]) -> Bool
    func displayTitle(for activity: ApiActivity) -> ApiTransactionTypeTitles?
    func avatarContent(for activity: ApiActivity) -> AvatarContent?
}

public extension WalletCoreAddon {
    func restoreCaches(accountIds: Set<String>) async {}
    func clearCaches() async {}
    func appDidLock() async {}
    func handleUpdate(type: String, object: [String: Any]) -> Bool { false }
    func displayTitle(for activity: ApiActivity) -> ApiTransactionTypeTitles? { nil }
    func avatarContent(for activity: ApiActivity) -> AvatarContent? { nil }
}

public enum WalletCoreAddons {
    public static let hooks = AddonHooks<any WalletCoreAddon>()

    static func restoreCaches(accountIds: Set<String>) async {
        await withTaskGroup(of: Void.self) { group in
            for addon in hooks.all {
                group.addTask { await addon.restoreCaches(accountIds: accountIds) }
            }
        }
    }

    static func clearCaches() async {
        for addon in hooks.all { await addon.clearCaches() }
    }

    public static func appDidLock() async {
        for addon in hooks.all { await addon.appDidLock() }
    }

    static func handleUpdate(type: String, object: [String: Any]) -> Bool {
        hooks.all.contains { $0.handleUpdate(type: type, object: object) }
    }
}
