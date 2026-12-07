import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore
import Perception

final class ReceiveTableVC: WViewController, WSegmentedControllerContent, UICollectionViewDelegate {

    private enum Section: Hashable {
        case address
        case viewWalletWarning
        case buyCrypto
    }

    @AccountContext private var account: MAccount
    let chain: ApiChain
    private let preferredBuyingToken: String?

    private var collectionView: UICollectionView!
    private var collectionViewTopConstraint: NSLayoutConstraint?
    private var currentHeaderHeight = headerHeight
    private var dataSource: UICollectionViewDiffableDataSource<Section, ReceiveItem>!

    public init(account: AccountContext, chain: ApiChain, preferredBuyingToken: String?) {
        self._account = account
        self.chain = chain
        self.preferredBuyingToken = preferredBuyingToken
        super.init(nibName: nil, bundle: nil)
        title = lang("Add Crypto")
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        setupViews()
        configureDataSource()
        applySnapshot(animated: false)
    }
    
    private var isViewWalletMode: Bool {
        account.isView == true
    }

    private var tokenWarning: String {
        if isUtxoChain(chain) {
            return L10n.sendOnlyChainNoTokens(symbol: chain.nativeToken.symbol)
        }
        if let token = preferredBuyingToken.flatMap(TokenStore.getToken(tokenId:)),
           token.chain == chain, !token.isNative, !token.symbol.isEmpty {
            return L10n.sendOnlyChainAndToken(symbol: chain.nativeToken.symbol, tokenSymbol: token.symbol, chain: chain.title)
        }
        if chain == .ton {
            return lang("$send_only_ton")
        }
        return L10n.sendOnlyChain(symbol: chain.nativeToken.symbol, chain: chain.title)
    }
    
    private func setupViews() {
        view.backgroundColor = .clear

        let layout = UICollectionViewCompositionalLayout { [weak self] sectionIndex, layoutEnvironment in
            var configuration = UICollectionLayoutListConfiguration(appearance: .insetGrouped)
            configuration.backgroundColor = .clear
            configuration.headerMode = sectionIndex == 0 ? .supplementary : .none
            configuration.footerMode = (sectionIndex == 0 || self?.isViewWalletMode == true) ? .supplementary : .none
            configuration.headerTopPadding = sectionIndex == 0 ? 16 : 8
            return NSCollectionLayoutSection.list(using: configuration, layoutEnvironment: layoutEnvironment)
        }
        let layoutConfiguration = layout.configuration
        layoutConfiguration.interSectionSpacing += 8
        layout.configuration = layoutConfiguration

        collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout)
        collectionView.backgroundColor = .clear
        collectionView.delegate = self
        collectionView.contentInset.bottom = 16
        collectionView.contentInsetAdjustmentBehavior = .never
        collectionView.bounces = false
        collectionView.delaysContentTouches = false
        collectionView.translatesAutoresizingMaskIntoConstraints = false

