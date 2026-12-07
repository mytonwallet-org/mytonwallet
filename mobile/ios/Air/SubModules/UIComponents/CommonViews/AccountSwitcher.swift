import ContextMenuKit
import Dependencies
import SwiftUI
import UIKit
import WalletCore
import WalletContext

private let menuWidth: CGFloat = 286
private let menuRowHeight: CGFloat = 60
private let menuHorizontalPadding: CGFloat = 18
private let menuVerticalPadding: CGFloat = 10
private let buttonHeight: CGFloat = 44
private let buttonIconSize: CGFloat = 36
private let buttonAvatarWidth: CGFloat = 36
private let buttonChevronWidth: CGFloat = 66
private let buttonMinimumHitWidth: CGFloat = 44

public struct AccountSwitcherConfiguration: Equatable, Sendable {
    public var accountSupport: AccountSwitcherAccountSupport
    public var requiresPositiveBalance: Bool

    public init(accountSupport: AccountSwitcherAccountSupport, requiresPositiveBalance: Bool = false) {
        self.accountSupport = accountSupport
        self.requiresPositiveBalance = requiresPositiveBalance
    }

    @MainActor
    public func switchableAccounts(accountStore: _AccountStore, balanceDataStore: _BalanceDataStore) -> [MAccount] {
        accountStore.orderedAccounts.filter { account in
            isAccountSwitchable(account, balanceDataStore: balanceDataStore)
        }
    }

    @MainActor
    public func isAccountSwitchable(_ account: MAccount, balanceDataStore: _BalanceDataStore) -> Bool {
        guard accountSupport.isSupported(by: account) else {
            return false
        }
        if requiresPositiveBalance {
            guard let totalBalance = balanceDataStore.balanceTotals(accountId: account.id)?.totalBalance else {
                return false
            }
            return totalBalance.amount > 0
        }
        return true
    }
}

public struct AccountSwitcherAccountSupport: Equatable, Sendable {
    public let id: String
    let isSupported: @MainActor @Sendable (MAccount) -> Bool

    public init(id: String, isSupported: @escaping @MainActor @Sendable (MAccount) -> Bool) {
        self.id = id
        self.isSupported = isSupported
    }

    @MainActor
    func isSupported(by account: MAccount) -> Bool {
        isSupported(account)
    }

    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id
    }

    public static let receive = Self(id: "receive") { $0.supportsReceive }
    public static let send = Self(id: "send") { $0.supportsSend }
    public static let swap = Self(id: "swap") { $0.supportsSwap }
    public static let earn = Self(id: "earn") { $0.supportsEarn }
    public static let walletConnectPay = Self(id: "walletConnectPay") { $0.supportsWalletConnectPay }
    public static let perps = Self(id: "perps") {
        $0.network == .mainnet && $0.byChain["arbitrum"] != nil && !$0.isView && !$0.isHardware
    }
}

@MainActor
public final class AccountSwitcher {
    public let button = AccountSwitcherButton()
    public let barButtonItem: UIBarButtonItem
    public var isCompact = false {
        didSet {
            guard isCompact != oldValue, let selectedAccountId else { return }
            update(selectedAccountId: selectedAccountId, isEnabled: isEnabled)
        }
    }

    private let configuration: AccountSwitcherConfiguration
    private let onSelect: (String) -> Void
    private var selectedAccountId: String?
    private var isEnabled = true
    private var interaction: ContextMenuInteraction?

    @Dependency(\.accountStore) private var accountStore
    @Dependency(\.balanceDataStore) private var balanceDataStore

    public init(configuration: AccountSwitcherConfiguration, onSelect: @escaping (String) -> Void) {
        self.configuration = configuration
        self.onSelect = onSelect
        self.barButtonItem = UIBarButtonItem(customView: button)
        self.barButtonItem.width = buttonChevronWidth

        let interaction = ContextMenuInteraction(
            triggers: [.tap, .longPress],
            presentationMode: .zoomPopover,
            longPressDuration: 0.25,
            configurationProvider: { [weak self] _ in
                self?.makeMenuConfiguration() ?? ContextMenuConfiguration(
                    rootPage: ContextMenuPage(items: []),
                    backdrop: .dimmed(alpha: 0.18)
                )
            }
        )
        interaction.attach(to: button)
        self.interaction = interaction
    }

    public func update(selectedAccountId: String, isEnabled: Bool = true) {
        self.selectedAccountId = selectedAccountId
        self.isEnabled = isEnabled

        let account = accountStore.get(accountId: selectedAccountId)
        let hasAlternativeAccounts = hasAlternativeAccounts(selectedAccountId: selectedAccountId)
        let showsChevron = hasAlternativeAccounts && !isCompact
        let width: CGFloat = isCompact ? buttonHeight : (showsChevron ? buttonChevronWidth : buttonAvatarWidth)

        button.configure(account: account, showsChevron: showsChevron)
        button.setWidth(width)
        button.isUserInteractionEnabled = isEnabled && hasAlternativeAccounts
        button.alpha = 1
        barButtonItem.width = width
    }

    public func hasAlternativeAccounts(selectedAccountId: String) -> Bool {
        switchableAccounts.contains { $0.id != selectedAccountId }
    }

    private var switchableAccounts: [MAccount] {
        configuration.switchableAccounts(accountStore: accountStore, balanceDataStore: balanceDataStore)
    }

    private func makeMenuConfiguration() -> ContextMenuConfiguration {
        guard let selectedAccountId, isEnabled else {
            return ContextMenuConfiguration(rootPage: ContextMenuPage(items: []), backdrop: .dimmed(alpha: 0.18))
        }
        return Self.makeMenu(accounts: switchableAccounts, selectedAccountId: selectedAccountId) { [weak self] in self?.onSelect($0) }
    }

