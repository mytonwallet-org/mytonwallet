import UIKit
import UIComponents
import WalletContext

/// The column beside the News feed on a wide screen where a post's discussion opens, as a thread opens beside its
/// channel in Slack, rather than over the feed. The chat stands in a navigation of its own, so what it opens stays in
/// the column, and its leading button closes the column.
@MainActor
final class AgentNewsDiscussionColumn: UIViewController {
    private enum Metrics {
        static let minWidth: CGFloat = 360
        static let maxWidth: CGFloat = 480
        static let widthFraction: CGFloat = 0.42
        /// A feed beside the column keeps a phone's width at least, as the column keeps its own
        static let minFeedWidth: CGFloat = 360
    }

    private let navigation = WNavigationController()
    private let separator = UIView()

    /// The column's width beside a feed on a screen `screenWidth` wide, or its `share` of the screen that the user's
    /// drag of the column's edge chose
    static func getWidth(forScreenWidth screenWidth: CGFloat, share: CGFloat? = nil) -> CGFloat {
        guard let share else {
            return min(Metrics.maxWidth, max(Metrics.minWidth, (screenWidth * Metrics.widthFraction).rounded()))
        }
        return getWidth(forScreenWidth: screenWidth, proposed: (screenWidth * share).rounded())
    }

    /// A width the user's drag proposes for the column, kept to what leaves both the column and the feed their room
    static func getWidth(forScreenWidth screenWidth: CGFloat, proposed: CGFloat) -> CGFloat {
        min(max(proposed, Metrics.minWidth), max(Metrics.minWidth, screenWidth - Metrics.minFeedWidth))
    }

    /// The discussion, and what it opened over it
    var viewControllers: [UIViewController] { navigation.viewControllers }
    /// The discussion's close button, by which the host lines the chat's bar up with the bars beside it
    var closeButtonView: UIView? { navigation.viewControllers.first?.navigationItem.leftBarButtonItem?.customView }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .air.background
        view.accessibilityIdentifier = "AgentNewsDiscussionColumn"
        addChild(navigation)
        navigation.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(navigation.view)
        separator.backgroundColor = .air.separator
        separator.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(separator)
        NSLayoutConstraint.activate([
            navigation.view.topAnchor.constraint(equalTo: view.topAnchor),
            navigation.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            navigation.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            navigation.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            separator.topAnchor.constraint(equalTo: view.topAnchor),
            separator.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            separator.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            separator.widthAnchor.constraint(equalToConstant: 1 / max(1, traitCollection.displayScale)),
        ])
        navigation.didMove(toParent: self)
    }

    /// Shows the discussion in place of the one the column held, with the button that closes the column
    func show(_ chat: UIViewController) {
        loadViewIfNeeded()
        installCloseButton(on: chat)
        navigation.setViewControllers([chat], animated: false)
        // In place at once, for a cross-fade from the discussion the column held to catch it
        navigation.view.layoutIfNeeded()
    }

    /// The column's root keeps its close button when the chat hands off to an existing discussion.
    func installCloseButton(on chat: UIViewController) {
        chat.navigationItem.leftBarButtonItem = AgentChatNavigation.makeCloseItem(
            primaryAction: UIAction { [weak self] _ in self?.close(animated: true) }
        )
    }

    func close(animated: Bool, completion: (() -> Void)? = nil) {
        view.endEditing(true)
        guard let tab = parent as? AgentNewsTabVC else {
            completion?()
            return
        }
        tab.closeDiscussion(animated: animated, completion: completion)
    }

    /// Takes the discussion and what it opened out of the column, for the host to push them over the feed once it has
    /// no room for the column
    func takeViewControllers() -> [UIViewController] {
        let controllers = navigation.viewControllers
        navigation.setViewControllers([], animated: false)
        controllers.first?.navigationItem.leftBarButtonItem = nil
        return controllers
    }
}
