import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The row under a news post: Discuss on a pill, which opens the post's discussion
enum AgentNewsDiscussionMetrics {
    static let pillHeight: CGFloat = 32
    static let pillTopInset: CGFloat = 6
    static let pillBottomInset: CGFloat = 12
    /// As far from the card's leading edge as from its bottom
    static let pillLeadingInset = pillBottomInset
    static let pillPadding = NSDirectionalEdgeInsets(top: 6, leading: 10, bottom: 6, trailing: 14)
    static let iconSize: CGFloat = 18
    static let avatarSize: CGFloat = 20
    /// The Agent's mark is taller than it is wide, so its slot is narrower than the avatar's by this much on each side
    static let topIconSideTrim: CGFloat = 2
    static let iconSpacing: CGFloat = 6
    /// The pill shrinks a little while pressed
    static let pressedScale: CGFloat = 0.94
    /// A quiet shade of the bubble's grey, with the title and the mark a little softer than the text, so the pill stays
    /// out of the news's way
    static let pillColor = UIColor { traits in
        traits.userInterfaceStyle == .dark ? UIColor(white: 1, alpha: 0.14) : UIColor(white: 0, alpha: 0.07)
    }
    static let contentColor = UIColor.label.withAlphaComponent(0.75)
    /// Continuing a discussion the user has written in stands out in the accent color, on a tint of `accent` as the
    /// wallet's tinted pills, a stronger one on the dark background
    static func makeContinuedPillColor(accent: UIColor) -> UIColor {
        UIColor { traits in
            accent.resolvedColor(with: traits).withAlphaComponent(traits.userInterfaceStyle == .dark ? 0.2 : 0.1)
        }
    }
}

/// What a news post shows of a feed item, with its time on the device's clock
@MainActor
enum AgentNewsFeedContent {
    /// What the post shows of `item`: its time alone, whatever its date, under the day line that gives the date
    static func make(for item: ApiAgentV2NewsFeedItem) -> AgentNewsPostView.Content {
        AgentNewsPostView.Content(item: item, time: timeText(for: item.deliveredAt))
    }

    /// What colors the avatar of a news item's post, in the feed and in its discussion alike: its discussion's thread,
    /// or the news item itself before the discussion has one
    static func makeAvatarSeed(threadId: String?, eventId: Int) -> String {
        threadId ?? "news-\(eventId)"
    }

    /// The time of a news post in its discussion: the time alone for today's news, otherwise the date as well, as in
    /// "Jul 20, 15:38" or "20 июл, 15:38", with the year for a previous year's. The time is on the clock `hourCycle`
    /// names, the device's 12- or 24-hour clock by default, as on the feed's posts.
    nonisolated static func formatDiscussionTime(
        for timestamp: String,
        relativeTo now: Date = .now,
        calendar: Calendar = LocalizationSupport.shared.calendar,
        locale: Locale = LocalizationSupport.shared.locale,
        hourCycle: Locale.HourCycle = Locale.autoupdatingCurrent.hourCycle
    ) -> String {
        let date = AgentV2DateParser.date(timestamp)
        let template: String
        if calendar.isDate(date, inSameDayAs: now) {
            template = "jmm"
        } else {
            template = calendar.isDate(date, equalTo: now, toGranularity: .year) ? "MMMdjmm" : "yMMMdjmm"
        }
        var components = Locale.Components(locale: locale)
        components.hourCycle = hourCycle
        return AgentThreadDateFormatting.makeDotlessFormatter(
            template: template,
            calendar: calendar,
            locale: Locale(components: components)
        )
        .string(from: date)
    }

    /// The post's time, on the device's 12- or 24-hour clock as a chat's date lines show it
    static func timeText(
        for timestamp: String,
        timeZone: TimeZone = .autoupdatingCurrent,
        locale: Locale = LocalizationSupport.shared.locale,
        hourCycle: Locale.HourCycle = Locale.autoupdatingCurrent.hourCycle
    ) -> String {
        BaseAgentModel.formattedTime(
            AgentV2DateParser.date(timestamp),
            locale: locale,
            hourCycle: hourCycle,
            timeZone: timeZone
        )
    }
}

