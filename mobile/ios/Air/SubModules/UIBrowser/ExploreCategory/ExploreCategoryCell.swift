import Kingfisher
import UIComponents
import UIKit
import WalletContext
import WalletCore

final class ExploreCategoryCell: UICollectionViewListCell {
    static let iconSize: CGFloat = 88
    static let iconCornerRadius: CGFloat = 23

    private let iconView = UIImageView()
    private lazy var iconContainer = makeIconContainer()
    /// The glass behind the icon, which rows have from iOS 26, and its effect while shown
    private var iconGlass: (view: UIVisualEffectView, effect: UIVisualEffect)?
    private let titleLabel = UILabel()
    private let telegramView = UIImageView(image: UIImage.airBundle("TelegramLogo20").withRenderingMode(.alwaysTemplate))
    private lazy var titleStack = UIStackView(arrangedSubviews: [titleLabel, telegramView])
    private let descriptionLabel = UILabel()
    private let openButton = UIButton(type: .system)
    private let separator = UIView()
    private var openAction: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Hides the icon's picture, leaving its glass, where the row has one, to show without it
    var isIconHidden: Bool {
        get { iconView.isHidden }
        set { iconView.isHidden = newValue }
    }

    /// Hides the line under the row, as the list ends without one
    var isSeparatorHidden: Bool {
        get { separator.isHidden }
        set { separator.isHidden = newValue }
    }

    /// Takes the glass from behind the icon, where rows have one
    func hideIconGlass() {
        iconGlass?.view.effect = nil
    }

    /// Brings the glass back behind the icon over `duration`
    func showIconGlass(over duration: TimeInterval) {
        guard let iconGlass else { return }
        UIView.animate(withDuration: duration) {
            iconGlass.view.effect = iconGlass.effect
        }
    }

    /// The icon's frame in the cell's coordinates
    var iconFrame: CGRect { iconContainer.convert(iconContainer.bounds, to: self) }

    var iconImage: UIImage? { iconView.image }

    /// The title, description, button and separator beside the icon
    var detailViews: [UIView] { [titleStack, descriptionLabel, openButton, separator] }

    func configure(site: ApiSite, openAction: @escaping () -> Void) {
        self.openAction = openAction
        iconView.kf.setImage(with: URL(string: site.icon))
        titleLabel.text = site.name
        descriptionLabel.text = site.description
        telegramView.isHidden = site.tgUrl == nil
        openButton.accessibilityLabel = "\(lang("Open")), \(site.name)"
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        iconView.kf.cancelDownloadTask()
        iconView.image = nil
        openAction = nil
        if let iconGlass {
            iconGlass.view.effect = iconGlass.effect
        }
    }

    private func setupViews() {
        accessibilityIdentifier = "explore_site_row"
        backgroundConfiguration = .clear()
        contentView.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20)

        titleLabel.applyTextStyle(.body)
        titleLabel.textColor = .label
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        telegramView.contentMode = .scaleAspectFit
        telegramView.tintColor = .air.secondaryLabel.withAlphaComponent(0.5)
        telegramView.isAccessibilityElement = false
        titleStack.spacing = 4
        titleStack.alignment = .center

        descriptionLabel.applyTextStyle(.footnote)
        descriptionLabel.textColor = .air.secondaryLabel

        var configuration = UIButton.Configuration.filled()
        configuration.title = lang("Open")
        configuration.baseForegroundColor = .tintColor
        configuration.baseBackgroundColor = .airBundle("ButtonBackground")
        configuration.cornerStyle = .capsule
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16)
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = WTypography.uiFont(.calloutBold)
            return attributes
        }
        openButton.configuration = configuration
        openButton.addTarget(self, action: #selector(openSite), for: .touchUpInside)

        separator.backgroundColor = UIColor(light: "#C8C7CB", dark: "#3A3A3D")
        for subview in [iconContainer, titleStack, descriptionLabel, openButton, separator] {
            subview.translatesAutoresizingMaskIntoConstraints = false
            contentView.addSubview(subview)
        }
        let margins = contentView.layoutMarginsGuide
        let telegramWidth = telegramView.widthAnchor.constraint(equalToConstant: 18)
        telegramWidth.priority = .defaultHigh
        NSLayoutConstraint.activate([
            contentView.heightAnchor.constraint(equalToConstant: 114),
            iconContainer.leadingAnchor.constraint(equalTo: margins.leadingAnchor),
            iconContainer.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 13),
            iconContainer.widthAnchor.constraint(equalToConstant: Self.iconSize),
            iconContainer.heightAnchor.constraint(equalToConstant: Self.iconSize),
            titleStack.leadingAnchor.constraint(equalTo: iconContainer.trailingAnchor, constant: 14),
            titleStack.trailingAnchor.constraint(lessThanOrEqualTo: margins.trailingAnchor),
            titleStack.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 11),
            telegramWidth,
            telegramView.heightAnchor.constraint(equalToConstant: 18),
            descriptionLabel.leadingAnchor.constraint(equalTo: titleStack.leadingAnchor),
            descriptionLabel.trailingAnchor.constraint(equalTo: margins.trailingAnchor),
            descriptionLabel.topAnchor.constraint(equalTo: titleStack.bottomAnchor, constant: 4),
            openButton.leadingAnchor.constraint(equalTo: titleStack.leadingAnchor),
            openButton.trailingAnchor.constraint(lessThanOrEqualTo: margins.trailingAnchor),
            openButton.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -10),
            separator.leadingAnchor.constraint(equalTo: titleStack.leadingAnchor),
            separator.trailingAnchor.constraint(equalTo: margins.trailingAnchor),
            separator.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            separator.heightAnchor.constraint(equalToConstant: 1 / max(traitCollection.displayScale, 1)),
        ])
    }

    private func makeIconContainer() -> UIView {
        iconView.contentMode = .scaleAspectFill
        iconView.layer.cornerRadius = Self.iconCornerRadius
        iconView.layer.cornerCurve = .continuous
        iconView.clipsToBounds = true
        guard #available(iOS 26, *), IOS_26_MODE_ENABLED else { return iconView }
        let glassEffect = UIGlassEffect(style: .regular)
        let glassView = UIVisualEffectView(effect: glassEffect)
        iconGlass = (glassView, glassEffect)
        glassView.cornerConfiguration = .corners(radius: .fixed(Self.iconCornerRadius))
        glassView.isUserInteractionEnabled = false
        glassView.contentView.addStretchedToBounds(subview: iconView)
        return glassView
    }

    @objc private func openSite() {
        openAction?()
    }
}
