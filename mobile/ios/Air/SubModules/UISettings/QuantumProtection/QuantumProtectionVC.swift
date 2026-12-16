import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore

@MainActor
public final class QuantumProtectionVC: SettingsBaseVC {

    private let accountContext: AccountContext
    private let isOpenedFromBanner: Bool
    private var hostingController: UIHostingController<QuantumProtectionView>?

    public init(accountContext: AccountContext, isOpenedFromBanner: Bool = false) {
        // The prepared record belongs to one wallet, so the screen must not follow an account switch
        self.accountContext = AccountContext(accountId: accountContext.accountId)
        self.isOpenedFromBanner = isOpenedFromBanner
        super.init(nibName: nil, bundle: nil)
    }

    required public init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func loadView() {
        super.loadView()
        navigationItem.title = lang("Quantum Readiness")
        navigationItem.titleView = makeTitleView()
        hostingController = addHostingController(
            QuantumProtectionView(accountContext: accountContext, isOpenedFromBanner: isOpenedFromBanner),
            constraints: .fill
        )
        view.backgroundColor = .air.groupedBackground
    }

    public override func updateMaxContentWidthIfNeeded() {
        super.updateMaxContentWidthIfNeeded()
        let insets = appliedSafeAreaInsetsForMaxContentWidth
        let columnSideInset = min(insets.left, insets.right)
        if let hostingController, hostingController.rootView.columnSideInset != columnSideInset {
            hostingController.rootView.columnSideInset = columnSideInset
        }
    }

    /// The wallet stands under the title, so it is clear whose record the screen is about
    private func makeTitleView() -> UIView? {
        guard let walletName = accountContext.account.title?.nilIfEmpty else { return nil }
        let title = UILabel()
        title.text = lang("Quantum Readiness")
        title.font = .systemFont(ofSize: 17, weight: .semibold)
        title.textColor = .label
        let subtitle = UILabel()
        subtitle.text = walletName
        subtitle.font = .systemFont(ofSize: 13)
        subtitle.textColor = .air.secondaryLabel
        subtitle.lineBreakMode = .byTruncatingMiddle
        let stack = UIStackView(arrangedSubviews: [title, subtitle])
        stack.axis = .vertical
        stack.alignment = .center
        return stack
    }
}
