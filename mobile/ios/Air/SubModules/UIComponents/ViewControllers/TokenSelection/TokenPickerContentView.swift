import UIKit
import WalletCore
import WalletContext

public enum TokenPickerCategory: String, CaseIterable {
    case all, fiat, stablecoins, tokens

    var title: String {
        switch self {
        case .all: lang("All")
        case .fiat: lang("Fiat")
        case .stablecoins: lang("Stablecoins")
        case .tokens: lang("Tokens")
        }
    }

    public static func getAvailableCategories(tokenIds: [String], hasFiat: Bool = false) -> [Self] {
        let stablecoinTokenIds = getStablecoinTokenIds()
        guard tokenIds.contains(where: { stablecoinTokenIds.contains($0) }),
              tokenIds.contains(where: { !stablecoinTokenIds.contains($0) }) else { return [.all] }
        return hasFiat ? allCases : [.all, .stablecoins, .tokens]
    }

    public func shouldInclude(tokenId: String) -> Bool {
        switch self {
        case .all: true
        case .fiat: false
        case .stablecoins: getStablecoinTokenIds().contains(tokenId)
        case .tokens: !getStablecoinTokenIds().contains(tokenId)
        }
    }
}

public final class TokenPickerContentView: UIView, WSegmentedController.Delegate {
    /// The home's search field, over the lists at the bottom, with its dictation, and the close button that cancels the
    /// search
    public let searchField = UniversalSearchFieldView(
        configuration: .init(placeholder: lang("Search"), showsMicrophoneAtRest: true, keyboard: .search)
    )
    /// The search's text: typed, dictated, cleared or cancelled
    public var onSearchTextChange: ((String) -> Void)?
    public private(set) var categories: [TokenPickerCategory] = []
    /// The lists under the search field, which scroll their ends clear of it
    private var searchedScrollViews: [UIScrollView] = []
    private var searchLeadingConstraint: NSLayoutConstraint?
    private var searchTrailingConstraint: NSLayoutConstraint?
    private var searchBottomConstraint: NSLayoutConstraint?
    private weak var parent: UIViewController?
    private let makeCollectionView: (TokenPickerCategory) -> UICollectionView
    private var pages: [TokenPickerCategory: TokenPickerListController] = [:]
    private var segmentedController: WSegmentedController?
    private var paletteWidth: NSLayoutConstraint?

    public init(parent: UIViewController, makeCollectionView: @escaping (TokenPickerCategory) -> UICollectionView) {
        self.parent = parent
        self.makeCollectionView = makeCollectionView
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        parent.view.addSubview(self)
        NSLayoutConstraint.activate([
            topAnchor.constraint(equalTo: parent.view.topAnchor),
            bottomAnchor.constraint(equalTo: parent.view.bottomAnchor),
            leadingAnchor.constraint(equalTo: parent.view.leadingAnchor),
            trailingAnchor.constraint(equalTo: parent.view.trailingAnchor),
        ])
        installSearchField()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil else { return }
        segmentedController?.setBackNavigation(in: parent?.navigationController)
    }

    public func updateCategories(_ categories: [TokenPickerCategory]) {
        guard self.categories != categories, let parent else { return }
        self.categories = categories
        var addedPages: [TokenPickerListController] = []
        let items = categories.map { category in
            let page: TokenPickerListController
            if let existing = pages[category] {
                page = existing
            } else {
                page = TokenPickerListController(collectionView: makeCollectionView(category))
                pages[category] = page
                parent.addChild(page)
                addedPages.append(page)
            }
            return SegmentedControlItem(
                id: category.rawValue,
                title: category.title,
                isDeletable: false,
                accessibilityIdentifier: "token_picker_tab_\(category.rawValue)",
                viewController: page
            )
        }
        let controller: WSegmentedController
        if let segmentedController {
            controller = segmentedController
            controller.replace(items: items)
        } else {
            controller = WSegmentedController(
                items: items,
                animationSpeed: .slow,
                style: .tokenPicker,
                delegate: self
            )
            segmentedController = controller
            insertSubview(controller, belowSubview: searchField)
            NSLayoutConstraint.activate([
                controller.leadingAnchor.constraint(equalTo: leadingAnchor),
                controller.trailingAnchor.constraint(equalTo: trailingAnchor),
                controller.topAnchor.constraint(equalTo: topAnchor),
                controller.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
            controller.blurView.isHidden = true
            controller.separator.isHidden = true
        }
        addedPages.forEach { $0.didMove(toParent: parent) }
        controller.scrollView.isScrollEnabled = categories.count > 1
        controller.setBackNavigation(in: parent.navigationController)
        installPalette(controller.segmentedControl)
        updateSearchScrollViews()
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        paletteWidth?.constant = safeAreaLayoutGuide.layoutFrame.width
        updateSearchedContentInsets()
    }

    public override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        applySearchPlacement()
    }

    public func updateEmptyState(_ isEmpty: Bool, for category: TokenPickerCategory) {
        pages[category]?.updateEmptyState(isEmpty)
    }

    private func installPalette(_ control: WSegmentedControl) {
        guard let parent else { return }
        control.removeFromSuperview()
        paletteWidth = nil
        guard categories.count > 1 else {
            PrivateAPI.setBottomPalette(of: parent.navigationItem, contentView: nil)
            return
        }
        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(control)
        let width = container.widthAnchor.constraint(equalToConstant: safeAreaLayoutGuide.layoutFrame.width)
        paletteWidth = width
        NSLayoutConstraint.activate([
            width,
            control.topAnchor.constraint(equalTo: container.topAnchor, constant: 4),
            control.centerXAnchor.constraint(equalTo: container.safeAreaLayoutGuide.centerXAnchor),
            control.widthAnchor.constraint(equalTo: container.safeAreaLayoutGuide.widthAnchor, constant: -32),
        ])
        container.frame.size.height = 56
        PrivateAPI.setBottomPalette(of: parent.navigationItem, contentView: container)
    }

    private func installSearchField() {
        searchField.compactAccessibilityIdentifier = "token_picker_search"
        searchField.onTextChange = { [weak self] text in
            self?.onSearchTextChange?(text)
        }
        searchField.onReturn = { [weak self] _ in
            self?.searchField.endEditing()
        }
        // As the system's search bars show Cancel, the close button shows only while the search is edited
        searchField.isCloseButtonShownOnlyWhileEditing = true
        searchField.onCloseTap = { [weak self] in
            self?.cancelSearch()
        }
        searchField.onEditingChange = { [weak self] _ in
            self?.applySearchPlacement(animated: true)
        }
        addSubview(searchField)
        let leading = searchField.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor)
        let trailing = safeAreaLayoutGuide.trailingAnchor.constraint(equalTo: searchField.trailingAnchor)
        let bottom = keyboardLayoutGuide.topAnchor.constraint(equalTo: searchField.bottomAnchor)
        NSLayoutConstraint.activate([leading, trailing, bottom])
        searchLeadingConstraint = leading
        searchTrailingConstraint = trailing
        searchBottomConstraint = bottom
        applySearchPlacement()
    }

