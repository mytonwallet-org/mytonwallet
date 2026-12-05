import UIKit
import WalletContext
import WalletCore

private let STATUS_SIZE: CGFloat = 24
private let CLOSE_SIZE: CGFloat = 44

/// A row that follows one long operation where its funds show, and opens the operation's status. One in progress tells
/// what is happening; one that stopped tells where its funds are, with Retry and a button that clears it; one that waits
/// for the user offers the action it waits for. A tap, not a control, opens it, so a drag that starts on it still scrolls
/// the page.
@MainActor
public final class OperationBannerView: UIView {
    public private(set) var data: OperationDisplayData?
    private let statusView = OperationStatusView(size: STATUS_SIZE)
    private let titleLabel = UILabel()
    private let detailLabel = UILabel()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.forward"))
    private let actionButton = UIButton(type: .system)
    private let closeButton = UIButton(type: .system)
    private let crossfade = ContentCrossfade()
    /// From the title's top to the status's bottom, which the status and the chevron center on
    private let textGuide = UILayoutGuide()
    private lazy var titleTrailing = titleLabel.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.sideInset)
    private lazy var detailTrailing = detailLabel.trailingAnchor.constraint(equalTo: titleLabel.trailingAnchor)
    private lazy var actionBelowClose = actionButton.topAnchor.constraint(greaterThanOrEqualTo: topAnchor,
                                                                          constant: Metrics.actionTopBelowClose)
    /// No button: the banner ends under the status
    private lazy var plainLayout = [bottomAnchor.constraint(equalTo: detailLabel.bottomAnchor, constant: Metrics.bottomInset)]
    /// The button on a row of its own, under the close button
    private lazy var stackedLayout = [
        actionButton.topAnchor.constraint(greaterThanOrEqualTo: detailLabel.bottomAnchor, constant: 8),
        actionButton.topAnchor.constraint(equalTo: detailLabel.bottomAnchor, constant: 8).withPriority(.defaultHigh),
        bottomAnchor.constraint(equalTo: actionButton.bottomAnchor, constant: Metrics.actionInset),
    ]
    /// The button beside the status's last line, which wraps before it, so the banner stays low. A button kept under the
    /// close button stands lower than that line, and the banner grows under it, the texts and the status in its middle.
    private lazy var besideLayout = [
        textGuide.centerYAnchor.constraint(equalTo: centerYAnchor).withPriority(.defaultHigh),
        detailLabel.trailingAnchor.constraint(lessThanOrEqualTo: actionButton.leadingAnchor, constant: -10),
        detailLabel.trailingAnchor.constraint(equalTo: actionButton.leadingAnchor, constant: -10).withPriority(.defaultHigh),
        actionButton.bottomAnchor.constraint(greaterThanOrEqualTo: detailLabel.bottomAnchor),
        actionButton.bottomAnchor.constraint(equalTo: detailLabel.bottomAnchor).withPriority(.defaultLow),
        bottomAnchor.constraint(greaterThanOrEqualTo: detailLabel.bottomAnchor, constant: Metrics.besideTextInset),
        bottomAnchor.constraint(greaterThanOrEqualTo: actionButton.bottomAnchor, constant: Metrics.besideTextInset),
        bottomAnchor.constraint(equalTo: detailLabel.bottomAnchor, constant: Metrics.besideTextInset).withPriority(.defaultLow),
    ]
    private var isActionBeside = false

    /// As the banners on the wallet home that offer a better staking
    private enum Metrics {
        static let topInset: CGFloat = 14
        static let bottomInset: CGFloat = 16
        static let sideInset: CGFloat = 16
        static let closeInset: CGFloat = 5
        /// The title's room before the close button
        static let closeReserve: CGFloat = 30
        /// 15 pt under the close button's cross; a banner whose texts would bring the button closer grows instead
        static let actionTopBelowClose: CGFloat = closeInset + CLOSE_SIZE / 2 + closeGlyphSize / 2 + 15
        static let closeGlyphSize: CGFloat = 12
        static let actionInset: CGFloat = 12
        /// Above and below the texts of a banner with its button beside them, and under that button
        static let besideTextInset: CGFloat = 15
        static let actionHeight: CGFloat = 30
        /// The most of the texts' width a button beside the status takes; a longer one gets its own row
        static let besideActionShare: CGFloat = 0.4
    }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .air.groupedItem
        layer.cornerRadius = S.homeInsetSectionCornerRadius
        layer.cornerCurve = .continuous
        titleLabel.textColor = .label
        titleLabel.numberOfLines = 0
        detailLabel.numberOfLines = 0
        // The texts keep their height, so a button pushed below the close button never stretches them apart
        for label in [titleLabel, detailLabel] {
            label.setContentHuggingPriority(.required, for: .vertical)
            label.setContentCompressionResistancePriority(.required, for: .vertical)
            // Lines fill as far as they go: the standard strategy would push a word down to keep the last one company
            label.lineBreakStrategy = []
        }
        chevron.tintColor = .air.secondaryLabel
        chevron.preferredSymbolConfiguration = .init(pointSize: 13, weight: .semibold)
        chevron.setContentHuggingPriority(.required, for: .horizontal)
        var configuration = UIButton.Configuration.filled()
        configuration.cornerStyle = .capsule
        configuration.baseForegroundColor = .tintColor
        configuration.baseBackgroundColor = .tintColor.withAlphaComponent(0.1)
        configuration.contentInsets = .init(top: 0, leading: 12, bottom: 0, trailing: 12)
        configuration.titleTextAttributesTransformer = .init { attributes in
            var attributes = attributes
            attributes.font = WTypography.uiFont(.supportingBold)
            return attributes
        }
        actionButton.configuration = configuration
        // The button keeps its size whatever the texts beside it ask
        for axis: NSLayoutConstraint.Axis in [.horizontal, .vertical] {
            actionButton.setContentHuggingPriority(.required, for: axis)
            actionButton.setContentCompressionResistancePriority(.required, for: axis)
        }
        actionButton.addAction(UIAction { [weak self] _ in self?.performAction() }, for: .touchUpInside)
        // The close button of the banners on the wallet home, which offer a better staking
        closeButton.setImage(UIImage.airBundle("PromotionClose").withRenderingMode(.alwaysOriginal), for: .normal)
        closeButton.accessibilityLabel = lang("Close")
        closeButton.addAction(UIAction { [weak self] _ in self?.close() }, for: .touchUpInside)
        // The button over the close button's touch area where they meet, as it stands just under the cross
        for view in [statusView, titleLabel, detailLabel, chevron, closeButton, actionButton] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        addLayoutGuide(textGuide)
        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(greaterThanOrEqualTo: topAnchor, constant: Metrics.topInset),
            titleLabel.topAnchor.constraint(equalTo: topAnchor, constant: Metrics.topInset).withPriority(.defaultLow),
            titleLabel.leadingAnchor.constraint(equalTo: statusView.trailingAnchor, constant: 12),
            titleTrailing,
            detailLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 3),
            detailLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            textGuide.topAnchor.constraint(equalTo: titleLabel.topAnchor),
            textGuide.bottomAnchor.constraint(equalTo: detailLabel.bottomAnchor),
            statusView.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Metrics.sideInset),
            statusView.centerYAnchor.constraint(equalTo: textGuide.centerYAnchor),
            statusView.widthAnchor.constraint(equalToConstant: STATUS_SIZE),
            statusView.heightAnchor.constraint(equalToConstant: STATUS_SIZE),
            chevron.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.sideInset),
            chevron.centerYAnchor.constraint(equalTo: textGuide.centerYAnchor),
            closeButton.topAnchor.constraint(equalTo: topAnchor, constant: Metrics.closeInset),
            closeButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.closeInset),
            closeButton.widthAnchor.constraint(equalToConstant: CLOSE_SIZE),
            closeButton.heightAnchor.constraint(equalToConstant: CLOSE_SIZE),
            // As the Withdraw pill of the Futures balance: 30 pt high, 12 pt from the banner's edges
            actionButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Metrics.actionInset),
            actionButton.heightAnchor.constraint(equalToConstant: Metrics.actionHeight),
            actionButton.leadingAnchor.constraint(greaterThanOrEqualTo: titleLabel.leadingAnchor),
        ] + plainLayout + [detailTrailing])
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap)))
        isAccessibilityElement = true
        accessibilityTraits = .button
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public override func layoutSubviews() {
        super.layoutSubviews()
        // The texts' width decides whether the button fits beside the status
        if updateActionLayout() { super.layoutSubviews() }
    }

    /// Puts the button beside the status's last line when it takes little of the texts' width, as the banners of a
    /// better staking do, and else on a row of its own. Whether the layout changed.
    @discardableResult func updateActionLayout(forWidth proposedWidth: CGFloat? = nil) -> Bool {
        let hasAction = !actionButton.isHidden
        let width = proposedWidth ?? (bounds.width > 0 ? bounds.width : window?.bounds.width ?? 0)
        let textsWidth = width - 2 * Metrics.sideInset - STATUS_SIZE - 12
        let isBeside = hasAction && actionButton.intrinsicContentSize.width <= textsWidth * Metrics.besideActionShare
        let layout = hasAction ? (isBeside ? besideLayout : stackedLayout) : plainLayout
        guard !layout.allSatisfy(\.isActive) || isBeside != isActionBeside else { return false }
        isActionBeside = isBeside
        NSLayoutConstraint.deactivate(plainLayout + stackedLayout + besideLayout + [detailTrailing])
        NSLayoutConstraint.activate(layout + (isBeside ? [] : [detailTrailing]))
        return true
    }

    /// Only the buttons take touches of their own, so a touch anywhere else on the row highlights it
    public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let hit = super.hitTest(point, with: event) else { return nil }
        if hit.isDescendant(of: actionButton) || hit.isDescendant(of: closeButton) { return hit }
        return self
    }

    public override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesBegan(touches, with: event)
        setHighlighted(true)
    }

    public override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesEnded(touches, with: event)
        setHighlighted(false)
    }

    public override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesCancelled(touches, with: event)
        setHighlighted(false)
    }

    /// A banner that changes in place crossfades, as its operation moves on
    public func configure(_ data: OperationDisplayData, animated: Bool) {
        let previous = self.data
        self.data = data
        let isAnimated = animated && previous?.id == data.id && previous != data && window != nil
        titleLabel.applyTextStyle(.calloutEmphasized)
        detailLabel.applyTextStyle(.supporting)
        let actionTitle = Self.makeActionTitle(data)
        statusView.configure(phase: data.phase, progress: data.progress, animated: isAnimated)
        crossfade.apply(to: self, animated: isAnimated) { [self] in
            titleLabel.text = data.title
            detailLabel.text = data.status
            detailLabel.textColor = OperationCardView.makeStatusColor(data.phase)
            chevron.isHidden = actionTitle != nil
            actionButton.configuration?.title = actionTitle
            // The title sizes the button now, so the texts beside it can't take its room in the same layout
            actionButton.updateConfiguration()
            actionButton.invalidateIntrinsicContentSize()
            actionButton.isHidden = actionTitle == nil
            closeButton.isHidden = data.phase != .failed
            actionBelowClose.isActive = actionTitle != nil && data.phase == .failed
            titleTrailing.constant = -Metrics.sideInset - (data.phase == .failed ? Metrics.closeReserve
                : actionTitle == nil ? chevron.intrinsicContentSize.width + 12 : 0)
            updateActionLayout()
        }
        accessibilityLabel = [data.title, data.status].joined(separator: ", ")
        accessibilityIdentifier = "operations.banner." + data.id
        var actions: [UIAccessibilityCustomAction] = []
        if let actionTitle {
            actions.append(UIAccessibilityCustomAction(name: actionTitle) { [weak self] _ in
                self?.performAction()
                return true
            })
        }
        if data.phase == .failed {
            actions.append(UIAccessibilityCustomAction(name: lang("Close")) { [weak self] _ in
                self?.close()
                return true
            })
        }
        accessibilityCustomActions = actions
    }

    private func setHighlighted(_ isHighlighted: Bool) {
        backgroundColor = isHighlighted ? .air.highlight : .air.groupedItem
    }

    @objc private func handleTap() {
        guard let data else { return }
        AppActions.showOperation(id: data.id)
    }

    public override func accessibilityActivate() -> Bool {
        handleTap()
        return true
    }

    private func performAction() {
        guard let data else { return }
        if data.phase == .failed {
            AppActions.retryOperation(id: data.id)
        } else {
            AppActions.continueOperation(id: data.id)
        }
    }

    /// Clears an operation that stopped, whose funds stay where it left them
    private func close() {
        guard let data else { return }
        AppActions.continueOperation(id: data.id)
    }

    /// An operation that stopped is retried, and one that waits for the user offers what it waits for
    private static func makeActionTitle(_ data: OperationDisplayData) -> String? {
        switch data.phase {
        case .failed: lang("Retry")
        case .needsAction: data.actionTitle
        case .inProgress, .completed: nil
        }
    }
}

