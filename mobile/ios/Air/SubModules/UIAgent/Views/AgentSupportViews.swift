import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The colors of live support, as in Classic: the authors' names and the operators' avatars
enum AgentSupportColors {
    /// The avatars' blue, which the Agent's name always takes and no operator's avatar in its chats does
    private static let agentAvatarGradientIndex = 4

    /// Telegram's name colors, each of the avatars' gradient at its place: a name in a bubble takes its avatar's
    private static let nameColors = ["#CC5049", "#D67722", "#40A920", "#309EBA", "#368AD1", "#955CDB", "#C7508B"]
        .map { UIColor(hex: $0) }

    /// The Agent's name in a bubble, in the blue of its avatar
    static var agentNameColor: UIColor {
        nameColors[agentAvatarGradientIndex]
    }

    /// An operator's avatar while their photo is missing: one of the avatars' other gradients by the sum of the name's
    /// code points, the same as on Android and the web
    static func getOperatorAvatarGradient(name: String) -> [CGColor] {
        UIColor.air.gradients[getOperatorGradientIndex(name: name)]
    }

    /// An operator's name in a bubble, in the color of their avatar
    static func getOperatorNameColor(name: String) -> UIColor {
        nameColors[getOperatorGradientIndex(name: name)]
    }

    private static func getOperatorGradientIndex(name: String) -> Int {
        let indexes = UIColor.air.gradients.indices.filter { $0 != agentAvatarGradientIndex }
        let sum = name.unicodeScalars.reduce(0) { $0 + Int($1.value) }
        return indexes[sum % indexes.count]
    }
}

/// The system's headphones of Contact Support among the starter hints: a template image `size` points square with the
/// symbol fitted in its middle
enum AgentSupportIcon {
    static func makeImage(size: CGFloat) -> UIImage {
        let configuration = UIImage.SymbolConfiguration(pointSize: size, weight: .semibold)
        guard let symbol = UIImage(systemName: "headphones", withConfiguration: configuration) else { return UIImage() }
        let scale = min(size / symbol.size.width, size / symbol.size.height, 1)
        let symbolSize = CGSize(width: symbol.size.width * scale, height: symbol.size.height * scale)
        let symbolRect = CGRect(
            origin: CGPoint(x: (size - symbolSize.width) / 2, y: (size - symbolSize.height) / 2),
            size: symbolSize
        )
        return UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            symbol.withTintColor(.black).draw(in: symbolRect)
        }.withRenderingMode(.alwaysTemplate)
    }
}

/// The head of an answer's bubble once an operator has joined the chat, as Telegram names a member at the start of
/// their messages in a group: the operator's name in their avatar's color, or the Agent's in its blue, so that the user
/// tells the two apart. The operator's avatar stands beside their messages instead, as `AgentOperatorAvatarView`.
final class AgentMessageAuthorView: UIView {
    /// Telegram's: the name 8 pt under the bubble's top, a line of 17 pt, and the text 2 pt under it
    static let topInset: CGFloat = 8
    static let height: CGFloat = 17
    static let textSpacing: CGFloat = 2

    private let nameLabel = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// Shows `author`, or the Agent for an answer of the Agent's
    func configure(author: AgentMessage.Author) {
        if case .operator(let operatorAuthor) = author {
            nameLabel.text = operatorAuthor.name
            nameLabel.textColor = AgentSupportColors.getOperatorNameColor(name: operatorAuthor.name)
        } else {
            nameLabel.text = lang("Agent")
            nameLabel.textColor = AgentSupportColors.agentNameColor
        }
        accessibilityLabel = nameLabel.text
    }

    private func setupViews() {
        isAccessibilityElement = true
        accessibilityTraits = .staticText
        nameLabel.translatesAutoresizingMaskIntoConstraints = false
        addSubview(nameLabel)
        // Telegram's name: semibold, 14 pt by the 17 pt text. It widens the bubble rather than giving way to the
        // text, whose width the text holds at 999, or to a streaming answer's closed blocks, held at 999.5, and is cut
        // short only at the bubble's widest.
        nameLabel.font = .systemFont(ofSize: 14, weight: .semibold)
        nameLabel.lineBreakMode = .byTruncatingTail
        nameLabel.setContentCompressionResistancePriority(UILayoutPriority(999.75), for: .horizontal)
        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: Self.height),
            nameLabel.leadingAnchor.constraint(equalTo: leadingAnchor),
            nameLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor),
            nameLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }
}

/// An operator's avatar beside their messages, as Telegram's beside a member's in a group: their photo, or their
/// initials on a gradient other than the Agent's blue
final class AgentOperatorAvatarView: UIView {
    /// Telegram's `chatMessageAvatarHeaderSize`, with its initials at 16 pt
    static let size: CGFloat = 34
    private static let photoFadeDuration: CFTimeInterval = 0.2

