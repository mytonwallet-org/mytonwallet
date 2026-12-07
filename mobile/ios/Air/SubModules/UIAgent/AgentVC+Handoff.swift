import UIKit
import UIComponents

extension AgentVC: AgentChatNavigationHandoff {
    public var navigationHandoffLeadingView: UIView? {
        AgentChatNavigation.findCircle(in: navigationItem.leftBarButtonItem)
    }

    public var navigationHandoffTrailingView: UIView? {
        AgentChatNavigation.findCircle(in: navigationItem.rightBarButtonItem)
    }

    public func setNavigationHandoffHidden(_ isHidden: Bool) {
        AgentChatNavigation.setButtonsHidden(isHidden, in: navigationItem)
    }
}

extension AgentVC: WBackSwipeControlling {
    public func shouldAllowBackSwipe(at point: CGPoint) -> Bool {
        AgentChatBackSwipe.shouldAllowBackSwipe(in: view, at: point)
    }
}

extension AgentVC: AgentComposerHandoffTarget {
    public var isComposerOnKeyboard: Bool {
        composerView.isTextInputActive || composerView.isAboveKeyboard
    }

    public func setComposerHandoffHidden(_ isHidden: Bool) {
        composerView.alpha = isHidden ? 0 : 1
    }

    public var isComposerStopShown: Bool {
        isViewLoaded ? composerView.isStopShown : model.canStopAnswer || thinkingTypingIndicatorID != nil
    }

    /// Shows `overlay` under the messages, and so under the header's backdrop and the composer
    func insertUnderMessages(_ overlay: UIView) {
        view.insertSubview(overlay, belowSubview: collectionView)
    }

    /// Brings the messages on screen in as they replace a skeleton, as the News feed brings its cards in
    func revealMessagesFromSkeleton(placeholders: [AgentMessagesSkeletonView.Placeholder] = []) {
        AgentSkeletonReveal.revealRows(
            in: collectionView,
            isRightToLeft: view.effectiveUserInterfaceLayoutDirection == .rightToLeft,
            placeholders: placeholders
        ) { [weak self] _, indexPath in
            guard let self, let listItemID = self.dataSource.itemIdentifier(for: indexPath) else { return nil }
            switch listItemID {
            case .bottomSpacer:
                return nil
            case .unreadDivider:
                return .line
            case .message(let itemID):
                guard case .message(let message)? = self.model.item(for: itemID) else { return .fade }
                if message.role == .system || message.isFailureCaption {
                    return .line
                }
                // The Agent's answers stand without a bubble, fading in where their placeholders' lines stood. The
                // placeholders have no operator's bubbles, so an operator's messages fade in where they stand.
                return message.role == .user ? .bubble : .fade
            }
        }
    }

    public func getComposerHandoffFrame(in window: UIWindow) -> CGRect? {
        guard composerView.window === window else { return nil }
        return composerView.convert(composerView.inputBackgroundFrame, to: window)
    }
}
