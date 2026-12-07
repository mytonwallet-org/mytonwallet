import Foundation
import UniversalSearchCore
import UniversalSearchWalletCore
import WalletContext

/// How an add-on's items read in universal search, in a section of their own
public struct UniversalSearchPresentationAddon: Sendable {
    /// Matches `WalletCoreSearchAttributeKey.addonID` of the add-on's documents
    public let addonID: String
    public let sectionTitle: @MainActor @Sendable () -> String
    public let resolve: @MainActor @Sendable (SearchDocument, UniversalSearchContext) -> UniversalSearchResolvedResult?
    /// The items that lead the section; the rest follow them
    public let leadsSection: @Sendable (SearchDocument) -> Bool
    public let makeSectionFooter: @MainActor @Sendable (String) -> UniversalSearchResolvedResult?
    /// Index again when what the sources read changes; the token the closure returns keeps the observation
    public let observeSources: @MainActor @Sendable (@escaping @MainActor ([SearchSourceID]) -> Void) -> AnyObject?

    public init(
        addonID: String,
        sectionTitle: @escaping @MainActor @Sendable () -> String,
        resolve: @escaping @MainActor @Sendable (SearchDocument, UniversalSearchContext) -> UniversalSearchResolvedResult?,
        leadsSection: @escaping @Sendable (SearchDocument) -> Bool,
        makeSectionFooter: @escaping @MainActor @Sendable (String) -> UniversalSearchResolvedResult?,
        observeSources: @escaping @MainActor @Sendable (@escaping @MainActor ([SearchSourceID]) -> Void) -> AnyObject?
    ) {
        self.addonID = addonID
        self.sectionTitle = sectionTitle
        self.resolve = resolve
        self.leadsSection = leadsSection
        self.makeSectionFooter = makeSectionFooter
        self.observeSources = observeSources
    }
}

public enum UniversalSearchPresentationAddons {
    public static let hooks = AddonHooks<UniversalSearchPresentationAddon>()

    static func addon(for document: SearchDocument) -> UniversalSearchPresentationAddon? {
        let id = document.attributeValue(for: WalletCoreSearchAttributeKey.addonID)
        return hooks.all.first { $0.addonID == id }
    }

    static func sectionID(_ addon: UniversalSearchPresentationAddon) -> String {
        "addon-" + addon.addonID
    }
}