    /// The same menu for a screen that offers accounts from a control of its own
    public static func makeMenu(accounts: [MAccount], selectedAccountId: String?, onSelect: @escaping (String) -> Void) -> ContextMenuConfiguration {
        let items: [ContextMenuItem] = accounts.map { account in
            .custom(makeMenuRow(account: account, selectedAccountId: selectedAccountId, onSelect: onSelect))
        }

        return ContextMenuConfiguration(
            rootPage: ContextMenuPage(items: items),
            backdrop: .dimmed(alpha: 0.18),
            style: ContextMenuStyle(minWidth: menuWidth, maxWidth: menuWidth, glassTint: .strong)
        )
    }

    private static func makeMenuRow(account: MAccount, selectedAccountId: String?, onSelect: @escaping (String) -> Void) -> ContextMenuCustomRow {
        .swiftUI(
            id: account.id,
            preferredWidth: menuWidth,
            sizing: .fixed(height: menuRowHeight),
            interaction: .selectable(handler: {
                guard account.id != selectedAccountId else { return }
                onSelect(account.id)
            })
        ) { _ in
            AccountSwitcherMenuRow(
                account: account,
                isSelected: account.id == selectedAccountId
            )
            .padding(.horizontal, menuHorizontalPadding)
            .padding(.vertical, menuVerticalPadding)
            .accessibilityIdentifier("account_switcher_row")
        }
    }
}

private struct AccountSwitcherMenuRow: View {
    var account: MAccount
    var isSelected: Bool

    var body: some View {
        HStack(spacing: 8) {
            AccountMenuCell(accountContext: AccountContext(accountId: account.id))
                .frame(maxWidth: .infinity, alignment: .leading)

            if isSelected {
                Image(systemName: "checkmark")
                    .textStyle(.subheadlineStrong, content: .technical)
                    .foregroundStyle(Color.accentColor)
            }
        }
    }
}

public final class AccountSwitcherButton: UIControl {
    public var chevronTintColor: UIColor = .label {
        didSet { chevronView.tintColor = chevronTintColor }
    }

    private let iconView = IconView(size: buttonIconSize)
    private let chevronView = UIImageView(
        image: UIImage(
            systemName: "chevron.up.chevron.down",
            withConfiguration: UIImage.SymbolConfiguration(
                font: WTypography.uiFont(.caption2Strong, content: .technical)
            )
        )
    )
    private var width: CGFloat = buttonChevronWidth
    private var widthConstraint: NSLayoutConstraint?
    private var iconLeadingConstraint: NSLayoutConstraint?

    override public init(frame: CGRect) {
        super.init(frame: frame)
        setup()
    }

    public required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override public var intrinsicContentSize: CGSize {
        CGSize(width: width, height: buttonHeight)
    }

    override public func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let horizontalOutset = max(0, (buttonMinimumHitWidth - bounds.width) / 2)
        let verticalOutset = max(0, (buttonHeight - bounds.height) / 2)
        return bounds.insetBy(dx: -horizontalOutset, dy: -verticalOutset).contains(point)
    }

    public func configure(account: MAccount?, showsChevron: Bool) {
        iconView.config(with: account)
        chevronView.isHidden = !showsChevron
        setWidth(showsChevron ? buttonChevronWidth : buttonAvatarWidth)
        accessibilityLabel = account?.displayName
    }

    public func setWidth(_ width: CGFloat) {
        guard abs(self.width - width) > 0.5 else { return }
        self.width = width
        frame.size = CGSize(width: width, height: buttonHeight)
        widthConstraint?.constant = width
        iconLeadingConstraint?.constant = chevronView.isHidden ? (width - buttonIconSize) / 2 : 0
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    private func setup() {
        translatesAutoresizingMaskIntoConstraints = false
        frame = CGRect(x: 0, y: 0, width: width, height: buttonHeight)
        isAccessibilityElement = true
        accessibilityTraits = .button
        setContentHuggingPriority(.required, for: .horizontal)
        setContentHuggingPriority(.required, for: .vertical)
        setContentCompressionResistancePriority(.required, for: .horizontal)
        setContentCompressionResistancePriority(.defaultHigh, for: .vertical)

        iconView.translatesAutoresizingMaskIntoConstraints = false
        iconView.isUserInteractionEnabled = false
        addSubview(iconView)

        chevronView.translatesAutoresizingMaskIntoConstraints = false
        chevronView.tintColor = .label
        chevronView.contentMode = .scaleAspectFit
        chevronView.isUserInteractionEnabled = false
        addSubview(chevronView)

        let widthConstraint = widthAnchor.constraint(equalToConstant: buttonChevronWidth)
        self.widthConstraint = widthConstraint
        let iconLeadingConstraint = iconView.leadingAnchor.constraint(equalTo: leadingAnchor)
        self.iconLeadingConstraint = iconLeadingConstraint
        let heightConstraint = heightAnchor.constraint(equalToConstant: buttonHeight)
        // iOS 27's navigation-button host can supply a 36-point height.
        heightConstraint.priority = .defaultHigh

        NSLayoutConstraint.activate([
            widthConstraint,
            heightConstraint,
            iconLeadingConstraint,
            iconView.centerYAnchor.constraint(equalTo: centerYAnchor),
            chevronView.leadingAnchor.constraint(equalTo: iconView.trailingAnchor, constant: 6),
            chevronView.centerYAnchor.constraint(equalTo: centerYAnchor),
            chevronView.widthAnchor.constraint(equalToConstant: 14),
            chevronView.heightAnchor.constraint(equalToConstant: 18),
        ])
    }
}