/// The row under a feed post: Discuss on a pill, with the discussion's avatar once the user has written in it and the
/// Agent's mark before that. Continue Discussion takes the accent color.
final class AgentNewsDiscussionStrip: UIView {
    let button = AgentNewsDimmingButton()
    private let iconView = UIView()
    private lazy var iconWidthConstraint = iconView.widthAnchor.constraint(
        equalToConstant: AgentNewsDiscussionMetrics.avatarSize
    )
    private let avatarView = AgentThreadAvatarView()
    private let topView = UIImageView(image: AgentSpinningTopIcon.makeTemplateImage(size: AgentNewsDiscussionMetrics.iconSize))
    private let label = UILabel()
    private var isContinued = false

    init() {
        super.init(frame: .zero)
        configureViews()
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        updateColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        button.layer.cornerRadius = button.bounds.height / 2
    }

    /// A `discussion` the user has written in shows its thread's avatar, the same as in the thread list; without one
    /// the pill shows the Agent's mark
    func configure(
        title: String,
        accessibilityLabel: String,
        accessibilityIdentifier: String,
        discussion: ApiAgentV2NewsFeedItem.Discussion?
    ) {
        label.text = title
        button.accessibilityLabel = accessibilityLabel
        button.accessibilityIdentifier = accessibilityIdentifier
        if let discussion {
            avatarView.configure(seed: discussion.threadId, emoji: discussion.icon)
        }
        avatarView.isHidden = discussion == nil
        topView.isHidden = discussion != nil
        isContinued = discussion != nil
        updateColors()
        let trim = discussion == nil ? 2 * AgentNewsDiscussionMetrics.topIconSideTrim : 0
        iconWidthConstraint.constant = AgentNewsDiscussionMetrics.avatarSize - trim
    }

    private func updateColors() {
        label.textColor = isContinued ? tintColor : AgentNewsDiscussionMetrics.contentColor
        button.backgroundColor = isContinued
            ? AgentNewsDiscussionMetrics.makeContinuedPillColor(accent: tintColor)
            : AgentNewsDiscussionMetrics.pillColor
    }

    private func configureViews() {
        label.applyTextStyle(.supportingStrong, scaling: .dynamic)
        label.numberOfLines = 1
        label.adjustsFontForContentSizeCategory = true
        for view in [avatarView, topView] as [UIView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            iconView.addSubview(view)
            NSLayoutConstraint.activate([
                view.centerXAnchor.constraint(equalTo: iconView.centerXAnchor),
                view.centerYAnchor.constraint(equalTo: iconView.centerYAnchor),
            ])
        }
        topView.contentMode = .center
        topView.tintColor = AgentNewsDiscussionMetrics.contentColor
        iconView.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            avatarView.widthAnchor.constraint(equalToConstant: AgentNewsDiscussionMetrics.avatarSize),
            avatarView.heightAnchor.constraint(equalToConstant: AgentNewsDiscussionMetrics.avatarSize),
            iconWidthConstraint,
            iconView.heightAnchor.constraint(equalToConstant: AgentNewsDiscussionMetrics.avatarSize),
        ])
        let row = UIStackView(arrangedSubviews: [iconView, label])
        row.translatesAutoresizingMaskIntoConstraints = false
        row.axis = .horizontal
        row.alignment = .center
        row.spacing = AgentNewsDiscussionMetrics.iconSpacing
        row.isUserInteractionEnabled = false
        row.accessibilityElementsHidden = true
        button.addSubview(row)
        button.highlightedContentView = row
        button.layer.cornerCurve = .continuous
        button.pressedScale = AgentNewsDiscussionMetrics.pressedScale
        button.isAccessibilityElement = true
        button.accessibilityTraits = .button
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        addSubview(button)
        let padding = AgentNewsDiscussionMetrics.pillPadding
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: topAnchor, constant: AgentNewsDiscussionMetrics.pillTopInset),
            button.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -AgentNewsDiscussionMetrics.pillBottomInset),
            button.leadingAnchor.constraint(equalTo: leadingAnchor, constant: AgentNewsDiscussionMetrics.pillLeadingInset),
            button.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: AgentNewsDiscussionMetrics.pillHeight),
            // The pill is as short as its title allows, over the empty button's own height, or a card measured against a
            // taller height would stretch it
            button.heightAnchor.constraint(equalToConstant: AgentNewsDiscussionMetrics.pillHeight)
                .withPriority(UILayoutPriority(500)),
            row.leadingAnchor.constraint(equalTo: button.leadingAnchor, constant: padding.leading),
            row.trailingAnchor.constraint(equalTo: button.trailingAnchor, constant: -padding.trailing),
            row.centerYAnchor.constraint(equalTo: button.centerYAnchor),
            row.topAnchor.constraint(greaterThanOrEqualTo: button.topAnchor, constant: padding.top),
            row.bottomAnchor.constraint(lessThanOrEqualTo: button.bottomAnchor, constant: -padding.bottom),
        ])
        updateColors()
    }
}

