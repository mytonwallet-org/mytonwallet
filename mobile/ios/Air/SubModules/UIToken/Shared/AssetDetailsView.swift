import SwiftUI
import UIKit
import UIComponents

/// A drag that starts on a control, such as a chart, its range selector or a button in a card, scrolls the page as one
/// on a card's text does, and the control's tap fires only for a finger that didn't move. UIKit's default keeps such a
/// touch on the control.
private final class AssetDetailsScrollView: UIScrollView {
    override func touchesShouldCancel(in view: UIView) -> Bool {
        true
    }
}

/// Scrolling cards above persistent actions, shared by asset pages and trade sheets.
final class AssetDetailsView: UIView {
    let scrollView: UIScrollView = AssetDetailsScrollView()
    let content: UIStackView
    /// The top of the actions, which a page's toasts can rest above
    let actionsTopGuide = UILayoutGuide()
    private let notice = NativeTradeNoticeView(frame: .zero)
    private let actionContent = UIStackView()
    private let bottomEdgeEffect = EdgeEffectView()
    private let hasFooter: Bool
    /// What the last call asked for, which a fade still under way doesn't show yet
    private var areActionsHidden = false

    convenience init(sections: [UIView], buttons: [WButton], background: UIColor = .air.groupedBackground) {
        let actions = buttons.isEmpty ? nil : WActionButtonBar(buttons: buttons)
        actions?.heightAnchor.constraint(equalToConstant: WButton.height(for: .primary)).isActive = true
        self.init(sections: sections, footer: actions, background: background)
    }

    init(sections: [UIView], footer: UIView?, background: UIColor) {
        content = UIStackView(arrangedSubviews: sections)
        hasFooter = footer != nil
        areActionsHidden = footer == nil
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        scrollView.showsVerticalScrollIndicator = false
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.contentInsetAdjustmentBehavior = .automatic
        scrollView.delaysContentTouches = false
        if #available(iOS 26, *) {
            scrollView.topEdgeEffect.isHidden = true
            scrollView.bottomEdgeEffect.isHidden = true
        }
        addSubview(scrollView)
        content.axis = .vertical
        content.spacing = 16
        content.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(content)