        view.insertSubview(collectionView, at: 0)
        let topConstraint = collectionView.topAnchor.constraint(equalTo: view.topAnchor, constant: currentHeaderHeight)
        collectionViewTopConstraint = topConstraint
        NSLayoutConstraint.activate([
            topConstraint,
            collectionView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }

    func setHeaderHeight(_ height: CGFloat) {
        guard currentHeaderHeight != height else { return }
        currentHeaderHeight = height
        collectionViewTopConstraint?.constant = height
    }

    private func configureDataSource() {
        let address = account.getAddress(chain: chain) ?? ""

        let headerRegistration = UICollectionView.SupplementaryRegistration<UICollectionViewCell>(
            elementKind: UICollectionView.elementKindSectionHeader
        ) { [weak self] cell, _, _ in
            guard let self else { return }
            let title: String
            if isViewWalletMode {
                title = L10n.blockchainAddress(blockchain: chain.title)
            } else {
                title = L10n.myBlockchainAddress(blockchain: chain.title)
            }
            var content = UIListContentConfiguration.groupedHeader()
            content.text = title
            cell.contentConfiguration = content
            cell.accessibilityIdentifier = "receive_address_title"
        }

        let addressRegistration = AddressCell.makeRegistration(address: address, chain: chain)
        let buyCryptoRegistration = BuyCryptoItemCell.makeRegistration()
        let tokenWarningFooterRegistration = UICollectionView.SupplementaryRegistration<UICollectionViewCell>(
            elementKind: UICollectionView.elementKindSectionFooter
        ) { [weak self] cell, _, _ in
            guard let self else { return }
            var content = UIListContentConfiguration.groupedFooter()
            content.text = tokenWarning
            content.applyTextStyle(.footnote, scaling: .dynamic)
            cell.contentConfiguration = content
            cell.accessibilityIdentifier = "receive_token_warning"
        }
        let warningFooterRegistration = ViewWalletWarningFooter.makeFooterRegistration()

        dataSource = UICollectionViewDiffableDataSource<Section, ReceiveItem>(collectionView: collectionView) { collectionView, indexPath, item in
            switch item {
            case .address:
                collectionView.dequeueConfiguredReusableCell(using: addressRegistration, for: indexPath, item: ())
            case .buyWithCard, .buyWithCrypto, .depositLink:
                collectionView.dequeueConfiguredReusableCell(using: buyCryptoRegistration, for: indexPath, item: item)
            }
        }

        dataSource.supplementaryViewProvider = { [weak self] collectionView, kind, indexPath in
            switch kind {
            case UICollectionView.elementKindSectionHeader:
                return collectionView.dequeueConfiguredReusableSupplementary(using: headerRegistration, for: indexPath)
            case UICollectionView.elementKindSectionFooter:
                if self?.dataSource.sectionIdentifier(for: indexPath.section) == .viewWalletWarning {
                    return collectionView.dequeueConfiguredReusableSupplementary(using: warningFooterRegistration, for: indexPath)
                }
                return collectionView.dequeueConfiguredReusableSupplementary(using: tokenWarningFooterRegistration, for: indexPath)
            default:
                return nil
            }
        }
    }

    private func applySnapshot(animated: Bool) {
        var snapshot = NSDiffableDataSourceSnapshot<Section, ReceiveItem>()

        snapshot.appendSections([.address])
        snapshot.appendItems([.address], toSection: .address)

        if isViewWalletMode {
            snapshot.appendSections([.viewWalletWarning])
        }

        let canBuyWithCard = !ConfigStore.shared.shouldRestrictOnRamp
        let canBuyWithCrypto = !ConfigStore.shared.shouldRestrictSwaps
        if (canBuyWithCard || canBuyWithCrypto) && !isViewWalletMode {
            snapshot.appendSections([.buyCrypto])

            var buyCryptoItems: [ReceiveItem] = []
            if canBuyWithCard, chain.isOnrampSupported, !OnRampCurrencyPolicy.supportedCurrencies(for: chain).isEmpty {
                buyCryptoItems.append(.buyWithCard)
            }
            if canBuyWithCrypto, !account.isHardware {
                buyCryptoItems.append(.buyWithCrypto)
            }
            if chain.formatTransferUrl != nil {
                buyCryptoItems.append(.depositLink)
            }
            snapshot.appendItems(buyCryptoItems, toSection: .buyCrypto)
        }

        dataSource.apply(snapshot, animatingDifferences: animated)
    }

    func collectionView(_ collectionView: UICollectionView, shouldSelectItemAt indexPath: IndexPath) -> Bool {
        guard let item = dataSource.itemIdentifier(for: indexPath) else { return false }
        return item != .address
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: true)
        guard let item = dataSource.itemIdentifier(for: indexPath) else { return }
        switch item {
        case .address:
            break
        case .buyWithCard:
            AppActions.showBuyWithCard(accountContext: $account, chain: chain, push: true)
        case .buyWithCrypto:
            Task { await showBuyWithCrypto() }
        case .depositLink:
            topWViewController()?.navigationController?.pushViewController(
                DepositLinkVC(accountContext: $account, chain: chain),
                animated: true
            )
        }
    }

    // MARK: - WSegmentedControllerContent

    public var onScroll: ((CGFloat) -> Void)?
    public var scrollingView: UIScrollView? { collectionView }
    public func calculateHeight(isHosted: Bool) -> CGFloat { 0 }

    private func showBuyWithCrypto() async {
        let buyingToken = preferredBuyingToken
            .flatMap(TokenStore.getToken(tokenId:))
            .flatMap { $0.chain == chain ? $0 : nil } ?? chain.nativeToken
        // Keep the destination account chosen in Receive.
        await AppActions.showSwap(
            accountContext: $account,
            defaultSellingToken: nil,
            defaultBuyingToken: buyingToken.tokenId,
            defaultSellingAmount: nil,
            defaultBuyingAmount: nil,
            push: true,
            isAccountSwitchingAllowed: false
        )
    }

}
