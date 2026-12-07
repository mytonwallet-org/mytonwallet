import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The News avatar: the Agent's gradient, as the unread mark has it, with a white pulse
final class AgentNewsIconView: UIView {
    private let avatarView = AgentThreadAvatarView()

    init(size: CGFloat) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        avatarView.translatesAutoresizingMaskIntoConstraints = false
        avatarView.configureNews()
        addSubview(avatarView)
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: size),
            heightAnchor.constraint(equalToConstant: size),
            avatarView.leadingAnchor.constraint(equalTo: leadingAnchor),
            avatarView.trailingAnchor.constraint(equalTo: trailingAnchor),
            avatarView.topAnchor.constraint(equalTo: topAnchor),
            avatarView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}

/// The Agent's round marks: cyan from the upper left spreading into purple toward the lower right
enum AgentMarkGradient {
    static let colors = [UIColor(hex: "#00BEFF"), UIColor(hex: "#B656FF")]

    static func apply(to layer: CAGradientLayer) {
        layer.type = .radial
        layer.colors = colors.map(\.cgColor)
        layer.startPoint = CGPoint(x: 0.3, y: 0.3)
        layer.endPoint = CGPoint(x: 1.1, y: 1.1)
    }
}

/// How a list row marks what is unread in it
enum AgentUnreadMark: Equatable {
    case dot
    /// Telegram's counter of the unread items, with `text` as its digits
    case count(String)
}

/// The unread mark of the list on Agent's blue-to-purple gradient: a dot, or Telegram's counter with `countText`
final class AgentUnreadBadgeView: UIView {
    private let gradientLayer = CAGradientLayer()
    private let countLabel = UILabel()

    var countText: String? {
        didSet {
            guard countText != oldValue else { return }
            countLabel.text = countText
            countLabel.isHidden = countText == nil
            invalidateIntrinsicContentSize()
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        AgentMarkGradient.apply(to: gradientLayer)
        gradientLayer.actions = ["bounds": NSNull(), "position": NSNull(), "cornerRadius": NSNull()]
        layer.addSublayer(gradientLayer)
        countLabel.font = AgentThreadRowMetrics.unreadCounterFont
        countLabel.textColor = .white
        countLabel.textAlignment = .center
        countLabel.isHidden = true
        addSubview(countLabel)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var intrinsicContentSize: CGSize {
        guard let countText else {
            return CGSize(width: AgentThreadRowMetrics.unreadDotSize, height: AgentThreadRowMetrics.unreadDotSize)
        }
        let textWidth = ceil((countText as NSString).size(withAttributes: [.font: AgentThreadRowMetrics.unreadCounterFont]).width)
        let height = AgentThreadRowMetrics.unreadCounterHeight
        return CGSize(width: max(height, textWidth + AgentThreadRowMetrics.unreadCounterHorizontalPadding), height: height)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradientLayer.frame = bounds
        gradientLayer.cornerRadius = min(bounds.width, bounds.height) / 2
        countLabel.frame = bounds
    }
}
