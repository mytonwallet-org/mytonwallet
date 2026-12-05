//
//  TokenSelectionVC.swift
//  UIComponents
//
//  Created by Sina on 5/10/24.
//

import Foundation
import UIKit
import SwiftUI
import UniversalSearchWalletCore
import WalletCore
import WalletContext

@MainActor public protocol TokenSelectionVCDelegate: AnyObject {
    func didSelect(token: MTokenBalance)
    func didSelect(token: ApiToken)
}

public class TokenSelectionVC: WViewController {
    public enum MyAssetsDisplayMode {
        case `default`
        case swap
    }
    
    public struct FiatOption {
        public let currency: MBaseCurrency
        public let subtitle: String
        public let onSelect: () -> Void

        public init(currency: MBaseCurrency, subtitle: String, onSelect: @escaping () -> Void) {
            self.currency = currency
            self.subtitle = subtitle
            self.onSelect = onSelect
        }
    }

    /// A balance held outside the wallet, such as one at a trading venue, listed first under `title`
    public struct ExternalBalance {
        public let title: String
        public let token: ApiToken
        public let balance: BigInt
        public let onSelect: () -> Void

        public init(title: String, token: ApiToken, balance: BigInt, onSelect: @escaping () -> Void) {
            self.title = title
            self.token = token
            self.balance = balance
            self.onSelect = onSelect
        }
    }

    // MARK: - Diffable Data Source Types

    private enum Section: Hashable {
        case external(String)
        case fiat
        case myAssets
        case stablecoins
        case popular
        case allAssets
        case search

        var title: String {
            switch self {
            case .external(let title):
                title
            case .myAssets:
                lang("My")
            case .popular:
                lang("Popular")
            case .stablecoins:
                lang("Stablecoins")
            case .allAssets:
                lang("A ~ Z")
            case .fiat, .search:
                ""
            }
        }
    }
    
    private enum Item: Hashable {
        case externalBalance(String)
        case fiatCurrency(MBaseCurrency)
        case walletToken(MTokenBalance)
        case apiToken(ApiToken, Section)

        static func == (lhs: Item, rhs: Item) -> Bool {
            switch (lhs, rhs) {
            case (.externalBalance(let l), .externalBalance(let r)):
                return l == r
            case (.fiatCurrency(let l), .fiatCurrency(let r)):
                return l == r
            case (.walletToken(let l), .walletToken(let r)):
                return l.tokenId == r.tokenId
            case (.apiToken(let lToken, let lSection), .apiToken(let rToken, let rSection)):
                return lToken.tokenId == rToken.tokenId && lSection == rSection
            default:
                return false
            }
        }
        
        func hash(into hasher: inout Hasher) {
            switch self {
            case .externalBalance(let tokenId):
                hasher.combine("external")
                hasher.combine(tokenId)
            case .fiatCurrency(let currency):
                hasher.combine("fiat")
                hasher.combine(currency)
            case .walletToken(let token):
                hasher.combine("wallet")
                hasher.combine(token.tokenId)
            case .apiToken(let token, let section):
                hasher.combine("api")
                hasher.combine(token.tokenId)
                hasher.combine(section)
            }
        }
    }
    
    // MARK: - Properties
    
    private weak var delegate: TokenSelectionVCDelegate?
    private var forceAvailable: String?
    private let disabledTokenId: String?
    private let extraWalletTokenIds: [String]
    private var otherSymbolOrMinterAddress: String?
    private let showMyAssets: Bool
    private let showOnlyMyAssets: Bool
    private let myAssetsDisplayMode: MyAssetsDisplayMode
    private let isModal: Bool
    private let onlySupportedChains: Bool
    private let chainFilter: ApiChain?
    private let allowedTokenIds: Set<String>?
    private let fiatOptions: [FiatOption]
    private let externalBalances: [ExternalBalance]
    private let isTokenTrade: Bool
    private var availablePairs: [MPair]?
    private let log = Log()
    private var walletTokens = [MTokenBalance]()
    private var showingWalletTokens = [MTokenBalance]()
    private var showingPopularTokens = [ApiToken]()
    private var showingStablecoins = [ApiToken]()
    private var showingAllAssets = [ApiToken]()
    private var showingSearchItems = [Item]()
    private var tokenSearch = WalletCoreTokenSearch()
    private var tokenSearchNeedsUpdate = true
    private var keyword = String()
    private var contentView: TokenPickerContentView!

