import UIActivityList
import UIComponents
import UIKit

/// The banners of long operations: the newest in progress and the newest that stopped, each on its own row. A banner
/// opens its operation, and its buttons retry, continue or clear it.
@MainActor
public final class OperationsSectionDataProvider: ActivityListViewController.CustomSectionDataProvider {
    public let id: String
    public var cards: [OperationDisplayData] = []
    public var topSpacing: CGFloat
    public var bottomSpacing: CGFloat
    public var itemIdentifiers: [String] { cards.map(\.id) }
    private lazy var registration = UICollectionView.CellRegistration<OperationBannerCell, OperationDisplayData> { cell, _, card in
        cell.configure(card)
    }

    public init(id: String, topSpacing: CGFloat = 0, bottomSpacing: CGFloat = 0) {
        self.id = id
        self.topSpacing = topSpacing
        self.bottomSpacing = bottomSpacing
    }

    public func prepareForUse() { _ = registration }

    /// Within the margins of the inset grouped rows around it
    public func makeLayoutSection(layoutEnvironment: NSCollectionLayoutEnvironment) -> NSCollectionLayoutSection? {
        let listSection = NSCollectionLayoutSection.list(using: UICollectionLayoutListConfiguration(appearance: .insetGrouped),
                                                         layoutEnvironment: layoutEnvironment)
        let size = NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .estimated(64))
        let group = NSCollectionLayoutGroup.vertical(layoutSize: size, subitems: [NSCollectionLayoutItem(layoutSize: size)])
        let section = NSCollectionLayoutSection(group: group)
        // As between a banner and the card under it
        section.interGroupSpacing = 16
        section.contentInsetsReference = listSection.contentInsetsReference
        section.contentInsets = listSection.contentInsets
        section.contentInsets.top = topSpacing
        section.contentInsets.bottom = bottomSpacing
        return section
    }

    public func dequeueCell(_ collectionView: UICollectionView, _ indexPath: IndexPath, itemIdentifier: String) -> UICollectionViewCell {
        guard let card = cards.first(where: { $0.id == itemIdentifier }) else { return UICollectionViewCell() }
        return collectionView.dequeueConfiguredReusableCell(using: registration, for: indexPath, item: card)
    }

    public func dequeueSupplementaryView(_ collectionView: UICollectionView, kind: String, indexPath: IndexPath) -> UICollectionReusableView? {
        nil
    }

    /// The banner takes its own taps
    public func shouldSelect(itemIdentifier: String) -> Bool { false }

    public func didSelect(itemIdentifier: String) {}
}
