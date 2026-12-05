import SwiftUI
import UIAgent
import UIComponents
import UICreateWallet
import UIPasscode
import UISettings
import WalletContext
import WalletCore

/// What a shake of the phone does, as Security and the debug menu set it: by default it asks whether to report a
/// problem to support, with a screenshot of the screen as it was before the question
@MainActor
enum AirShake {
    /// A shake does nothing while the app is locked or over another question
    static func handleShake(in window: WWindow, isAppUnlocked: Bool) {
        guard isAppUnlocked, let topViewController = topViewController(),
              !(topViewController is UIAlertController) else { return }
        switch AppStorageHelper.shakeAction {
        case .reportProblem:
            reportProblem(in: window)
        case .openDebugMenu:
            if !(topViewController is UIHostingController<DebugView>) { _showDebugView() }
        case .none:
            break
        }
    }

    /// A report does nothing without in-app support, over a screen that shows or takes the secret words or the
    /// passcode, even one under a sheet that leaves it showing around it, and while a chat with support shows
    private static func reportProblem(in window: WWindow) {
        guard AgentSupportReport.isAvailable, AccountStore.account != nil, !AgentSupportReport.isSupportChatShown,
              !showsSecret(in: window) else { return }
        currentRootContainerRouter().showAgentSupportRequest(screenshot: makeScreenshot(of: window))
    }

    static func showsSecret(in window: UIWindow) -> Bool {
        var viewController = window.rootViewController
        while let shown = viewController {
            if isSecret(ownContent(of: shown)) { return true }
            viewController = shown.presentedViewController
        }
        return false
    }

    /// The screen a controller shows beneath what it presents. A container reporting a navigation controller's
    /// `visibleViewController`, as the iPad layout does, reports the sheet that navigation controller presents: the
    /// sheet is checked as presented, and the screen under it is found as the container's own child
    private static func ownContent(of viewController: UIViewController) -> UIViewController {
        if let provider = viewController as? VisibleContentProviding {
            let content = provider.visibleContentProviderViewController
            if content !== viewController,
               sequence(first: content, next: \.parent).contains(where: { $0 === viewController }) {
                return ownContent(of: content)
            }
        }
        if let top = (viewController as? UINavigationController)?.topViewController {
            return ownContent(of: top)
        }
        if let selected = (viewController as? UITabBarController)?.selectedViewController {
            return ownContent(of: selected)
        }
        if let split = viewController as? UISplitViewController,
           let detail = split.style == .unspecified
               ? split.viewControllers.last
               : split.viewController(for: .secondary) {
            return ownContent(of: detail)
        }
        return viewController
    }

    private static func isSecret(_ viewController: UIViewController) -> Bool {
        viewController is CreateWalletBaseVC || viewController is RecoveryPhraseVC || viewController is UnlockVC
            || viewController is SetPasscodeVC || viewController is ConfirmPasscodeVC
            || viewController is ChangePasscodeVC
    }

    /// The screen as it shows, which the support chat makes a picture of the size support takes
    private static func makeScreenshot(of window: UIWindow) -> UIImage {
        UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
        }
    }
}