    private let gradientLayer = CAGradientLayer()
    private let photoView = WImageView()
    private let initialsLabel = UILabel()
    private var photoURL: URL?
    private(set) var author: ApiAgentV2OperatorAuthor?

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(author: ApiAgentV2OperatorAuthor) {
        guard author != self.author else { return }
        self.author = author
        gradientLayer.colors = AgentSupportColors.getOperatorAvatarGradient(name: author.name)
        initialsLabel.text = Self.getInitials(of: author.name)
        showPhoto(at: author.avatarUrl.flatMap(URL.init(string:)))
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        gradientLayer.frame = bounds
    }

    /// The first letters of the name's first two words, as Telegram and the wallet avatars on Android and the web show
    private static func getInitials(of name: String) -> String {
        name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first).map { String($0).uppercased() }.joined()
    }

    /// The photo shows once it has loaded, fading in unless it was at hand. Until then the avatar shows nothing, so
    /// the initials don't flash before the photo; without one, or when it fails to load, the initials show.
    private func showPhoto(at url: URL?) {
        guard url != photoURL else { return }
        photoURL = url
        guard let url else {
            photoView.loadImage(url: nil)
            show(.initials, isAnimated: false)
            return
        }
        show(.nothing, isAnimated: false)
        var isLoadingNow = true
        photoView.loadImage(url: url) { [weak self] didLoad in
            guard let self, self.photoURL == url else { return }
            self.show(didLoad ? .photo : .initials, isAnimated: !isLoadingNow)
        }
        isLoadingNow = false
    }

    private enum Content {
        case nothing
        case initials
        case photo
    }

    private func show(_ content: Content, isAnimated: Bool) {
        if isAnimated, window != nil, !UIAccessibility.isReduceMotionEnabled {
            let fade = CATransition()
            fade.type = .fade
            fade.duration = Self.photoFadeDuration
            layer.add(fade, forKey: "content")
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradientLayer.isHidden = content != .initials
        CATransaction.commit()
        initialsLabel.isHidden = content != .initials
        photoView.isHidden = content != .photo
    }

    private func setupViews() {
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        layer.cornerRadius = Self.size / 2
        clipsToBounds = true
        gradientLayer.startPoint = CGPoint(x: 0.5, y: 0)
        gradientLayer.endPoint = CGPoint(x: 0.5, y: 1)
        gradientLayer.actions = ["colors": NSNull(), "bounds": NSNull(), "position": NSNull()]
        layer.addSublayer(gradientLayer)
        for view in [initialsLabel, photoView] as [UIView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        // The wallet avatar's rounded font, at Telegram's 16 pt for this avatar
        initialsLabel.font = .roundedNative(ofSize: 16, weight: .bold)
        initialsLabel.textColor = .white
        initialsLabel.textAlignment = .center
        photoView.contentMode = .scaleAspectFill
        photoView.clipsToBounds = true
        photoView.isHidden = true
        NSLayoutConstraint.activate([
            initialsLabel.centerXAnchor.constraint(equalTo: centerXAnchor),
            initialsLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
            photoView.topAnchor.constraint(equalTo: topAnchor),
            photoView.bottomAnchor.constraint(equalTo: bottomAnchor),
            photoView.leadingAnchor.constraint(equalTo: leadingAnchor),
            photoView.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])
    }
}

/// Support's request for the app's logs: what they hold, and a button that shares them, which stays, done, once they
/// are shared, so the card keeps its height as the logs land under it
final class AgentLogsRequestCardView: UIView {
    static let maxWidth: CGFloat = 340
    private static let padding: CGFloat = 14
    private static let cornerRadius: CGFloat = 18
    private static let textSpacing: CGFloat = 4
    private static let buttonSpacing: CGFloat = 12
    private static let buttonCornerRadius: CGFloat = 10
    private static let buttonHeight: CGFloat = 40
    private static let disabledButtonAlpha: CGFloat = 0.5

    var onShare: (() -> Void)?
    private let titleLabel = UILabel()
    private let textLabel = UILabel()
    private let shareButton = UIButton(type: .system)

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = .secondarySystemBackground
        layer.cornerRadius = Self.cornerRadius
        layer.cornerCurve = .continuous

        titleLabel.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        titleLabel.numberOfLines = 0
        titleLabel.text = lang("$agent_support_logs_requested")
        textLabel.font = WTypography.uiFont(.footnote)
        textLabel.textColor = .secondaryLabel
        textLabel.numberOfLines = 0
        textLabel.text = lang("$agent_support_logs_explanation")
        shareButton.titleLabel?.font = UIFont.systemFont(ofSize: 16, weight: .semibold)
        shareButton.titleLabel?.numberOfLines = 0
        shareButton.titleLabel?.textAlignment = .center
        shareButton.layer.cornerRadius = Self.buttonCornerRadius
        shareButton.layer.cornerCurve = .continuous
        shareButton.heightAnchor.constraint(greaterThanOrEqualToConstant: Self.buttonHeight).isActive = true
        shareButton.accessibilityIdentifier = "agent_logs_share"
        shareButton.addAction(UIAction { [weak self] _ in self?.onShare?() }, for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [titleLabel, textLabel, shareButton])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .fill
        stack.spacing = Self.textSpacing
        stack.setCustomSpacing(Self.buttonSpacing, after: textLabel)
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: Self.padding),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -Self.padding),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Self.padding),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Self.padding),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        shareButton.backgroundColor = tintColor.withAlphaComponent(0.1)
    }

    func configure(state: AgentLogsRequestState) {
        shareButton.isHidden = state == .hidden
        shareButton.setTitle(lang(state == .shared ? "$agent_support_logs_shared" : "$agent_support_logs_share"), for: .normal)
        shareButton.isEnabled = state == .shareable
        shareButton.alpha = state == .shareable ? 1 : Self.disabledButtonAlpha
        shareButton.backgroundColor = tintColor.withAlphaComponent(0.1)
    }
}