/// A banner filling a collection view cell, which resizes when the banner takes another number of lines
public final class OperationBannerCell: UICollectionViewCell {
    public let banner = OperationBannerView()

    public override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.addStretchedToBounds(subview: banner)
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public func configure(_ data: OperationDisplayData) {
        let previous = banner.data
        banner.configure(data, animated: window != nil)
        guard previous != data else { return }
        // UIKit ignores a resize asked for while it reconfigures the cell
        Task { [weak self] in self?.invalidateIntrinsicContentSize() }
    }

    public override func preferredLayoutAttributesFitting(_ layoutAttributes: UICollectionViewLayoutAttributes) -> UICollectionViewLayoutAttributes {
        let attributes = layoutAttributes.copy() as! UICollectionViewLayoutAttributes
        // The banner's width decides whether its button fits beside its status
        banner.updateActionLayout(forWidth: attributes.size.width)
        let target = CGSize(width: attributes.size.width, height: UIView.layoutFittingCompressedSize.height)
        attributes.size.height = ceil(contentView.systemLayoutSizeFitting(target, withHorizontalFittingPriority: .required,
                                                                         verticalFittingPriority: .fittingSizeLevel).height)
        return attributes
    }
}

/// The banners of a page's long operations, at its top; hidden while there are none
@MainActor
public final class OperationBannerStackView: UIView {
    private let stack = UIStackView()

