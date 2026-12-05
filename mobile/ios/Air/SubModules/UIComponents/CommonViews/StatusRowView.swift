import SwiftUI
import UIKit
import WalletContext

/// A lasting limit on what a screen offers, in one line that opens its explanation or retries
public struct StatusRowDisplayData: Equatable {
    public enum Accessory: Equatable {
        /// A chevron, and the explanation a tap shows
        case info(title: String, message: String)
        /// A pill with this title, which a tap acts on
        case action(String)
        /// Nothing to tap: the row only tells
        case plain
    }

    public enum Tone: Equatable {
        case neutral, warning
    }

    public var symbol: String
    public var title: String
    public var detail: String?
    public var tone: Tone
    public var accessory: Accessory
    /// The action is running, so a spinner takes the button's place
    public var isBusy: Bool

    public init(symbol: String, title: String, detail: String? = nil, tone: Tone = .neutral, accessory: Accessory, isBusy: Bool = false) {
        self.symbol = symbol
        self.title = title
        self.detail = detail
        self.tone = tone
        self.accessory = accessory
        self.isBusy = isBusy
    }
}

public final class StatusRowView: UIControl {
    public var onSelect: (() -> Void)?
    private let icon = UIImageView()
    private let titleLabel = UILabel()
    private let detailLabel = UILabel()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
    private let actionPill = UIView()
    private let actionLabel = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let crossfade = ContentCrossfade()
    /// Hold the accessory to the pill's size, which a row with a chevron leaves out
    private var pillSizeConstraints: [NSLayoutConstraint] = []
    private var configured: StatusRowDisplayData?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .air.groupedItem
        layer.cornerRadius = S.homeInsetSectionCornerRadius
        layer.cornerCurve = .continuous
        icon.contentMode = .scaleAspectFit
        icon.preferredSymbolConfiguration = .init(pointSize: 17, weight: .medium)
        icon.setContentHuggingPriority(.required, for: .horizontal)
        titleLabel.textColor = .label
        titleLabel.numberOfLines = 0
        detailLabel.textColor = .air.secondaryLabel
        detailLabel.numberOfLines = 0
        chevron.tintColor = .air.secondaryLabel
        chevron.preferredSymbolConfiguration = .init(pointSize: 13, weight: .semibold)
        chevron.setContentHuggingPriority(.required, for: .horizontal)
        // As the Withdraw pill of Futures and the other actions in a row
        actionPill.backgroundColor = .tintColor.withAlphaComponent(0.1)
        actionPill.layer.cornerRadius = 15
        actionLabel.textColor = .tintColor
        actionLabel.setContentHuggingPriority(.required, for: .horizontal)
        actionLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        actionLabel.translatesAutoresizingMaskIntoConstraints = false
        actionPill.addSubview(actionLabel)
        spinner.color = .tintColor
        let texts = UIStackView(arrangedSubviews: [titleLabel, detailLabel])
        texts.axis = .vertical
        texts.spacing = 1
        let accessory = UIView()
        accessory.setContentHuggingPriority(.required, for: .horizontal)
        for view in [chevron, actionPill, spinner] {
            view.translatesAutoresizingMaskIntoConstraints = false
            accessory.addSubview(view)
        }
        let row = UIStackView(arrangedSubviews: [icon, texts, accessory])
        row.spacing = 12
        row.alignment = .center
        row.isUserInteractionEnabled = false
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: topAnchor, constant: 12),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -12),
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            icon.widthAnchor.constraint(equalToConstant: 24),
            accessory.widthAnchor.constraint(greaterThanOrEqualTo: chevron.widthAnchor),
            accessory.heightAnchor.constraint(greaterThanOrEqualTo: spinner.heightAnchor),
            chevron.trailingAnchor.constraint(equalTo: accessory.trailingAnchor),
            chevron.centerYAnchor.constraint(equalTo: accessory.centerYAnchor),
            actionPill.trailingAnchor.constraint(equalTo: accessory.trailingAnchor),
            actionPill.centerYAnchor.constraint(equalTo: accessory.centerYAnchor),
            actionPill.heightAnchor.constraint(equalToConstant: 30),
            actionLabel.leadingAnchor.constraint(equalTo: actionPill.leadingAnchor, constant: 12),
            actionLabel.trailingAnchor.constraint(equalTo: actionPill.trailingAnchor, constant: -12),
            actionLabel.centerYAnchor.constraint(equalTo: actionPill.centerYAnchor),
            spinner.centerXAnchor.constraint(equalTo: actionPill.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: actionPill.centerYAnchor),
        ])
        pillSizeConstraints = [
            accessory.widthAnchor.constraint(greaterThanOrEqualTo: actionPill.widthAnchor),
            accessory.heightAnchor.constraint(greaterThanOrEqualTo: actionPill.heightAnchor),
        ]
        addAction(UIAction { [weak self] _ in self?.onSelect?() }, for: .touchUpInside)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public override var isHighlighted: Bool {
        didSet { backgroundColor = isHighlighted ? .air.highlight : .air.groupedItem }
    }

    /// A row that changes in place crossfades, and one that becomes busy swaps its pill's title for the spinner the same way
    public func configure(_ data: StatusRowDisplayData, animated: Bool) {
        let isChanged = configured != nil && configured != data
        configured = data
        titleLabel.applyTextStyle(.calloutEmphasized)
        detailLabel.applyTextStyle(.supporting)
        actionLabel.applyTextStyle(.supportingBold)
        crossfade.apply(to: self, animated: animated && isChanged) { [self] in
            icon.image = UIImage(systemName: data.symbol)
            icon.tintColor = data.tone == .warning ? .systemOrange : .air.secondaryLabel
            titleLabel.text = data.title
            detailLabel.text = data.detail
            detailLabel.isHidden = data.detail == nil
            switch data.accessory {
            case .info:
                chevron.isHidden = false
                actionPill.isHidden = true
                NSLayoutConstraint.deactivate(pillSizeConstraints)
                spinner.stopAnimating()
            case .plain:
                chevron.isHidden = true
                actionPill.isHidden = true
                NSLayoutConstraint.deactivate(pillSizeConstraints)
                spinner.stopAnimating()
            case .action(let title):
                chevron.isHidden = true
                actionLabel.text = title
                actionLabel.alpha = data.isBusy ? 0 : 1
                actionPill.isHidden = false
                NSLayoutConstraint.activate(pillSizeConstraints)
                if data.isBusy { spinner.startAnimating() } else { spinner.stopAnimating() }
            }
        }
        isEnabled = !data.isBusy
        isUserInteractionEnabled = data.accessory != .plain
        accessibilityTraits = data.accessory == .plain ? .staticText : .button
        accessibilityLabel = [data.title, data.detail].compactMap { $0 }.joined(separator: ", ")
        if case .action(let title) = data.accessory { accessibilityHint = title } else { accessibilityHint = nil }
    }
}

