import UIActivityList
import UIAssets
import UIKit
import WalletContext

/// Optional home sections, enabled only when an adapter supplies content for the displayed wallet.
@MainActor
final class HomePerpsSections {
    let positionsID = "home-perps-positions"
    let exploreID = "home-explore"
    var data: PerpsPositionsDisplayData? { didSet { positionsDescriptor.data = data } }
    let addonSections: [HomeAddonPositionsSection] = HomeSectionAddons.hooks.all.map {
        HomeAddonPositionsSection(id: $0.sectionID, product: $0.product)
    }
    var destinations: [HomeExploreDestination] {
        get { exploreDescriptor.destinations }
        set { exploreDescriptor.destinations = newValue }
    }
    var onPositionAction: ((PerpsHomeAction) -> Void)?
    var onExplore: ((HomeExploreDestination) -> Void)?

    lazy var positionsDescriptor: PerpsPositionsSectionDataProvider = {
        let provider = PerpsPositionsSectionDataProvider(id: positionsID)
        provider.onAction = { [weak self] in self?.onPositionAction?($0) }
        return provider
    }()
    lazy var exploreDescriptor: HomeExploreSectionDataProvider = {
        let provider = HomeExploreSectionDataProvider(id: exploreID)
        provider.onSelect = { [weak self] in self?.onExplore?($0) }
        return provider
    }()

    init() {
        positionsDescriptor.prepareForUse()
        addonSections.forEach { $0.descriptor.prepareForUse() }
        exploreDescriptor.prepareForUse()
    }
}

@MainActor
final class HomeAddonPositionsSection {
    let id: String
    let descriptor: PerpsPositionsSectionDataProvider

    init(id: String, product: PerpsPositionsDisplayData.Product) {
        self.id = id
        descriptor = PerpsPositionsSectionDataProvider(id: id, product: product)
    }
}

extension HomePerpsSections {
    func addonSection(id: String) -> HomeAddonPositionsSection? {
        addonSections.first { $0.id == id }
    }
}

/// What an add-on adds to the wallet's Home: a section of positions after Futures, which its controller fills
public struct HomeSectionAddon: Sendable {
    public let sectionID: String
    public let product: PerpsPositionsDisplayData.Product
    public let makeController: @MainActor @Sendable (HomeVC) -> any HomeSectionAddonController

    public init(sectionID: String, product: PerpsPositionsDisplayData.Product,
                makeController: @escaping @MainActor @Sendable (HomeVC) -> any HomeSectionAddonController) {
        self.sectionID = sectionID
        self.product = product
        self.makeController = makeController
    }
}

@MainActor public protocol HomeSectionAddonController: AnyObject {
    func start()
    func visibilityDidChange()
}

public enum HomeSectionAddons {
    public static let hooks = AddonHooks<HomeSectionAddon>()
}