    public override init(frame: CGRect) {
        super.init(frame: frame)
        stack.axis = .vertical
        stack.spacing = 16
        addStretchedToBounds(subview: stack)
        isHidden = true
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// A banner that follows the same operation changes in place. On screen, a banner fades in and out while what is
    /// around it moves to make or close its room.
    public func configure(_ banners: [OperationDisplayData]) {
        let isAnimated = window != nil && !UIAccessibility.isReduceMotionEnabled
        var views = stack.arrangedSubviews.compactMap { $0 as? OperationBannerView }
        var added: [OperationBannerView] = []
        for (index, data) in banners.enumerated() {
            let view: OperationBannerView
            if let existing = views.firstIndex(where: { $0.data?.id == data.id }) {
                view = views.remove(at: existing)
                if view.isHidden { added.append(view) }
            } else {
                view = OperationBannerView()
                added.append(view)
                if isAnimated {
                    view.isHidden = true
                    view.alpha = 0
                }
            }
            view.configure(data, animated: true)
            stack.insertArrangedSubview(view, at: index)
        }
        let removed = views
        guard isAnimated else {
            removed.forEach { $0.removeFromSuperview() }
            added.forEach { $0.isHidden = false; $0.alpha = 1 }
            isHidden = banners.isEmpty
            alpha = 1
            return
        }
        if isHidden, !banners.isEmpty {
            alpha = 0
            isHidden = false
            // The stack takes its banners' size before it opens, so they don't grow from nothing
            layoutIfNeeded()
        }
        let layoutRoot = sequence(first: self as UIView, next: { $0.superview }).dropFirst().lazy.compactMap { $0 as? UIScrollView }.first
            ?? superview
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction]) {
            added.forEach { $0.isHidden = false; $0.alpha = 1 }
            removed.forEach { $0.isHidden = true; $0.alpha = 0 }
            if banners.isEmpty { self.alpha = 0 } else { self.alpha = 1 }
            layoutRoot?.layoutIfNeeded()
        } completion: { _ in
            // A banner that came back meanwhile stays
            removed.filter(\.isHidden).forEach { $0.removeFromSuperview() }
            if self.stack.arrangedSubviews.allSatisfy(\.isHidden) {
                self.isHidden = true
                self.alpha = 1
                layoutRoot?.layoutIfNeeded()
            }
        }
    }
}