        bottomEdgeEffect.translatesAutoresizingMaskIntoConstraints = false
        bottomEdgeEffect.update(content: background, blur: true, alpha: 0.85, edge: .bottom, edgeSize: 48)
        bottomEdgeEffect.isHidden = footer == nil
        actionContent.axis = .vertical
        actionContent.spacing = 12
        actionContent.translatesAutoresizingMaskIntoConstraints = false
        actionContent.addArrangedSubview(notice)
        if let footer { actionContent.addArrangedSubview(footer) }
        actionContent.isHidden = footer == nil
        notice.isHidden = true
        addSubview(bottomEdgeEffect)
        addSubview(actionContent)
        addLayoutGuide(actionsTopGuide)
        let contentWidth = content.widthAnchor.constraint(equalTo: safeAreaLayoutGuide.widthAnchor, constant: -32)
        contentWidth.priority = .defaultHigh
        let actionsWidth = actionContent.widthAnchor.constraint(equalTo: safeAreaLayoutGuide.widthAnchor, constant: -72)
        actionsWidth.priority = .defaultHigh
        let actionsBottom = actionContent.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -2)
        actionsBottom.priority = .defaultHigh
        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor),
            content.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 8),
            content.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -16),
            content.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            content.widthAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.widthAnchor, constant: -32),
            content.widthAnchor.constraint(lessThanOrEqualToConstant: 500),
            scrollView.contentLayoutGuide.widthAnchor.constraint(equalTo: safeAreaLayoutGuide.widthAnchor),
            contentWidth,
            actionsWidth,
            actionContent.widthAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.widthAnchor, constant: -72),
            actionContent.widthAnchor.constraint(lessThanOrEqualToConstant: 500),
            actionContent.centerXAnchor.constraint(equalTo: safeAreaLayoutGuide.centerXAnchor),
            actionContent.bottomAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.bottomAnchor, constant: -2),
            actionContent.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -36),
            actionsBottom,
            bottomEdgeEffect.leadingAnchor.constraint(equalTo: leadingAnchor),
            bottomEdgeEffect.trailingAnchor.constraint(equalTo: trailingAnchor),
            bottomEdgeEffect.topAnchor.constraint(equalTo: actionContent.topAnchor, constant: -16),
            bottomEdgeEffect.bottomAnchor.constraint(equalTo: bottomAnchor),
            actionsTopGuide.leadingAnchor.constraint(equalTo: leadingAnchor),
            actionsTopGuide.trailingAnchor.constraint(equalTo: trailingAnchor),
            actionsTopGuide.bottomAnchor.constraint(equalTo: actionContent.topAnchor),
            actionsTopGuide.heightAnchor.constraint(equalToConstant: 0),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    /// Fills `parent` edge to edge.
    func install(in parent: UIView) {
        parent.addSubview(self)
        NSLayoutConstraint.activate([
            topAnchor.constraint(equalTo: parent.topAnchor),
            bottomAnchor.constraint(equalTo: parent.bottomAnchor),
            leadingAnchor.constraint(equalTo: parent.leadingAnchor),
            trailingAnchor.constraint(equalTo: parent.trailingAnchor),
        ])
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // UIKit supplies the safe-area inset; reserve only the overlapping actions and their gap.
        let bottomInset = actionContent.isHidden ? 0 : max(0, bounds.maxY - actionContent.frame.minY - safeAreaInsets.bottom) + 12
        if abs(scrollView.contentInset.bottom - bottomInset) > 0.5 {
            scrollView.contentInset.bottom = bottomInset
        }
    }

    /// Hides the actions of a page that offers them only for some content, fading them when `animated`
    func setActionsHidden(_ isHidden: Bool, animated: Bool) {
        let isHidden = isHidden || !hasFooter
        guard areActionsHidden != isHidden else { return }
        areActionsHidden = isHidden
        let views: [UIView] = [actionContent, bottomEdgeEffect]
        guard animated else {
            views.forEach { $0.isHidden = isHidden }
            setNeedsLayout()
            return
        }
        if !isHidden {
            views.forEach {
                $0.alpha = 0
                $0.isHidden = false
            }
        }
        setNeedsLayout()
        UIView.animate(withDuration: 0.25, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            views.forEach { $0.alpha = isHidden ? 0 : 1 }
        } completion: { [weak self] _ in
            guard let self, areActionsHidden, isHidden else { return }
            views.forEach {
                $0.isHidden = true
                $0.alpha = 1
            }
            setNeedsLayout()
        }
    }

    func setActionNotice(_ message: String?, isInformational: Bool = false) {
        notice.isHidden = message == nil
        if let message { notice.update(.init(title: "", message: message, isInformational: isInformational), animated: false) }
        setNeedsLayout()
    }

    /// Animates a section's new height, with the sections below moving along and the scroll position staying within the content
    func animateLayout(_ changes: @escaping () -> Void) {
        UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 1, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction]) { [self] in
            changes()
            layoutIfNeeded()
            let maximumOffset = max(-scrollView.adjustedContentInset.top,
                                    scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.bounds.height)
            if scrollView.contentOffset.y > maximumOffset { scrollView.contentOffset.y = maximumOffset }
        }
    }

    func layoutKeepingScrollPosition() {
        let savedOffset = scrollView.contentOffset
        UIView.performWithoutAnimation {
            layoutIfNeeded()
            let maximumOffset = max(-scrollView.adjustedContentInset.top,
                                    scrollView.contentSize.height + scrollView.adjustedContentInset.bottom - scrollView.bounds.height)
            scrollView.contentOffset = CGPoint(x: savedOffset.x, y: min(savedOffset.y, maximumOffset))
        }
    }

    /// Hosted SwiftUI sections size to their content and leave safe areas to this view.
    static func prepare<Content: View>(_ hosting: UIHostingController<Content>) {
        hosting.sizingOptions = .intrinsicContentSize
        if #available(iOS 16.4, *) { hosting.safeAreaRegions = [] }
        else { hosting.disableSafeArea() }
    }
}

extension View {
    /// Keeps a hosted section at the top of its host while the two heights differ. The host can still have the
    /// previous height when the content is measured, and the content animates to a height the host already has;
    /// either way centered content would jump by half the change. The host's intrinsic height stays the content's.
    func alignedToHostTop() -> some View {
        fixedSize(horizontal: false, vertical: true)
            .frame(minHeight: 0, maxHeight: .infinity, alignment: .top)
    }
}
