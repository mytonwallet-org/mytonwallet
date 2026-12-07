import Kingfisher
import UIKit
import WalletContext

/// A small glass card that follows one long operation, as the in-progress sections show it
@MainActor
public final class OperationCardView: UIView {
    public static let height: CGFloat = 92
    public static let cornerRadius: CGFloat = 22
    public var onAction: (() -> Void)?
    private let surface = GlassCardSurface(cornerRadius: OperationCardView.cornerRadius)
    private let imageView = UIImageView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let statusLabel = UILabel()
    private let statusView = OperationStatusView(size: 20)
    private let actionButton = UIButton(type: .system)
    private var data: OperationDisplayData?
    /// The operation the card follows
    public var operationId: String? { data?.id }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addStretchedToBounds(subview: surface)
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.layer.cornerRadius = 10
        imageView.layer.cornerCurve = .continuous
        imageView.backgroundColor = .air.groupedBackground
        titleLabel.applyTextStyle(.subheadlineStrong)
        titleLabel.textColor = .label
        subtitleLabel.applyTextStyle(.footnote)
        subtitleLabel.textColor = .air.secondaryLabel
        statusLabel.applyTextStyle(.footnote, content: .technical)
        var configuration = UIButton.Configuration.filled()
        configuration.cornerStyle = .capsule
        configuration.contentInsets = .init(top: 5, leading: 11, bottom: 5, trailing: 11)
        configuration.titleTextAttributesTransformer = .init { attributes in
            var attributes = attributes
            attributes.font = WTypography.uiFont(.footnoteStrong)
            return attributes
        }
        actionButton.configuration = configuration
        actionButton.addAction(UIAction { [weak self] _ in self?.onAction?() }, for: .touchUpInside)
        actionButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        actionButton.setContentHuggingPriority(.required, for: .horizontal)
        statusLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let content = surface.content
        for view in [imageView, titleLabel, subtitleLabel, statusView, statusLabel, actionButton] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            imageView.topAnchor.constraint(equalTo: content.topAnchor, constant: 14),
            imageView.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 14),
            imageView.widthAnchor.constraint(equalToConstant: 36),
            imageView.heightAnchor.constraint(equalToConstant: 36),
            titleLabel.topAnchor.constraint(equalTo: imageView.topAnchor, constant: -1),
            titleLabel.leadingAnchor.constraint(equalTo: imageView.trailingAnchor, constant: 10),
            titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: statusView.leadingAnchor, constant: -8),
            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 1),
            subtitleLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            subtitleLabel.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            statusView.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            statusView.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -14),
            statusView.widthAnchor.constraint(equalToConstant: 20),
            statusView.heightAnchor.constraint(equalToConstant: 20),
            statusLabel.leadingAnchor.constraint(equalTo: imageView.leadingAnchor),
            statusLabel.centerYAnchor.constraint(equalTo: actionButton.centerYAnchor),
            statusLabel.trailingAnchor.constraint(lessThanOrEqualTo: actionButton.leadingAnchor, constant: -8),
            actionButton.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -12),
            actionButton.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -10),
            actionButton.heightAnchor.constraint(equalToConstant: 26),
        ])
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    public func configure(_ data: OperationDisplayData, animated: Bool) {
        let previous = self.data
        self.data = data
        let isAnimated = animated && previous?.id == data.id && window != nil
        if previous?.image != data.image {
            // Futures markets have SVG icons; the processor passes any other image through
            imageView.kf.setImage(with: data.image, options: [.transition(.fade(0.15)), .processor(SVGImageProcessor.default),
                                                              .cacheSerializer(SVGImageProcessor.cacheSerializer)])
        }
        set(titleLabel, data.title, animated: isAnimated)
        set(subtitleLabel, data.subtitle, animated: isAnimated)
        set(statusLabel, data.status, animated: isAnimated)
        statusView.configure(phase: data.phase, progress: data.progress, animated: isAnimated)
        let statusColor = Self.makeStatusColor(data.phase)
        let action = data.actionTitle
        let applyAction = {
            self.statusLabel.textColor = statusColor
            self.actionButton.alpha = action == nil ? 0 : 1
            self.actionButton.transform = action == nil ? CGAffineTransform(scaleX: 0.8, y: 0.8) : .identity
        }
        if let action {
            actionButton.configuration?.title = action
            actionButton.configuration?.baseForegroundColor = data.phase == .needsAction ? .white : .label
            actionButton.configuration?.baseBackgroundColor = data.phase == .needsAction ? .tintColor : .air.groupedBackground
        }
        actionButton.isUserInteractionEnabled = action != nil
        if isAnimated, previous?.actionTitle != action || previous?.phase != data.phase {
            UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0,
                           options: [.beginFromCurrentState, .allowUserInteraction], animations: applyAction)
        } else {
            UIView.performWithoutAnimation(applyAction)
        }
        accessibilityLabel = [data.title, data.subtitle, data.status].joined(separator: ", ")
    }

    private func set(_ label: UILabel, _ text: String, animated: Bool) {
        guard label.text != text else { return }
        guard animated else {
            label.text = text
            return
        }
        UIView.transition(with: label, duration: 0.25, options: [.transitionCrossDissolve, .beginFromCurrentState]) {
            label.text = text
        }
    }

    static func makeStatusColor(_ phase: OperationDisplayData.Phase) -> UIColor {
        switch phase {
        case .inProgress: .air.secondaryLabel
        case .needsAction: .tintColor
        case .completed: .air.positiveAmount
        case .failed: .air.error
        }
    }
}
