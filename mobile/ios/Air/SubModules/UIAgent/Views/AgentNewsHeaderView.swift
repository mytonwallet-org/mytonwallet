import UIKit
import UIComponents
import WalletContext

/// The header of the News tab over its feed: the feed's pinned digests with the switch to the digests at their end,
/// once the feed has digests to pin, the same while it shows all news and the digests alone. Without them the header
/// collapses, so the feed starts right under the bar.
@MainActor
final class AgentNewsHeaderView: UIView {
    static let height = AgentNewsPinnedDigestBar.height + 2 * Metrics.rowVerticalInset
    static let collapseDuration: TimeInterval = 0.25

    private enum Metrics {
        static let rowVerticalInset: CGFloat = 4
        static let sideInset: CGFloat = 16
        static let toggleSize: CGFloat = 36
        /// The target in the switch, as large as on Android and the web
        static let toggleSymbolSize: CGFloat = 24
        static let toggleInset: CGFloat = 7
        /// The text of the pinned digests ends this far before the switch
        static let toggleSpacing: CGFloat = 4
    }

    /// A tap on the switch, which turns the feed to the digests alone or back to all news
    var onToggleDigests: (() -> Void)?
    /// The header collapsed or opened again, for the tab to move the feed's top with it
    var onCollapseChange: (() -> Void)?

    /// The header has no row to show, as when the feed has no digests to pin
    private(set) var isCollapsed = true
    /// The header's height now: its row's while the row shows, and none while it is collapsed
    var currentHeight: CGFloat { isCollapsed ? 0 : Self.height }

    private let pinnedBarContainer = UIView()
    private weak var pinnedBar: AgentNewsPinnedDigestBar?
    private let digestsToggle = AgentNewsBarButton(
        symbol: AgentNewsAppearance.makeDigestImage(size: Metrics.toggleSymbolSize, lineWidth: 1.8),
        accessibilityLabel: lang("$agent_news_view_digests"),
        accessibilityIdentifier: "AgentNewsDigestsToggle"
    )
    private var isPinnedBarAvailable = false
    private lazy var heightConstraint = heightAnchor.constraint(equalToConstant: currentHeight)

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "AgentNewsHeader"
        addSubview(pinnedBarContainer)
        digestsToggle.addAction(UIAction { [weak self] _ in self?.onToggleDigests?() }, for: .touchUpInside)
        addSubview(digestsToggle)
        updateRow()
        heightConstraint.isActive = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Takes the feed's bar of pinned digests into the header, in place of the bar of a feed it held before
    func hostPinnedBar(_ bar: AgentNewsPinnedDigestBar) {
        pinnedBar?.removeFromSuperview()
        bar.removeFromSuperview()
        bar.translatesAutoresizingMaskIntoConstraints = true
        bar.trailingAccessorySpace = Metrics.toggleSize + Metrics.toggleInset + Metrics.toggleSpacing
        pinnedBarContainer.addSubview(bar)
        pinnedBar = bar
        updateRow()
        setNeedsLayout()
    }

    func setDigestsSelected(_ isSelected: Bool) {
        guard isSelected != digestsToggle.isSelected else { return }
        digestsToggle.isSelected = isSelected
        updateRow()
    }

    /// The pinned digests show once the feed has digests, or their skeletons while it looks for them, and otherwise the
    /// header collapses
    func setPinnedDigestsAvailable(_ isAvailable: Bool) {
        isPinnedBarAvailable = isAvailable
        updateRow()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let barFrame = CGRect(
            x: Metrics.sideInset,
            y: Metrics.rowVerticalInset,
            width: max(0, bounds.width - 2 * Metrics.sideInset),
            height: AgentNewsPinnedDigestBar.height
        )
        pinnedBarContainer.frame = getDirectionalFrame(barFrame)
        pinnedBar?.frame = pinnedBarContainer.bounds
        let toggleFrame = CGRect(
            x: barFrame.maxX - Metrics.toggleInset - Metrics.toggleSize,
            y: barFrame.midY - Metrics.toggleSize / 2,
            width: Metrics.toggleSize,
            height: Metrics.toggleSize
        )
        digestsToggle.frame = getDirectionalFrame(toggleFrame)
    }

    /// The pinned digests show once the feed has digests, or their skeletons while it loads them, and otherwise the
    /// header collapses. The switch shows with the digests, and stays while the digests show, as the way back to the
    /// news.
    private func updateRow() {
        let isShowingDigests = digestsToggle.isSelected
        let showsBar = isPinnedBarAvailable || isShowingDigests
        let isCollapseChanging = isCollapsed == showsBar
        let changes = {
            self.pinnedBarContainer.isHidden = !showsBar
            // The digests' skeletons have no digests to switch to yet
            self.digestsToggle.isHidden = !showsBar || self.pinnedBar?.isPlaceholder == true && !isShowingDigests
        }
        // The row fades as the header collapses or opens on the screen
        if isCollapseChanging, window != nil, UIView.areAnimationsEnabled {
            UIView.transition(
                with: self,
                duration: Self.collapseDuration,
                options: [.transitionCrossDissolve, .allowUserInteraction],
                animations: changes
            )
        } else {
            changes()
        }
        setNeedsLayout()
        guard isCollapseChanging else { return }
        isCollapsed = !showsBar
        heightConstraint.constant = currentHeight
        onCollapseChange?()
    }

    private func getDirectionalFrame(_ frame: CGRect) -> CGRect {
        guard effectiveUserInterfaceLayoutDirection == .rightToLeft else { return frame }
        return CGRect(x: bounds.width - frame.maxX, y: frame.minY, width: frame.width, height: frame.height)
    }
}

/// A round button at the end of the header's bar, as Telegram's panel buttons: the switch to the digests with a target,
/// lit while the feed shows the digests and drawn without its circle while it doesn't
@MainActor
final class AgentNewsBarButton: UIButton {
    /// The space around the switch that still takes a tap on it, to the bar's height
    private static let touchOutset = UIEdgeInsets(top: -7, left: -4, bottom: -7, right: -4)
    private static let selectionDuration: TimeInterval = 0.2
    private static let highlightedAlpha: CGFloat = 0.6

    private let symbol: UIImage?

    init(symbol: UIImage?, accessibilityLabel: String, accessibilityIdentifier: String) {
        self.symbol = symbol
        super.init(frame: .zero)
        self.accessibilityIdentifier = accessibilityIdentifier
        self.accessibilityLabel = accessibilityLabel
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var isSelected: Bool {
        didSet {
            guard isSelected != oldValue else { return }
            UIView.transition(
                with: self, duration: Self.selectionDuration, options: [.transitionCrossDissolve, .allowUserInteraction]
            ) {
                self.updateColors()
            }
        }
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? Self.highlightedAlpha : 1 }
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.inset(by: Self.touchOutset).contains(point)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        updateColors()
    }

    private func updateColors() {
        backgroundColor = isSelected ? tintColor : .clear
        setImage(symbol?.withTintColor(isSelected ? .white : tintColor, renderingMode: .alwaysOriginal), for: .normal)
        accessibilityTraits = isSelected ? [.button, .selected] : .button
    }
}
