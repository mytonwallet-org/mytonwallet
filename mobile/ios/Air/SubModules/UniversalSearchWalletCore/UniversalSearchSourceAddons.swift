import Foundation
import UniversalSearchCore
import WalletContext

public struct UniversalSearchSourceAddon: Sendable {
    public let makeSources: @Sendable () -> [any UniversalSearchSource]
    public let makeQuerySources: @Sendable () -> [any UniversalSearchQuerySource]
    /// The sources that read the config, which index again when it changes
    public let configSourceIDs: [SearchSourceID]

    public init(
        makeSources: @escaping @Sendable () -> [any UniversalSearchSource],
        makeQuerySources: @escaping @Sendable () -> [any UniversalSearchQuerySource],
        configSourceIDs: [SearchSourceID]
    ) {
        self.makeSources = makeSources
        self.makeQuerySources = makeQuerySources
        self.configSourceIDs = configSourceIDs
    }
}

public enum UniversalSearchSourceAddons {
    public static let hooks = AddonHooks<UniversalSearchSourceAddon>()
}
