//
//  ExploreCategoryVC.swift
//  UIBrowser
//
//  Created by Sina on 6/25/24.
//

import Kingfisher
import UIComponents
import UIKit
import WalletContext
import WalletCore

final class ExploreCategoryVC: WViewController {
    private let exploreVM: ExploreVM
    let categoryId: Int
    /// The Explore screen whose folder opens this list, for the folder transition that opens it
    private weak var folderSource: ExploreVC?

    /// Sites whose row icons stay hidden while the folder transition flies their copies
    var hiddenIconSiteURLs: Set<String> = [] {
        didSet { updateIconsVisibility() }
    }

    private let collectionView = ExploreCategoryCollectionView(frame: .zero, collectionViewLayout: ExploreCategoryVC.makeLayout())
    private lazy var dataSource = makeDataSource()

    init(exploreVM: ExploreVM, categoryId: Int, folderSource: ExploreVC? = nil) {
        self.exploreVM = exploreVM
        self.categoryId = categoryId
        self.folderSource = folderSource
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder _: NSCoder) { fatalError("init(coder:) has not been implemented") }

    // MARK: - Overriden

    override func viewDidLoad() {
        super.viewDidLoad()
        setupViews()

        applySnapshot(animated: false)
        exploreVM.refresh()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        exploreVM.setActive(true)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        exploreVM.setActive(false)
    }
    
    override func scrollToTop(animated: Bool) {
        collectionView.setContentOffset(CGPoint(x: -collectionView.adjustedContentInset.left,
                                               y: -collectionView.adjustedContentInset.top), animated: animated)
    }

    // MARK: - Initial Setup

    private func setupViews() {
        navigationItem.title = exploreVM.exploreCategories[categoryId]?.displayName ?? ""
        
        view.backgroundColor = .air.background
        view.addStretchedToBounds(subview: collectionView)
        setContentScrollView(collectionView)
        
        collectionView.delegate = self
        collectionView.alwaysBounceVertical = true
        collectionView.delaysContentTouches = false
        collectionView.canCancelContentTouches = true
        collectionView.backgroundColor = .air.background
        collectionView.accessibilityIdentifier = "explore_category_list"
        collectionView.showsVerticalScrollIndicator = false
        
        collectionView.contentInsetAdjustmentBehavior = .automatic
        
        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(closeScreen))
        tapGesture.delegate = self
        view.addGestureRecognizer(tapGesture)
    }

    private static func makeLayout() -> UICollectionViewCompositionalLayout {
        var config = UICollectionLayoutListConfiguration(appearance: .plain)
        config.headerMode = .none
        config.backgroundColor = .clear
        config.showsSeparators = false
        let layout = UICollectionViewCompositionalLayout.list(using: config)
        return layout
    }

    private func makeDataSource() -> UICollectionViewDiffableDataSource<Section, Item> {
        let cellRegistration = UICollectionView.CellRegistration<ExploreCategoryCell, Item> { [weak self] cell, indexPath, item in
            guard let self else { return }
            cell.isSeparatorHidden = indexPath.item == collectionView.numberOfItems(inSection: indexPath.section) - 1
            switch item {
            case .dapp(let siteId):
                if let site = exploreVM.exploreSites[siteId] {
                    cell.configure(site: site) { [weak self] in
                        self?.openDapp(site: site)
                    }
                }
                cell.isIconHidden = hiddenIconSiteURLs.contains(siteId)
            }
        }

        let dataSource = UICollectionViewDiffableDataSource<Section, Item>(collectionView: collectionView) {
            collectionView, indexPath, item in
            collectionView.dequeueConfiguredReusableCell(using: cellRegistration, for: indexPath, item: item)
        }

        return dataSource
    }

    private func makeSnapshot() -> NSDiffableDataSourceSnapshot<Section, Item> {
        var snapshot = NSDiffableDataSourceSnapshot<Section, Item>()
        var exploreSites = exploreVM.exploreSites.values.filter { $0.categoryId == categoryId }
        if ConfigStore.shared.shouldRestrictSites {
            exploreSites = exploreSites.filter { !$0.canBeRestricted }
        }

        if !exploreSites.isEmpty {
            snapshot.appendSections([.main])
            snapshot.appendItems(exploreSites.map { .dapp(url: $0.url) })
        }

        return snapshot
    }
}

// MARK: - Actions

extension ExploreCategoryVC {
    private func applySnapshot(animated: Bool) {
        var snapshot = makeSnapshot()
        // The last row has no separator, so shown rows that stop or start being the last one are set up again
        let shownItems = dataSource.snapshot().itemIdentifiers
        if shownItems.last != snapshot.itemIdentifiers.last {
            let endItems = [shownItems.last, snapshot.itemIdentifiers.last].compactMap { $0 }
            snapshot.reconfigureItems(endItems.filter { shownItems.contains($0) && snapshot.indexOfItem($0) != nil })
        }
        dataSource.apply(snapshot, animatingDifferences: animated)
    }