    private var secondaryAmountMode: TokenCell.SecondaryAmountMode {
        isTokenTrade ? .balanceValueOrPrice : myAssetsDisplayMode == .swap ? .tokenPrice : .balanceValue
    }
    
    private var shouldSaveSelectedApiToken: Bool {
        myAssetsDisplayMode != .swap
    }

    @AccountContext(source: .current) private var account: MAccount
    
    private var activityIndicatorView: WActivityIndicator?
    private var dataSources: [TokenPickerCategory: UICollectionViewDiffableDataSource<Section, Item>] = [:]
    
    // MARK: - Init
    
    public init(forceAvailable: String? = nil,
                disabledTokenId: String? = nil,
                extraWalletTokenIds: [String] = [],
                otherSymbolOrMinterAddress: String? = nil,
                showMyAssets: Bool = true,
                showOnlyMyAssets: Bool = false,
                myAssetsDisplayMode: MyAssetsDisplayMode = .default,
                title: String,
                delegate: TokenSelectionVCDelegate?,
                isModal: Bool,
                onlySupportedChains: Bool,
                chainFilter: ApiChain? = nil,
                allowedTokenIds: Set<String>? = nil,
                fiatOptions: [FiatOption] = [],
                externalBalances: [ExternalBalance] = [],
                isTokenTrade: Bool = false) {
        self.forceAvailable = forceAvailable
        self.disabledTokenId = disabledTokenId
        self.extraWalletTokenIds = extraWalletTokenIds
        self.otherSymbolOrMinterAddress = otherSymbolOrMinterAddress
        self.showMyAssets = showMyAssets
        self.showOnlyMyAssets = showOnlyMyAssets
        self.myAssetsDisplayMode = myAssetsDisplayMode
        self.delegate = delegate
        self.isModal = isModal
        self.onlySupportedChains = onlySupportedChains
        self.chainFilter = chainFilter
        self.allowedTokenIds = allowedTokenIds
        self.fiatOptions = fiatOptions
        self.externalBalances = externalBalances
        self.isTokenTrade = isTokenTrade
        super.init(nibName: nil, bundle: nil)
        self.title = title
        if isModal {
            preferredContentSize = CGSize(width: 640, height: 750)
        }
        updateWalletTokens()
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    // MARK: - Lifecycle
    
    public override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "token_selector_title"
        setupViews()
        WalletCoreData.add(eventObserver: self)
        
        filterTokens()
        
        if let otherSymbolOrMinterAddress {
            activityIndicatorView?.startAnimating(animated: true)
            Task {
                do {
                    let pairs = try await Api.swapGetPairs(tokenId: otherSymbolOrMinterAddress)
                    availablePairs = pairs
                } catch {
                    log.error("failed to load swap pairs \(error, .public)")
                }
                activityIndicatorView?.stopAnimating(animated: true)
                applySnapshot()
                UIView.animate(withDuration: 0.2) { [weak self] in
                    guard let self else { return }
                    activityIndicatorView?.alpha = 0
                } completion: { [weak self] _ in
                    guard let self else { return }
                    activityIndicatorView?.stopAnimating(animated: true)
                }
            }
        }
    }

    // MARK: - Setup
    
