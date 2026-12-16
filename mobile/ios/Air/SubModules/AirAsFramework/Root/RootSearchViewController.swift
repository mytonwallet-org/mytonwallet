import UIKit
import UIComponents
import UIUniversalSearch
import UniversalSearchFeature
import WalletContext

/// What the toolbar's field searches: everything, or on an add-on's tab that tab's own search
enum RootSearchScope: Equatable {
    case everything
    case tab(AppTabId)
}

/// A tab's own search, which shows in place of the universal one
@MainActor protocol TabSearch: AnyObject {
    var viewController: UIViewController { get }
    func updateQuery(_ text: String)
    func setBottomContentInset(_ inset: CGFloat)
}

struct TabSearchAddon: Sendable {
    let placeholder: @MainActor @Sendable () -> String
    let make: @MainActor @Sendable () -> any TabSearch
}

@MainActor
final class RootSearchViewController: WViewController {
    lazy var screen = UniversalSearchScreenViewController()
    lazy var session = UniversalSearchFeatureSession(screen: screen)
    let tabSearch: (any TabSearch)?
    var fieldConfiguration: UniversalSearchFieldConfiguration
    var fieldAccessibilityIdentifier: String?
    var restoresKeyboard = true
    var returnDeadline: ContinuousClock.Instant?
    var expirationTask: Task<Void, Never>?
    var onAppear: (() -> Void)?

    init(configuration: UniversalSearchFieldConfiguration, scope: RootSearchScope = .everything) {
        fieldConfiguration = configuration
        tabSearch = switch scope {
        case .everything: nil
        case .tab(let id): AppTabAddons.addon(for: id)?.search?.make()
        }
        super.init(nibName: nil, bundle: nil)
        // Keep the bar in the transition so result items animate with UIKit's push.
        navigationItem.hidesBackButton = true
        navigationItem.backButtonDisplayMode = .minimal
        navigationItem.largeTitleDisplayMode = .never
        configureNavigationItemWithTransparentBackground()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        let content: UIViewController = tabSearch?.viewController ?? screen
        addChild(content)
        content.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(content.view)
        NSLayoutConstraint.activate([
            content.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            content.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            content.view.topAnchor.constraint(equalTo: view.topAnchor),
            content.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        content.didMove(toParent: self)
        if tabSearch != nil {
            // Lays the screen out again as the keyboard moves, which moves the list's inset with it
            let keyboardEdge = UIView()
            keyboardEdge.isHidden = true
            keyboardEdge.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(keyboardEdge)
            NSLayoutConstraint.activate([
                keyboardEdge.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
                keyboardEdge.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                keyboardEdge.widthAnchor.constraint(equalToConstant: 1),
                keyboardEdge.heightAnchor.constraint(equalToConstant: 1),
            ])
        }
    }

    func start(initialQuery: String) {
        if let tabSearch {
            tabSearch.updateQuery(initialQuery)
        } else {
            session.start(initialQuery: initialQuery)
        }
    }

    func updateQuery(_ text: String) {
        if let tabSearch {
            tabSearch.updateQuery(text)
        } else {
            session.updateQuery(text)
        }
    }

    /// Opens the result Return picks, which a tab's search has none of, so Return there only ends editing
    func selectPreselectedItem() -> Bool {
        tabSearch == nil && screen.selectPreselectedItem()
    }

    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        updateTopInset()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        updateTopInset()
        if let tabSearch {
            let keyboardOverlap = max(0, view.bounds.maxY - view.keyboardLayoutGuide.layoutFrame.minY)
            tabSearch.setBottomContentInset(UniversalSearchScreenViewController.resultsBottomInset(
                safeAreaBottom: view.safeAreaInsets.bottom, keyboardOverlap: keyboardOverlap
            ))
        }
    }

    private func updateTopInset() {
        // The empty bar adds no row above the results unless UIKit's sidebar toggle sits in it
        var topInset: CGFloat = 0
        let hasSidebarToggle = splitViewController.map { $0.displayMode != .oneBesideSecondary } ?? false
        if !hasSidebarToggle, let bar = navigationController?.navigationBar, !bar.isHidden {
            topInset = -bar.bounds.height
        }
        if additionalSafeAreaInsets.top != topInset {
            additionalSafeAreaInsets.top = topInset
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        onAppear?()
    }

    func stop() {
        expirationTask?.cancel()
        expirationTask = nil
        if tabSearch == nil { session.stop() }
    }

    deinit {
        expirationTask?.cancel()
    }
}
