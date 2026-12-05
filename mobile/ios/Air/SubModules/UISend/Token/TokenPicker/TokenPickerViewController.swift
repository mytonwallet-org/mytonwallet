//
//  TokenPickerViewController.swift
//  UISend
//
//  Created by Sina on 4/18/24.
//

import Foundation
import UIKit
import UIComponents
import UniversalSearchWalletCore
import WalletCore
import WalletContext

final class TokenPickerViewController: WViewController {
    
    var walletTokens = [MTokenBalance]()
    private var hiddenWalletTokens = [MTokenBalance]()
    private var walletTokensByTokenId: [String: MTokenBalance] = [:]
    private var showingTokenIds = [String]()
    private var showingHiddenTokenIds = [String]()
    var keyword = String()
    private var tokenSearch = WalletCoreTokenSearch()
    private var tokenSearchNeedsUpdate = true
    
    let accountId: String
    let isMultichain: Bool
    var currentTokenId: String
    var onSelect: (ApiToken) -> ()
    
    public init(accountId: String,
                isMultichain: Bool,
                presentation: MTokenBalance.Presentation,
                currentTokenId: String,
                onSelect: @escaping (ApiToken) -> ()) {
        self.accountId = accountId
        self.isMultichain = isMultichain
        self.currentTokenId = currentTokenId
        self.onSelect = onSelect
        super.init(nibName: nil, bundle: nil)
        updateWalletTokens(with: presentation)
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    public override func viewDidLoad() {
        super.viewDidLoad()
        setupViews()
        WalletCoreData.add(eventObserver: self)
        balanceChanged()
    }

    private var contentView: TokenPickerContentView!

    private enum Section: Hashable {
        case main
        case hidden

        var title: String? {
            switch self {
            case .main:
                nil
            case .hidden:
                lang("$token_picker_hidden")
            }
        }
    }
    private struct Item: Hashable {
        let tokenId: String
    }

    private var dataSources: [TokenPickerCategory: UICollectionViewDiffableDataSource<Section, Item>] = [:]

    private func makeLayout(for category: TokenPickerCategory) -> UICollectionViewLayout {
        UICollectionViewCompositionalLayout { [weak self] sectionIndex, environment in
            var listConfig = UICollectionLayoutListConfiguration(appearance: .plain)
            listConfig.showsSeparators = true
            listConfig.headerMode = self?.dataSources[category]?.sectionIdentifier(for: sectionIndex) == .hidden ? .supplementary : .none

            let separatorInsets = NSDirectionalEdgeInsets(top: 0, leading: 62, bottom: 0, trailing: IOS_26_MODE_ENABLED ? 12 : 0)
            var separatorConfig = UIListSeparatorConfiguration(listAppearance: .plain)
            separatorConfig.topSeparatorInsets = separatorInsets
            separatorConfig.bottomSeparatorInsets = separatorInsets
            listConfig.separatorConfiguration = separatorConfig
            listConfig.itemSeparatorHandler = { indexPath, config in
                var config = config
                if indexPath.item == 0 {
                    config.topSeparatorVisibility = .hidden
                }
                return config
            }

            return NSCollectionLayoutSection.list(using: listConfig, layoutEnvironment: environment)
        }
    }

    private func setupViews() {
        title = lang("Select Token")
        addCloseNavigationItemIfNeeded()

        contentView = TokenPickerContentView(parent: self) { [unowned self] category in
            makeCollectionView(for: category)
        }
        contentView.onSearchTextChange = { [weak self] text in
            guard let self else { return }
            keyword = text
            filterWalletTokens()
        }
        view.backgroundColor = .air.pickerBackground
        addCustomNavigationBarBackground(color: .air.pickerBackground)
    }

    private func makeCollectionView(for category: TokenPickerCategory) -> UICollectionView {
        let collectionView = UICollectionView(frame: .zero, collectionViewLayout: makeLayout(for: category))
        let cellRegistration = UICollectionView.CellRegistration<TokenCell, Item> { [weak self] cell, _, item in
            guard let self else { return }
            guard let walletToken = self.walletTokensByTokenId[item.tokenId] else {
                cell.configure(
                    with: .init(tokenId: item.tokenId, balance: 0, isStaking: false),
                    isAvailable: true,
                    isCurrentSelection: item.tokenId == self.currentTokenId
                ) {}
                return
            }
            cell.configure(
                with: walletToken,
                isAvailable: true,
                isCurrentSelection: item.tokenId == self.currentTokenId
            ) { [weak self] in
                guard let self else { return }
                if let token = TokenStore.tokens[item.tokenId] {
                    if !keyword.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        tokenSearch.recordSelection(tokenId: token.tokenId, accountID: accountId)
                    }
                    self.view.endEditing(true)
                    self.onSelect(token)
                }
            }
        }

        let headerRegistration = UICollectionView.SupplementaryRegistration<UICollectionViewListCell>(
            elementKind: UICollectionView.elementKindSectionHeader
        ) { [weak self] headerView, _, indexPath in
            guard let self,
                  let section = dataSources[category]?.sectionIdentifier(for: indexPath.section) else {
                return
            }
            var content = UIListContentConfiguration.plainHeader()
            content.text = section.title
            content.directionalLayoutMargins.leading += 54
            headerView.contentConfiguration = content
        }

        let dataSource = UICollectionViewDiffableDataSource<Section, Item>(collectionView: collectionView) { collectionView, indexPath, item in
            collectionView.dequeueConfiguredReusableCell(using: cellRegistration, for: indexPath, item: item)
        }
        dataSources[category] = dataSource
        dataSource.supplementaryViewProvider = { collectionView, _, indexPath in
            collectionView.dequeueConfiguredReusableSupplementary(
                using: headerRegistration,
                for: indexPath
            )
        }

        return collectionView
    }

