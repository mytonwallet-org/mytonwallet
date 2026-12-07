import Foundation
import GRDB
import WalletContext

public struct MAccountAssetsAndActivityData: Equatable, Hashable, Codable, Sendable, FetchableRecord, PersistableRecord {
    public let accountId: String
    public var alwaysHiddenItemIds: [String]
    public var importedTokenIds: [String]
    public var pinnedItemIds: [String]?
    public var didAutoPinStaking: Bool
    public var ownedMtwCardAddresses: [String]
    public var chainDisplayConfiguration: MChainDisplayConfiguration?

    public init(
        accountId: String,
        alwaysHiddenItemIds: [String],
        importedTokenIds: [String],
        pinnedItemIds: [String]?,
        didAutoPinStaking: Bool,
        ownedMtwCardAddresses: [String] = [],
        chainDisplayConfiguration: MChainDisplayConfiguration? = nil
    ) {
        self.accountId = accountId
        self.alwaysHiddenItemIds = alwaysHiddenItemIds
        self.importedTokenIds = importedTokenIds
        self.pinnedItemIds = pinnedItemIds
        self.didAutoPinStaking = didAutoPinStaking
        self.ownedMtwCardAddresses = ownedMtwCardAddresses
        self.chainDisplayConfiguration = chainDisplayConfiguration
    }

    public init(
        accountId: String,
        data: MAssetsAndActivityData,
        didAutoPinStaking: Bool = false,
        ownedMtwCardAddresses: [String] = []
    ) {
        let dict = data.toDictionary
        self.init(
            accountId: accountId,
            alwaysHiddenItemIds: dict["alwaysHiddenItemIds"] as? [String] ?? [],
            importedTokenIds: dict["importedTokenIds"] as? [String] ?? [],
            pinnedItemIds: dict["pinnedItemIds"] as? [String],
            didAutoPinStaking: didAutoPinStaking,
            ownedMtwCardAddresses: ownedMtwCardAddresses,
            chainDisplayConfiguration: dict["chainDisplayConfiguration"] as? MChainDisplayConfiguration
        )
    }

    public static let databaseTableName: String = "account_assets_and_activity_data"
}

extension MAccountAssetsAndActivityData {
    public var data: MAssetsAndActivityData {
        var dict: [String: Any] = [
            "alwaysHiddenItemIds": alwaysHiddenItemIds,
            "importedTokenIds": importedTokenIds,
        ]
        if let pinnedItemIds {
            dict["pinnedItemIds"] = pinnedItemIds
        }
        if let chainDisplayConfiguration {
            dict["chainDisplayConfiguration"] = chainDisplayConfiguration
        }
        return MAssetsAndActivityData(dictionary: dict)
    }

    public var hasData: Bool {
        !alwaysHiddenItemIds.isEmpty
            || !importedTokenIds.isEmpty
            || (pinnedItemIds?.isEmpty == false)
            || !ownedMtwCardAddresses.isEmpty
            || chainDisplayConfiguration != nil
    }
}