    @objc private func closeScreen() {
        presentingViewController?.dismiss(animated: true)
    }
}

// MARK: - Folder Transition

extension ExploreCategoryVC {
    /// The listed sites in list order
    var siteURLs: [String] {
        dataSource.snapshot().itemIdentifiers.map { item in
            switch item {
            case .dapp(let url): url
            }
        }
    }

    /// Frames of the row icons in `view`'s coordinates by site URL, including rows outside the visible area
    func getIconFrames(in view: UIView) -> [String: CGRect] {
        collectionView.layoutIfNeeded()
        guard let sampleCell = collectionView.visibleCells.first as? ExploreCategoryCell else { return [:] }
        let iconFrame = sampleCell.iconFrame
        var frames: [String: CGRect] = [:]
        for item in dataSource.snapshot().itemIdentifiers {
            guard case .dapp(let url) = item,
                  let indexPath = dataSource.indexPath(for: item),
                  let attributes = collectionView.layoutAttributesForItem(at: indexPath) else { continue }
            let frame = iconFrame.offsetBy(dx: attributes.frame.minX, dy: attributes.frame.minY)
            frames[url] = collectionView.convert(frame, to: view)
        }
        return frames
    }

    func getIconImage(siteURL: String) -> UIImage? {
        if let indexPath = dataSource.indexPath(for: .dapp(url: siteURL)),
           let image = (collectionView.cellForItem(at: indexPath) as? ExploreCategoryCell)?.iconImage {
            return image
        }
        guard let iconURL = exploreVM.exploreSites[siteURL]?.icon else { return nil }
        return KingfisherManager.shared.cache.retrieveImageInMemoryCache(forKey: iconURL)
    }

    /// The visible rows in list order
    var visibleRows: [(siteURL: String, cell: ExploreCategoryCell)] {
        collectionView.indexPathsForVisibleItems.sorted().compactMap { indexPath in
            guard case .dapp(let url) = dataSource.itemIdentifier(for: indexPath),
                  let cell = collectionView.cellForItem(at: indexPath) as? ExploreCategoryCell else { return nil }
            return (url, cell)
        }
    }

    private func updateIconsVisibility() {
        for row in visibleRows {
            row.cell.isIconHidden = hiddenIconSiteURLs.contains(row.siteURL)
        }
    }
}

extension ExploreCategoryVC: WNavigationTransitioning {
    func makeCustomTransition(for operation: UINavigationController.Operation) -> (any UIViewControllerAnimatedTransitioning)? {
        // A change of the root layout puts a new Explore screen under the list, so closing looks for the one there
        let exploreVC = operation == .push ? folderSource : getExploreVCBelow()
        guard let exploreVC, ExploreFolderTransition.isEnabled,
              exploreVC.getFolderFrames(categoryId: categoryId, in: exploreVC.view).plate != nil else { return nil }
        return ExploreFolderTransition(isOpening: operation == .push, exploreVC: exploreVC, categoryVC: self)
    }

    private func getExploreVCBelow() -> ExploreVC? {
        guard let stack = navigationController?.viewControllers,
              let index = stack.firstIndex(of: self), index > 0 else { return nil }
        return stack[index - 1].descendantViewController(of: ExploreVC.self)
    }
}

extension ExploreCategoryVC: ExploreVMDelegate {
    func didUpdateViewModelData() {
        applySnapshot(animated: true)
    }
}

extension ExploreCategoryVC: UICollectionViewDelegate {
    func collectionView(_: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        let item = dataSource.itemIdentifier(for: indexPath)
        switch item {
        case .dapp(let url):
            guard let exploreSite = exploreVM.exploreSites[url] else { return }
            openDapp(site: exploreSite)

        case .none:
            break
        }
    }

    private func openDapp(site: ApiSite) {
        guard let url = URL(string: site.url) else { return }
        if site.shouldOpenExternally {
            UIApplication.shared.open(url)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                self.presentingViewController?.dismiss(animated: true)
            }
        } else {
            AppActions.openInBrowser(url, title: site.name, injectDappConnect: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
                guard let self else { return }
                self.navigationController?.popToRootViewController(animated: true)
            }
        }
    }
}

extension ExploreCategoryVC: UIGestureRecognizerDelegate {
    func gestureRecognizer(_: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        collectionView.hitTest(touch.location(in: collectionView), with: nil) === collectionView
    }

    func gestureRecognizer(_: UIGestureRecognizer, shouldRequireFailureOf _: UIGestureRecognizer) -> Bool {
        true
    }
}

extension ExploreCategoryVC {
    enum Section: Equatable, Hashable {
        case main
    }

    enum Item: Equatable, Hashable {
        case dapp(url: String)
    }
}

private final class ExploreCategoryCollectionView: UICollectionView {
    override func touchesShouldCancel(in view: UIView) -> Bool {
        view is UIButton || super.touchesShouldCancel(in: view)
    }
}