    func filterWalletTokens() {
        contentView.updateCategories(TokenPickerCategory.getAvailableCategories(
            tokenIds: selectableWalletTokens(walletTokens + hiddenWalletTokens).map(\.tokenId)
        ))
        let normalizedKeyword = keyword.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalizedKeyword.isEmpty else {
            showingTokenIds = selectableWalletTokens(walletTokens).map(\.tokenId)
            showingHiddenTokenIds = []
            applySnapshot(animated: false)
            return
        }
        let visibleTokenIds = Set(selectableWalletTokens(walletTokens).map(\.tokenId))
        let hiddenTokenIds = Set(selectableWalletTokens(hiddenWalletTokens).map(\.tokenId))
        if tokenSearchNeedsUpdate {
            let candidates = visibleTokenIds.union(hiddenTokenIds).compactMap { TokenStore.tokens[$0] }
            tokenSearch.update(
                accountID: accountId,
                tokens: candidates,
                balances: BalanceDataStore.walletTokensData(accountId: accountId)?.allTokenBalances
                    ?? walletTokens + hiddenWalletTokens,
                trackedTokenIds: AssetsAndActivityDataStore.data(accountId: accountId)?.importedTokenIds ?? []
            )
            tokenSearchNeedsUpdate = false
        }
        let rankedTokenIds = tokenSearch.search(normalizedKeyword)
        showingTokenIds = rankedTokenIds.filter { visibleTokenIds.contains($0) }
        showingHiddenTokenIds = rankedTokenIds.filter { hiddenTokenIds.contains($0) && !visibleTokenIds.contains($0) }
        applySnapshot(animated: false)
    }

    private func selectableWalletTokens(_ tokens: [MTokenBalance]) -> [MTokenBalance] {
        tokens.filter { walletToken in
            guard TokenStore.tokens[walletToken.tokenId]?.type == .lp_token else {
                return true
            }
            return walletToken.balance > 0 || walletToken.tokenId == currentTokenId
        }
    }
    
    private func applySnapshot(animated: Bool) {
        for category in contentView.categories {
            guard let dataSource = dataSources[category] else { continue }
            var snapshot = NSDiffableDataSourceSnapshot<Section, Item>()
            let visibleTokenIds = showingTokenIds.filter { category.shouldInclude(tokenId: $0) }
            let hiddenTokenIds = showingHiddenTokenIds.filter { category.shouldInclude(tokenId: $0) }
            snapshot.appendSections([.main])
            snapshot.appendItems(visibleTokenIds.map { Item(tokenId: $0) }, toSection: .main)
            if !hiddenTokenIds.isEmpty {
                snapshot.appendSections([.hidden])
                snapshot.appendItems(hiddenTokenIds.map { Item(tokenId: $0) }, toSection: .hidden)
            }
            let existingItems = Set(dataSource.snapshot().itemIdentifiers)
            snapshot.reconfigureItems(snapshot.itemIdentifiers.filter { existingItems.contains($0) })
            dataSource.apply(snapshot, animatingDifferences: animated)
            contentView.updateEmptyState(snapshot.numberOfItems == 0, for: category)
        }
    }
}

extension TokenPickerViewController {
    func balanceChanged() {
        tokenSearchNeedsUpdate = true
        if let presentation = BalanceDataStore.walletTokensData(accountId: accountId)?.presentation {
            updateWalletTokens(with: presentation)
        }
        filterWalletTokens()
    }

    private func updateWalletTokens(with presentation: MTokenBalance.Presentation) {
        walletTokens = presentation.visible.filter { !$0.isStaking }
        hiddenWalletTokens = presentation.hidden.filter { !$0.isStaking }
        walletTokensByTokenId = Dictionary(
            uniqueKeysWithValues: (walletTokens + hiddenWalletTokens).map {
                ($0.tokenId, $0)
            }
        )
        showingTokenIds = selectableWalletTokens(walletTokens).map(\.tokenId)
        showingHiddenTokenIds = []
    }
}

extension TokenPickerViewController: WalletCoreData.EventsObserver {
    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .balanceChanged, .tokensChanged, .assetsAndActivityDataUpdated:
            balanceChanged()
        default:
            break
        }
    }
}