    private func makeLayout(for category: TokenPickerCategory) -> UICollectionViewLayout {
        UICollectionViewCompositionalLayout { [weak self] sectionIndex, environment in
            var listConfig = UICollectionLayoutListConfiguration(appearance: .plain)
            listConfig.showsSeparators = true
            if self?.isTokenTrade == true { listConfig.headerTopPadding = 0 }
            let identifier = self?.dataSources[category]?.sectionIdentifier(for: sectionIndex)
            listConfig.headerMode = identifier == .search || (identifier == .fiat && self?.isTokenTrade != true) ? .none : .supplementary

            let separatorInsets = NSDirectionalEdgeInsets(top: 0, leading: 62, bottom: 0, trailing: IOS_26_MODE_ENABLED ? 12 : 0)
            var separatorConfig = UIListSeparatorConfiguration(listAppearance: .plain)
            separatorConfig.topSeparatorInsets = separatorInsets
            separatorConfig.bottomSeparatorInsets = separatorInsets
            listConfig.separatorConfiguration = separatorConfig

            let section = NSCollectionLayoutSection.list(using: listConfig, layoutEnvironment: environment)
            if self?.isTokenTrade == true, listConfig.headerMode == .supplementary {
                section.boundarySupplementaryItems = [NSCollectionLayoutBoundarySupplementaryItem(
                    layoutSize: .init(widthDimension: .fractionalWidth(1), heightDimension: .absolute(40)),
                    elementKind: UICollectionView.elementKindSectionHeader, alignment: .top
                )]
            }
            section.contentInsets.bottom = self?.isTokenTrade == true ? 8 : 12
            return section
        }
    }
    