/// Dims its content the moment it is pressed and brightens it back over 0.2 s, as Telegram's comments button does
final class AgentNewsDimmingButton: UIButton {
    private static let unhighlightDuration: TimeInterval = 0.2
    /// The wallet's token rows take their highlight this fast, and let it go this slowly
    private static let backgroundHighlightDuration: TimeInterval = 0.1
    private static let backgroundUnhighlightDuration: TimeInterval = 0.5
    private static let pressDuration: TimeInterval = 0.12
    private static let releaseDamping: CGFloat = 0.6

    weak var highlightedContentView: UIView?
    /// The content's alpha while pressed
    var highlightedAlpha: CGFloat = 0.4
    /// A background that takes the lists' highlight color while pressed, as the wallet's token rows do
    weak var highlightBackgroundView: UIView?
    var highlightBackgroundColor: UIColor = .air.highlight
    /// The button's scale while pressed, which springs back as it is let go; 1 keeps its size
    var pressedScale: CGFloat = 1
    private var isPressed = false

    override var isHighlighted: Bool {
        didSet {
            // A pressed row passes its highlight on to the controls in it, which show only their own
            setPressed(isHighlighted && isTracking)
        }
    }

    /// Shows the button pressed under its own touch, or let go
    func setPressed(_ isPressed: Bool) {
        guard isPressed != self.isPressed else { return }
        self.isPressed = isPressed
        updatePressedScale()
        updateHighlightBackground()
        guard let highlightedContentView else { return }
        highlightedContentView.layer.removeAllAnimations()
        if isPressed {
            highlightedContentView.alpha = highlightedAlpha
        } else {
            UIView.animate(withDuration: Self.unhighlightDuration, delay: 0, options: [.allowUserInteraction]) {
                highlightedContentView.alpha = 1
            }
        }
    }

    private func updateHighlightBackground() {
        guard let highlightBackgroundView else { return }
        let color: UIColor = isPressed ? highlightBackgroundColor : .clear
        UIView.animate(
            withDuration: isPressed ? Self.backgroundHighlightDuration : Self.backgroundUnhighlightDuration,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction]
        ) {
            highlightBackgroundView.backgroundColor = color
        }
    }

    private func updatePressedScale() {
        guard pressedScale != 1 else { return }
        let transform = isPressed ? CGAffineTransform(scaleX: pressedScale, y: pressedScale) : .identity
        guard window != nil, !UIAccessibility.isReduceMotionEnabled else {
            self.transform = transform
            return
        }
        UIView.animate(
            withDuration: isPressed ? Self.pressDuration : Self.unhighlightDuration * 2,
            delay: 0,
            usingSpringWithDamping: isPressed ? 1 : Self.releaseDamping,
            initialSpringVelocity: 0,
            options: [.allowUserInteraction, .beginFromCurrentState]
        ) {
            self.transform = transform
        }
    }
}