/// The rating of a closed support request under the line of its closing: a card in the logs card's style, its question
/// over a thumb up and a thumb down, the chosen one filled in the tint
final class AgentSupportRatingCardView: UIView {
    static let maxWidth: CGFloat = 340
    private static let padding: CGFloat = 12
    private static let cornerRadius: CGFloat = 18
    private static let buttonSpacing: CGFloat = 8
    private static let buttonCornerRadius: CGFloat = 10
    private static let buttonSize = CGSize(width: 44, height: 36)

    var onRate: ((ApiAgentV2AnswerFeedback) -> Void)?
    private let titleLabel = UILabel()
    private let likeButton = UIButton(type: .system)
    private let dislikeButton = UIButton(type: .system)
    private var value: ApiAgentV2AnswerFeedback?

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = .secondarySystemBackground
        layer.cornerRadius = Self.cornerRadius
        layer.cornerCurve = .continuous

        titleLabel.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
        titleLabel.numberOfLines = 0
        titleLabel.textAlignment = .center
        for (button, rating) in [(likeButton, ApiAgentV2AnswerFeedback.like), (dislikeButton, .dislike)] {
            button.layer.cornerRadius = Self.buttonCornerRadius
            button.layer.cornerCurve = .continuous
            button.accessibilityLabel = lang(rating == .like ? "Like" : "Dislike")
            button.accessibilityIdentifier = rating == .like ? "agent_support_rating_like" : "agent_support_rating_dislike"
            button.addAction(UIAction { [weak self] _ in self?.onRate?(rating) }, for: .touchUpInside)
            NSLayoutConstraint.activate([
                button.widthAnchor.constraint(equalToConstant: Self.buttonSize.width),
                button.heightAnchor.constraint(equalToConstant: Self.buttonSize.height),
            ])
        }
        let buttons = UIStackView(arrangedSubviews: [likeButton, dislikeButton])
        buttons.axis = .horizontal
        buttons.spacing = Self.buttonSpacing
        let stack = UIStackView(arrangedSubviews: [titleLabel, buttons])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = Self.buttonSpacing
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: topAnchor, constant: Self.padding),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -Self.padding),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: Self.padding),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -Self.padding),
        ])
        configure(value: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        updateButtons()
    }

    func configure(value: ApiAgentV2AnswerFeedback?) {
        self.value = value
        titleLabel.text = lang(value == nil ? "$agent_support_rating_title" : "$agent_support_rating_thanks")
        updateButtons()
    }

    private func updateButtons() {
        for (button, rating) in [(likeButton, ApiAgentV2AnswerFeedback.like), (dislikeButton, .dislike)] {
            let isSelected = value == rating
            let symbol = rating == .like ? "hand.thumbsup" : "hand.thumbsdown"
            button.setImage(UIImage(systemName: isSelected ? "\(symbol).fill" : symbol), for: .normal)
            button.tintColor = isSelected ? tintColor : .secondaryLabel
            button.backgroundColor = isSelected ? tintColor.withAlphaComponent(0.1) : .tertiarySystemFill
            button.accessibilityTraits = isSelected ? [.button, .selected] : .button
        }
    }
}