    private func setupViews() {
        if isModal {
            navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
                self?.dismiss(animated: true)
            })
        }
        
        contentView = TokenPickerContentView(parent: self) { [unowned self] category in
            makeCollectionView(for: category)
        }
        contentView.onSearchTextChange = { [weak self] text in
            guard let self else { return }
            keyword = text
            filterTokens()
        }
        addCustomNavigationBarBackground(color: .air.pickerBackground)

        let activityIndicatorView = WActivityIndicator()
        self.activityIndicatorView = activityIndicatorView
        activityIndicatorView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(activityIndicatorView)
        NSLayoutConstraint.activate([
            activityIndicatorView.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            activityIndicatorView.centerYAnchor.constraint(equalTo: view.centerYAnchor),
        ])

        updateTheme()
    }
    
    private func makeCollectionView(for category: TokenPickerCategory) -> UICollectionView {
        let collectionView = UICollectionView(frame: .zero, collectionViewLayout: makeLayout(for: category))
        let cellRegistration = UICollectionView.CellRegistration<TokenCell, Item> { [weak self] cell, indexPath, item in
            guard let self else { return }
            self.configure(cell: cell, for: item, at: indexPath)
        }

        let headerRegistration = UICollectionView.SupplementaryRegistration<UICollectionViewListCell>(
            elementKind: UICollectionView.elementKindSectionHeader
        ) { [weak self] headerView, _, indexPath in
            guard let self else { return }
            guard let dataSource = self.dataSources[category] else { return }
            let sectionIdentifiers = dataSource.snapshot().sectionIdentifiers
            guard indexPath.section < sectionIdentifiers.count else { return }
            var content = UIListContentConfiguration.plainHeader()
            let section = sectionIdentifiers[indexPath.section]
            content.text = section.title
            content.directionalLayoutMargins.leading += 54
            headerView.contentConfiguration = content
        }

        let assetHeaderRegistration = UICollectionView.SupplementaryRegistration<AssetSectionHeader>(
            elementKind: UICollectionView.elementKindSectionHeader
        ) { [weak self] header, _, indexPath in
            guard let section = self?.dataSources[category]?.sectionIdentifier(for: indexPath.section) else { return }
            header.label.text = section == .fiat ? lang("Fiat")
                : section == .popular ? lang("Tokens") : section.title
        }

        let dataSource = UICollectionViewDiffableDataSource<Section, Item>(collectionView: collectionView) { collectionView, indexPath, item in
            collectionView.dequeueConfiguredReusableCell(using: cellRegistration, for: indexPath, item: item)
        }
        dataSources[category] = dataSource
        dataSource.supplementaryViewProvider = { [weak self] collectionView, _, indexPath in
            if self?.isTokenTrade == true {
                return collectionView.dequeueConfiguredReusableSupplementary(using: assetHeaderRegistration, for: indexPath)
            }
            return collectionView.dequeueConfiguredReusableSupplementary(using: headerRegistration, for: indexPath)
        }
        return collectionView
    }
    
    private func configure(cell: TokenCell, for item: Item, at indexPath: IndexPath) {
        switch item {
        case .externalBalance(let tokenId):
            if let option = externalBalances.first(where: { $0.token.tokenId == tokenId }) {
                cell.configure(with: option.token, balance: option.balance, isAvailable: true, secondaryAmountMode: secondaryAmountMode) {
                    option.onSelect()
                }
            }
        case .fiatCurrency(let currency):
            if let option = fiatOptions.first(where: { $0.currency == currency }) {
                cell.configure(currency: currency, onSelect: option.onSelect)
            }
        case .walletToken(let token):
            let isAvailable = isTokenAvailable(tokenId: token.tokenId)
            cell.configure(
                with: token,
                isAvailable: isAvailable,
                secondaryAmountMode: secondaryAmountMode
            ) { [weak self] in
                guard let self, isTokenAvailable(tokenId: token.tokenId) else { return }
                recordSearchSelection(tokenId: token.tokenId)
                delegate?.didSelect(token: token)
                navigationController?.popViewController(animated: true)
            }
            
        case .apiToken(let token, _):
            let isAvailable = isTokenAvailable(tokenId: token.tokenId)
            let tokenId = token.tokenId
            cell.configure(
                with: token,
                balance: $account.balances[token.tokenId] ?? 0,
                isAvailable: isAvailable,
                secondaryAmountMode: secondaryAmountMode
            ) { [weak self] in
                guard let self, isTokenAvailable(tokenId: token.tokenId) else { return }
                recordSearchSelection(tokenId: token.tokenId)
                if shouldSaveSelectedApiToken {
                    AssetsAndActivityDataStore.update(accountId: account.id, update: { settings in
                        settings.saveImportedToken(tokenId: tokenId)
                    })
                }
                delegate?.didSelect(token: token)
                navigationController?.popViewController(animated: true)
            }
        }
    }
    
    private func isTokenAvailable(tokenId: String) -> Bool {
        if tokenId == disabledTokenId {
            return false
        }
        if tokenId == forceAvailable {
            return true
        }
        if otherSymbolOrMinterAddress == nil {
            return true
        }
        return availablePairs?.contains { $0.tokenId == tokenId } ?? false
    }
    
    private func updateTheme() {
        view.backgroundColor = .air.pickerBackground
    }
        
    private func updateWalletTokens() {
        tokenSearchNeedsUpdate = true
        walletTokens = showMyAssets ? $account.walletTokens ?? [] : []
        guard showMyAssets else { return }
        for tokenId in extraWalletTokenIds where walletTokens.contains(where: { $0.tokenId == tokenId }) == false {
            guard TokenStore.getToken(tokenId: tokenId) != nil else { continue }
            walletTokens.append(MTokenBalance(tokenId: tokenId, balance: 0, isStaking: false))
        }
    }
    
    private func filterTokens() {
        let keyword = self.keyword.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let shouldIncludeChain = { [account, onlySupportedChains, chainFilter] (chain: ApiChain) -> Bool in
            if let chainFilter, chain != chainFilter {
                return false
            }
            return !onlySupportedChains || account.supports(chain: chain)
        }
        
        showingWalletTokens = (isTokenTrade ? ownedTradeTokens : walletTokens).filter { token in
            guard allowedTokenIds?.contains(token.tokenId) != false, let apiToken = TokenStore.tokens[token.tokenId] else { return false }
            guard shouldIncludeChain(apiToken.chain) else { return false }
            if !isTokenTrade, myAssetsDisplayMode == .swap, (apiToken.price ?? 0) == 0 {
                return false
            }
            return true
        }

        let sourceAssets: [ApiToken] = if onlySupportedChains {
            Array(TokenStore.tokens.values)
        } else {
            TokenStore.swapAssets ?? []
        }
        let eligibleAssets = showOnlyMyAssets ? [] : sourceAssets.filter {
            allowedTokenIds?.contains($0.tokenId) != false && shouldIncludeChain($0.chain)
        }
        contentView.updateCategories(TokenPickerCategory.getAvailableCategories(
            tokenIds: showingWalletTokens.map(\.tokenId) + eligibleAssets.map(\.tokenId),
            hasFiat: !fiatOptions.isEmpty
        ))
        showingStablecoins = []
        if !keyword.isEmpty {
            let balancesByTokenId = Dictionary(
                showingWalletTokens.map { ($0.tokenId, $0) },
                uniquingKeysWith: { first, _ in first }
            )
            let assetsByTokenId = Dictionary(
                eligibleAssets.map { ($0.tokenId, $0) },
                uniquingKeysWith: { first, _ in first }
            )
            if tokenSearchNeedsUpdate {
                let candidates = showingWalletTokens.compactMap { TokenStore.tokens[$0.tokenId] } + eligibleAssets
                tokenSearch.update(
                    accountID: account.id,
                    tokens: candidates,
                    balances: BalanceDataStore.walletTokensData(accountId: account.id)?.allTokenBalances ?? walletTokens,
                    trackedTokenIds: AssetsAndActivityDataStore.data(accountId: account.id)?.importedTokenIds ?? []
                )
                tokenSearchNeedsUpdate = false
            }
            showingSearchItems = tokenSearch.search(keyword).compactMap { tokenId in
                if let balance = balancesByTokenId[tokenId] {
                    return .walletToken(balance)
                }
                return assetsByTokenId[tokenId].map { .apiToken($0, .search) }
            }
            if isTokenTrade {
                showingWalletTokens = showingSearchItems.compactMap {
                    if case .walletToken(let token) = $0 { return token }
                    return nil
                }
                showingSearchItems = showingSearchItems.filter {
                    guard case .apiToken(let token, _) = $0 else { return false }
                    if isStablecoin(token) {
                        showingStablecoins.append(token)
                        return false
                    }
                    return true
                }
            }
            applySnapshot()
            return
        }
        showingSearchItems = []
        
        if myAssetsDisplayMode == .swap {
            showingWalletTokens.sort { lhs, rhs in
                let lhsAmount = lhs.toBaseCurrency ?? 0
                let rhsAmount = rhs.toBaseCurrency ?? 0
                if lhsAmount != rhsAmount {
                    return lhsAmount > rhsAmount
                }
                let lhsName = lhs.token?.displayName(strippingLabelWhenShown: false) ?? lhs.tokenId
                let rhsName = rhs.token?.displayName(strippingLabelWhenShown: false) ?? rhs.tokenId
                return lhsName.localizedCaseInsensitiveCompare(rhsName) == .orderedAscending
            }
        }

        let filteredAssets = eligibleAssets
            .sorted {
                $0.displayName(strippingLabelWhenShown: false)
                    .localizedCaseInsensitiveCompare($1.displayName(strippingLabelWhenShown: false)) == .orderedAscending
            }

        if isTokenTrade {
            let ownedTokenIds = Set(showingWalletTokens.map(\.tokenId))
            let remainingAssets = filteredAssets.filter { !ownedTokenIds.contains($0.tokenId) }
            showingStablecoins = remainingAssets.filter(isStablecoin)
            let stablecoinTokenIds = Set(showingStablecoins.map(\.tokenId))
            showingPopularTokens = remainingAssets.filter {
                !stablecoinTokenIds.contains($0.tokenId) && $0.isPopular == true
            }
            showingAllAssets = []
        } else {
            showingPopularTokens = filteredAssets.filter { $0.isPopular == true }
            showingAllAssets = filteredAssets
        }
        
        applySnapshot()
    }
    
    private func applySnapshot() {
        // Don't show anything if waiting for pairs to load
        guard otherSymbolOrMinterAddress == nil || availablePairs != nil else {
            let snapshot = NSDiffableDataSourceSnapshot<Section, Item>()
            apply(snapshot)
            return
        }
        
        var snapshot = NSDiffableDataSourceSnapshot<Section, Item>()
        for option in externalBalances {
            let query = keyword.trimmingCharacters(in: .whitespacesAndNewlines)
            guard query.isEmpty || [option.title, option.token.name, option.token.symbol].contains(where: { $0.localizedStandardContains(query) }) else {
                continue
            }
            let section = Section.external(option.title)
            if !snapshot.sectionIdentifiers.contains(section) { snapshot.appendSections([section]) }
            snapshot.appendItems([.externalBalance(option.token.tokenId)], toSection: section)
        }
        for option in fiatOptions {
            let query = keyword.trimmingCharacters(in: .whitespacesAndNewlines)
            let matches = query.isEmpty || [option.currency.rawValue, option.currency.name, option.subtitle]
                .contains { $0.localizedStandardContains(query) }
            if matches {
                if !snapshot.sectionIdentifiers.contains(.fiat) { snapshot.appendSections([.fiat]) }
                snapshot.appendItems([.fiatCurrency(option.currency)], toSection: .fiat)
            }
        }
        if isTokenTrade, !showingWalletTokens.isEmpty {
            snapshot.appendSections([.myAssets])
            snapshot.appendItems(showingWalletTokens.map { .walletToken($0) }, toSection: .myAssets)
        }
        if !showingStablecoins.isEmpty {
            snapshot.appendSections([.stablecoins])
            snapshot.appendItems(showingStablecoins.map { .apiToken($0, .stablecoins) }, toSection: .stablecoins)
        }

        if !keyword.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            snapshot.appendSections([.search])
            snapshot.appendItems(showingSearchItems, toSection: .search)
            apply(snapshot)
            return
        }
        
        if !isTokenTrade, !showingWalletTokens.isEmpty {
            snapshot.appendSections([.myAssets])
            snapshot.appendItems(showingWalletTokens.map { .walletToken($0) }, toSection: .myAssets)
        }
        
        if !showingPopularTokens.isEmpty {
            snapshot.appendSections([.popular])
            snapshot.appendItems(showingPopularTokens.map { .apiToken($0, .popular) }, toSection: .popular)
        }
        
        if !showingAllAssets.isEmpty {
            snapshot.appendSections([.allAssets])
            snapshot.appendItems(showingAllAssets.map { .apiToken($0, .allAssets) }, toSection: .allAssets)
        }
        
        apply(snapshot)
    }

    private func apply(_ snapshot: NSDiffableDataSourceSnapshot<Section, Item>) {
        for category in contentView.categories {
            guard let dataSource = dataSources[category] else { continue }
            var filteredSnapshot = NSDiffableDataSourceSnapshot<Section, Item>()
            for section in snapshot.sectionIdentifiers {
                let items = snapshot.itemIdentifiers(inSection: section).filter { item in
                    switch item {
                    case .externalBalance: category == .all
                    case .fiatCurrency: category == .all || category == .fiat
                    case .walletToken(let token): category.shouldInclude(tokenId: token.tokenId)
                    case .apiToken(let token, _): category.shouldInclude(tokenId: token.tokenId)
                    }
                }
                if !items.isEmpty {
                    filteredSnapshot.appendSections([section])
                    filteredSnapshot.appendItems(items, toSection: section)
                }
            }
            let existingItems = Set(dataSource.snapshot().itemIdentifiers)
            filteredSnapshot.reconfigureItems(filteredSnapshot.itemIdentifiers.filter { existingItems.contains($0) })
            dataSource.apply(filteredSnapshot, animatingDifferences: false)
            contentView.updateEmptyState(filteredSnapshot.numberOfItems == 0, for: category)
        }
    }

    /// The tokens a trade can pay with: the allowed ones when the caller names them, otherwise swap assets
    private var ownedTradeTokens: [MTokenBalance] {
        let assetTokenIds = allowedTokenIds ?? Set((TokenStore.swapAssets ?? []).map(\.tokenId))
        return walletTokens.filter { $0.balance > 0 && assetTokenIds.contains($0.tokenId) }
    }

    private func isStablecoin(_ token: ApiToken) -> Bool {
        getStablecoinTokenIds().contains(token.tokenId)
    }

    private func recordSearchSelection(tokenId: String) {
        guard !keyword.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        tokenSearch.recordSelection(tokenId: tokenId, accountID: account.id)
        tokenSearchNeedsUpdate = true
    }
}

extension TokenSelectionVC: WalletCoreData.EventsObserver {
    public func walletCore(event: WalletCoreData.Event) {
        switch event {
        case .balanceChanged, .tokensChanged, .swapTokensChanged, .accountChanged, .assetsAndActivityDataUpdated:
            updateWalletTokens()
            filterTokens()
        default:
            break
        }
    }
}

private final class AssetSectionHeader: UICollectionReusableView {
    let label = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        label.applyTextStyle(.calloutStrong)
        label.textColor = .air.secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            label.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}