    /// As on the home screen, the field rests on the toolbar's insets and widens over the keyboard while it is edited
    private func applySearchPlacement(animated: Bool = false) {
        let isEditing = searchField.isEditing
        let sideInset = isEditing ? Self.searchEditingSideInset : Self.searchSideInset
        let restingBottomInset = safeAreaInsets.bottom > 0 ? Self.searchHomeIndicatorInset : Self.searchEdgeInset
        let bottomInset = isEditing ? Self.searchKeyboardSpacing : restingBottomInset
        guard searchLeadingConstraint?.constant != sideInset || searchBottomConstraint?.constant != bottomInset else { return }
        searchLeadingConstraint?.constant = sideInset
        searchTrailingConstraint?.constant = sideInset
        searchBottomConstraint?.constant = bottomInset
        guard animated, window != nil else { return }
        UIView.animate(withDuration: Self.searchPlacementDuration, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState]) {
            self.layoutIfNeeded()
        }
    }

    /// The close button clears the search and puts the keyboard away
    private func cancelSearch() {
        if !searchField.text.isEmpty {
            searchField.configuration.text = ""
            onSearchTextChange?("")
        }
        searchField.endEditing()
    }

    private func updateSearchScrollViews() {
        searchedScrollViews = categories.compactMap { pages[$0]?.collectionView }
        updateSearchedContentInsets()
    }

    private func updateSearchedContentInsets() {
        for scrollView in searchedScrollViews {
            let searchFrame = searchField.convert(searchField.bounds, to: scrollView)
            let bottomInset = max(0, scrollView.bounds.maxY - searchFrame.minY - scrollView.safeAreaInsets.bottom)
            guard scrollView.contentInset.bottom != bottomInset else { continue }
            scrollView.contentInset.bottom = bottomInset
            scrollView.verticalScrollIndicatorInsets.bottom = bottomInset
        }
    }

    /// The home toolbar's side insets, narrower over the keyboard
    private static let searchSideInset: CGFloat = 28
    private static let searchEditingSideInset: CGFloat = 8
    /// The field's bottom: a little into the home indicator's area, or this far above the screen's edge without one,
    /// and this far above the keyboard
    private static let searchHomeIndicatorInset: CGFloat = -2
    private static let searchEdgeInset: CGFloat = 16
    private static let searchKeyboardSpacing: CGFloat = 10
    private static let searchPlacementDuration: TimeInterval = 0.25

    public func segmentedController(scrollOffsetChangedTo progress: CGFloat) {
        updateSearchScrollViews()
    }
}

private final class TokenPickerListController: UIViewController, WSegmentedControllerContent, UICollectionViewDelegate {
    let collectionView: UICollectionView
    private let emptyLabel = UILabel()
    var onScroll: ((CGFloat) -> Void)?
    var scrollingView: UIScrollView? { collectionView }

    init(collectionView: UICollectionView) {
        self.collectionView = collectionView
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        collectionView.translatesAutoresizingMaskIntoConstraints = false
        collectionView.backgroundColor = .air.pickerBackground
        collectionView.keyboardDismissMode = .onDrag
        collectionView.delaysContentTouches = false
        collectionView.delegate = self
        view.addSubview(collectionView)
        NSLayoutConstraint.activate([
            collectionView.topAnchor.constraint(equalTo: view.topAnchor),
            collectionView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            collectionView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            collectionView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
        ])
        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(hideKeyboard))
        tapGesture.cancelsTouchesInView = false
        collectionView.addGestureRecognizer(tapGesture)
        emptyLabel.text = lang("Not Found")
        emptyLabel.textAlignment = .center
        emptyLabel.textColor = .air.secondaryLabel
        emptyLabel.applyTextStyle(.body)
    }

    func updateEmptyState(_ isEmpty: Bool) {
        collectionView.backgroundView = isEmpty ? emptyLabel : nil
    }

    func scrollToTop(animated: Bool) {
        collectionView.setContentOffset(CGPoint(x: 0, y: -collectionView.adjustedContentInset.top), animated: animated)
    }

    func calculateHeight(isHosted: Bool) -> CGFloat { collectionView.contentSize.height }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onScroll?(scrollView.contentOffset.y)
    }

    @objc private func hideKeyboard() {
        parent?.view.endEditing(false)
    }
}