/// A status row filling a collection view cell, which resizes when a status takes another number of lines
public final class StatusRowCell: UICollectionViewCell {
    public var onSelect: (() -> Void)?
    public let row = StatusRowView()
    private var configured: StatusRowDisplayData?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.addStretchedToBounds(subview: row)
        row.onSelect = { [weak self] in self?.onSelect?() }
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public func configure(_ data: StatusRowDisplayData) {
        row.configure(data, animated: window != nil)
        guard data != configured else { return }
        configured = data
        // A new status can take another number of lines, and UIKit ignores a resize asked for while it reconfigures the cell
        Task { [weak self] in self?.invalidateIntrinsicContentSize() }
    }

    public override func preferredLayoutAttributesFitting(_ layoutAttributes: UICollectionViewLayoutAttributes) -> UICollectionViewLayoutAttributes {
        let attributes = layoutAttributes.copy() as! UICollectionViewLayoutAttributes
        let target = CGSize(width: attributes.size.width, height: UIView.layoutFittingCompressedSize.height)
        attributes.size.height = ceil(contentView.systemLayoutSizeFitting(target, withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height)
        return attributes
    }
}

/// A status row in SwiftUI, as wide as offered and as tall as its lines
public struct StatusRow: UIViewRepresentable {
    private let data: StatusRowDisplayData
    private let onSelect: (() -> Void)?

    public init(_ data: StatusRowDisplayData, onSelect: (() -> Void)? = nil) {
        self.data = data
        self.onSelect = onSelect
    }

    public func makeUIView(context: Context) -> StatusRowView {
        StatusRowView()
    }

    public func updateUIView(_ view: StatusRowView, context: Context) {
        view.onSelect = onSelect
        view.configure(data, animated: context.transaction.animation != nil)
    }

    public func sizeThatFits(_ proposal: ProposedViewSize, uiView: StatusRowView, context: Context) -> CGSize? {
        let width = proposal.width ?? uiView.bounds.width
        let height = uiView.systemLayoutSizeFitting(CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
                                                    withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
        return CGSize(width: width, height: ceil(height))
    }
}
