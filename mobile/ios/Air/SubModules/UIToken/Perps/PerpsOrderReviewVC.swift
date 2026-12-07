import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore

@MainActor
public final class PerpsOrderReviewVC: WViewController {
    private var contentLayout: AssetDetailsView?
    private let state: PerpsOrderReviewState

    public init(data: PerpsOrderReviewDisplayData, onSlippageChange: @escaping (Double) -> Void = { _ in },
                onConfirm: @escaping (PerpsOrderReviewRequest) -> Void) {
        state = PerpsOrderReviewState(data: data, onSlippageChange: onSlippageChange, onConfirm: onConfirm)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    /// Updates can refresh or invalidate the quote. While confirmation is pending, echo its request.
    /// The adapter remains responsible for quote expiry, authentication, execution, and navigation.
    @discardableResult
    public func update(data: PerpsOrderReviewDisplayData, for request: PerpsOrderReviewRequest? = nil) -> Bool {
        // New prices can come while the user just looks at the screen, so their row slides in instead of shoving the rest
        let animated = data.arePricesUpdated && viewIfLoaded?.window != nil && AppStorageHelper.animations
            && UIView.areAnimationsEnabled && !UIAccessibility.isReduceMotionEnabled
        let isUpdated = withAnimation(animated ? .default : nil) {
            state.update(data: data, for: request)
        }
        guard isUpdated else { return false }
        if (data.status == .positionChanged || (data.status == .ready && data.arePricesUpdated)),
           let scroll = contentLayout?.scrollView {
            scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: animated)
        }
        return true
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        title = state.data.mode.title
        view.backgroundColor = .air.headerBackground
        configureNavigationItemWithTransparentBackground()
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.closeReview()
        })
        let content = addHostingController(PerpsOrderReviewView(state: state))
        let footer = addHostingController(PerpsOrderReviewFooter(state: state))
        AssetDetailsView.prepare(content)
        AssetDetailsView.prepare(footer)
        let layout = AssetDetailsView(sections: [content.view], footer: footer.view, background: .air.headerBackground)
        contentLayout = layout
        layout.install(in: view)
        addCustomNavigationBarBackground(color: .air.headerBackground)
    }

    func closeReview() {
        if let navigationController {
            navigationController.dismiss(animated: true)
        } else {
            dismiss(animated: true)
        }
    }
}
