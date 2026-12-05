//
//  SettingsHeaderView.swift
//  UISettings
//
//  Created by Sina on 6/26/24.
//

import UIKit
import UIComponents
import WalletContext
import WalletCore

private let AVATAR_SIZE: CGFloat = 88
/// Room around the avatar for its blur to spread into
private let AVATAR_BLUR_PADDING: CGFloat = 50
/// The Dynamic Island's size and its distance to the top of the safe area when the system does not report it.
/// The width is the narrowest island's, so the fillets never reach past a real island's round ends.
private let DYNAMIC_ISLAND_FALLBACK_SIZE = CGSize(width: 95, height: 37)
private let DYNAMIC_ISLAND_FALLBACK_SAFE_AREA_GAP: CGFloat = 11
private let ISLAND_AVATAR_BLUR_RADIUS: CGFloat = 10
/// The avatar's diameter as it reaches the Dynamic Island: at most this share of its size, and narrow enough
/// for this share of the island's flat bottom, so the drop enters the island through its flat part
private let ISLAND_ENTRY_SCALE: CGFloat = 0.95
private let ISLAND_ENTRY_FLAT_SHARE: CGFloat = 0.93
/// Keeps both narrowing phases non-empty, so their progress divisions stay finite
private let ISLAND_ENTRY_PROGRESS_BOUNDS: ClosedRange<CGFloat> = 0.01...0.99
/// How far the island's center may be from the screen's middle, and this view's top from the screen's top
private let ISLAND_ALIGNMENT_TOLERANCE: CGFloat = 1
/// The share of the way to the Dynamic Island at which the blur starts and at which it is full
private let ISLAND_BLUR_APPROACH: ClosedRange<CGFloat> = 0.15...0.6
/// How dark the top and the bottom of the avatar are when it touches the Dynamic Island
private let ISLAND_CONTACT_TOP_SHADE: CGFloat = 0.9
private let ISLAND_CONTACT_BOTTOM_SHADE: CGFloat = 0.3
/// The share of the way to the Dynamic Island at which the top of the avatar starts to darken and at which it is full
private let ISLAND_TOP_SHADE_APPROACH: ClosedRange<CGFloat> = 0.1...0.55
/// How fast the bottom of the avatar darkens as the avatar sinks into the island
private let ISLAND_BOTTOM_SHADE_DEPTH_RATE: CGFloat = 1.5
/// How much the blurred avatar zooms per point of blur, so the blur never pulls the transparent outside into its circle
private let ISLAND_AVATAR_BLUR_ZOOM: CGFloat = 5 / AVATAR_SIZE

class SettingsHeaderView: WTouchPassView {
    private let accountContext = AccountContext(source: .current)

    var shouldPreserveTitleWidth = false

    var onLargeAvatarLongPress: (() -> Void)? {
        didSet {
            updateHeaderInteractions()
        }
    }

    private let statusIndicator = WActivityIndicator()
    private let statusLabel = NavigationHeader2.makeTitleLabel("", fixedColor: true)
    private var updateStatus: WalletUpdateStatus = .updated
    private var statusAnimationId = 0

    lazy var headerTouchTarget: NavigationHeader2 = {
        
        let view = NavigationHeader2()
        view.accessibilityElementsHidden = false
        let indicatorContainer = UIView(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
        indicatorContainer.addSubview(statusIndicator)
        NSLayoutConstraint.activate([
            statusIndicator.centerXAnchor.constraint(equalTo: indicatorContainer.centerXAnchor),
            statusIndicator.centerYAnchor.constraint(equalTo: indicatorContainer.centerYAnchor),
        ])
        statusLabel.textColor = .air.secondaryLabel
        statusIndicator.isAccessibilityElement = false
        view.setStack(of: [indicatorContainer, statusLabel], spacing: 4, truncatingAt: [1])
        view.contentView?.alpha = 0
        
        view.onMovedToWindow = { [weak self] window in
            guard let self, window != nil else { return }
            if updateStatus != .updated {
                statusIndicator.stopAnimating(animated: false)
                statusIndicator.startAnimating(animated: false)
            }
            self.updateWithLastScrollOffset()
        }
        
        view.onSizeChanged = { [weak self] in
            guard let self else { return }
            self.updateWithLastScrollOffset()
        }
        
        return view
    }()
    
    private let avatarContainer = UIView()
    private let avatarImageView = IconView(size: AVATAR_SIZE)
    private let islandDropView = AvatarIslandDropView()
    /// The avatar together with its Dynamic Island silhouette
    var largeAvatarView: UIView { avatarContainer }

    struct AvatarState {
        var frame: CGRect
        var alpha: CGFloat
        var blurRadius: CGFloat
        /// The black over the top and the bottom of the avatar as it sinks into the Dynamic Island, from 0 to 1
        var islandShade: (top: CGFloat, bottom: CGFloat) = (0, 0)
    }

    func avatarState(scrollOffset: CGFloat, navigationCenterY: CGFloat) -> AvatarState {
        avatarState(scrollOffset: scrollOffset, navigationCenterY: navigationCenterY, island: dynamicIsland)
    }

    private func avatarState(scrollOffset: CGFloat, navigationCenterY: CGFloat, island: CGRect?) -> AvatarState {
        let restingCenterY = layoutGeometry.scrollRange + navigationCenterY
            - layoutGeometry.distanceBetweenTitleAndAvatarMidY
        if scrollOffset > 0, let island, restingCenterY > island.midY {
            return getIslandAvatarState(scrollOffset: scrollOffset, restingCenterY: restingCenterY, island: island)
        }
        let scrollNonNegative = max(scrollOffset, 0)
        let collapseProgress = clamp(scrollOffset / layoutGeometry.fullScrollRange, to: 0...1)
        let titleY = layoutGeometry.scrollRange * (1 - collapseProgress) + navigationCenterY - min(scrollOffset, 0)
        let centerY = titleY - layoutGeometry.distanceBetweenTitleAndAvatarMidY
            - scrollNonNegative / (1 + log(1 + scrollNonNegative))
        let scrollMultiplier: CGFloat = scrollOffset > 0 ? 0.85 : 1
        return AvatarState(
            frame: CGRect(
                x: layoutMarginsGuide.layoutFrame.midX - AVATAR_SIZE / 2,
                y: centerY - AVATAR_SIZE / 2,
                width: AVATAR_SIZE,
                height: AVATAR_SIZE
            ),
            alpha: clamp((190 - scrollOffset * scrollMultiplier) / 40, to: 0...1),
            blurRadius: (1 - clamp((155 - scrollOffset * scrollMultiplier) / 155, to: 0...1)) * 30
        )
    }

    /// The avatar rides up with the content and sinks into the Dynamic Island, blurring and darkening from the top.
    /// It narrows to fit the island's flat bottom as it touches the island and fits the island's height at the end.
    private func getIslandAvatarState(
        scrollOffset: CGFloat,
        restingCenterY: CGFloat,
        island: CGRect
    ) -> AvatarState {
        let travel = restingCenterY - island.midY
        let restingGap = restingCenterY - AVATAR_SIZE / 2 - island.maxY
        let progress = clamp(scrollOffset / travel, to: 0...1)
        let entryDiameter = max(
            island.height,
            min(AVATAR_SIZE * ISLAND_ENTRY_SCALE, (island.width - island.height) * ISLAND_ENTRY_FLAT_SHARE)
        )
        // The progress at which the top of the avatar, narrowed to `entryDiameter`, reaches the island
        let entryProgress = clamp((restingGap + (AVATAR_SIZE - entryDiameter) / 2) / travel, to: ISLAND_ENTRY_PROGRESS_BOUNDS)
        let diameter = progress < entryProgress
            ? interpolate(from: AVATAR_SIZE, to: entryDiameter, progress: smoothstep(progress / entryProgress))
            : interpolate(
                from: entryDiameter,
                to: island.height,
                progress: smoothstep((progress - entryProgress) / (1 - entryProgress))
            )
        let centerY = restingCenterY - travel * progress
        let gap = centerY - diameter / 2 - island.maxY
        let approach = restingGap > 0 ? clamp(1 - gap / restingGap, to: 0...1) : 1
        // The top darkens before the avatar meets the island, so the neck grows out of black
        let topShade = ISLAND_CONTACT_TOP_SHADE * smoothstep(getProgress(of: approach, in: ISLAND_TOP_SHADE_APPROACH))
        let blurProgress = getProgress(of: approach, in: ISLAND_BLUR_APPROACH)
        // The share of the avatar's height that is already inside the island
        let depth = clamp(-gap / diameter, to: 0...1)
        return AvatarState(
            frame: CGRect(
                x: layoutMarginsGuide.layoutFrame.midX - diameter / 2,
                y: centerY - diameter / 2,
                width: diameter,
                height: diameter
            ),
            // At the end of its travel the avatar is entirely within the island
            alpha: progress < 1 ? 1 : 0,
            blurRadius: smoothstep(blurProgress) * ISLAND_AVATAR_BLUR_RADIUS,
            islandShade: (
                top: min(1, topShade + depth),
                bottom: min(1, ISLAND_CONTACT_BOTTOM_SHADE * approach + depth * ISLAND_BOTTOM_SHADE_DEPTH_RATE)
            )
        )
    }

    /// The island in window coordinates. Scrolling reads it every frame, so it is looked up only when the window
    /// or its safe area changes.
    private var islandFrameInWindow: CGRect?

    /// The island in this view's coordinates while the view's top is at the top of the screen
    var dynamicIsland: CGRect? {
        guard let islandFrameInWindow, let window,
              abs(convert(CGPoint.zero, to: window).y) < ISLAND_ALIGNMENT_TOLERANCE else {
            return nil
        }
        return convert(islandFrameInWindow, from: window)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateIslandFrameInWindow()
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        updateIslandFrameInWindow()
    }

    private func updateIslandFrameInWindow() {
        guard let window, UIDevice.current.hasDynamicIsland else {
            islandFrameInWindow = nil
            return
        }
        let safeAreaTop = window.safeAreaInsets.top
        if let reported = PrivateAPI.getExclusionRect(of: window.screen),
           abs(reported.midX - window.bounds.midX) < ISLAND_ALIGNMENT_TOLERANCE,
           reported.maxY < safeAreaTop {
            islandFrameInWindow = reported
        } else {
            islandFrameInWindow = CGRect(
                x: window.bounds.midX - DYNAMIC_ISLAND_FALLBACK_SIZE.width / 2,
                y: safeAreaTop - DYNAMIC_ISLAND_FALLBACK_SAFE_AREA_GAP - DYNAMIC_ISLAND_FALLBACK_SIZE.height,
                width: DYNAMIC_ISLAND_FALLBACK_SIZE.width,
                height: DYNAMIC_ISLAND_FALLBACK_SIZE.height
            )
        }
    }

    private let avatarBlurView = WBlurredContentView()
    /// Keeps the blur inside the avatar circle, so the island's black covers all of it
    private let islandAvatarBlurMask: CAShapeLayer = {
        let layer = CAShapeLayer()
        let side = AVATAR_SIZE + AVATAR_BLUR_PADDING * 2
        layer.frame = .square(side)
        layer.path = CGPath(
            ellipseIn: CGRect(x: AVATAR_BLUR_PADDING, y: AVATAR_BLUR_PADDING, width: AVATAR_SIZE, height: AVATAR_SIZE),
            transform: nil
        )
        return layer
    }()
    private lazy var avatarLongPressGestureRecognizer: UILongPressGestureRecognizer = {
        let gestureRecognizer = UILongPressGestureRecognizer(
            target: self,
            action: #selector(avatarLongPressed(_:))
        )
        gestureRecognizer.cancelsTouchesInView = false
        gestureRecognizer.isEnabled = false
        return gestureRecognizer
    }()
    private let balanceLabel: UILabel = {
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.font = WTypography.uiFont(.callout, content: .technical)
        label.textColor = .air.secondaryLabel
        label.textAlignment = .center
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return label
    }()
    private let balanceContainer = WSensitiveData<UILabel>(cols: 8, rows: 2, cellSize: 6, cornerRadius: 4, theme: .adaptive, alignment: .leading)
    private let balanceStack = UIStackView()
    private let accountTypeIcons = UIStackView()
    private var balanceWidthConstraint: NSLayoutConstraint!
    
    struct LayoutGeometry {
        var isShowingStatus = false

        private var isLegacyOS: Bool {
            if IOS_26_MODE_ENABLED, #available(iOS 26, iOSApplicationExtension 26, *) {
                return false
            }
            return true
        }
        
        let titleHorMargin: CGFloat = 16.0

        let distanceBetweenTitleAndAvatarMidY: CGFloat = 72

        /// The key parameter. A distance between navigation buttons and the title vertical centers.
        /// In fact, this is the real movement range for the title.
        var distanceBetweenNavButtonAndTitleStackMiddles: CGFloat { isShowingStatus ? 146 : 106 }

        /// The value is used to shift top section to be closer to the title in the collapsed mode
        private var topSectionCollapsedInset: CGFloat { isLegacyOS ? 18 : 26 }
        
        var topSectionInset: CGFloat { isLegacyOS ? 40 : 32 }

        let collapseThreshold = 0.5

        var balanceRowShift: CGFloat { isLegacyOS ? -12 : -17 }

        var scrollTopContentInset: CGFloat { distanceBetweenNavButtonAndTitleStackMiddles }
        var scrollRange: CGFloat { distanceBetweenNavButtonAndTitleStackMiddles }
        var fullScrollRange: CGFloat { distanceBetweenNavButtonAndTitleStackMiddles + topSectionCollapsedInset }
    }
    
    var layoutGeometry: LayoutGeometry { .init(isShowingStatus: updateStatus != .updated) }
        
    private let titleStack = TitleStackView()
    private let titleContainer = WTouchPassView()
    private var titleCenterYConstraint: NSLayoutConstraint!
    private var isCollapsed = false
    private var lastScrollOffset: CGFloat = 0
    private var avatarCenterYConstraint: NSLayoutConstraint!
    
    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }
    
    @MainActor required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    private func setupViews() {
        shouldAcceptTouchesOutside = true
        
        titleStack.translatesAutoresizingMaskIntoConstraints = false
        titleContainer.addSubview(titleStack)

        translatesAutoresizingMaskIntoConstraints = false
        titleContainer.translatesAutoresizingMaskIntoConstraints = false

        avatarContainer.translatesAutoresizingMaskIntoConstraints = false
        islandDropView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(avatarContainer)
        avatarContainer.addSubview(avatarBlurView)
        avatarBlurView.addSubview(avatarImageView)
        avatarContainer.addSubview(islandDropView)
        addSubview(titleContainer)
        balanceContainer.addContent(balanceLabel)
        balanceWidthConstraint = balanceContainer.widthAnchor.constraint(equalToConstant: 0)
        balanceWidthConstraint.priority = .defaultHigh
        balanceWidthConstraint.isActive = true
        balanceContainer.onMaskStateChanged = { [weak self] _ in
            self?.updateBalanceWidth()
        }
        balanceStack.translatesAutoresizingMaskIntoConstraints = false
        balanceStack.axis = .horizontal
        balanceStack.alignment = .center
        balanceStack.spacing = 5
        accountTypeIcons.axis = .horizontal
        accountTypeIcons.alignment = .center
        accountTypeIcons.spacing = 4
        accountTypeIcons.isAccessibilityElement = false
        accountTypeIcons.accessibilityElementsHidden = true
        balanceStack.addArrangedSubview(accountTypeIcons)
        balanceStack.addArrangedSubview(balanceContainer)
        addSubview(balanceStack)
                
        avatarCenterYConstraint = avatarContainer.centerYAnchor.constraint(equalTo: titleStack.centerYAnchor)
        titleCenterYConstraint = titleContainer.centerYAnchor.constraint(equalTo: topAnchor)

        NSLayoutConstraint.activate([
            avatarCenterYConstraint,
            avatarContainer.centerXAnchor.constraint(equalTo: layoutMarginsGuide.centerXAnchor),
            avatarContainer.widthAnchor.constraint(equalToConstant: AVATAR_SIZE),
            avatarContainer.heightAnchor.constraint(equalToConstant: AVATAR_SIZE),
            avatarImageView.centerXAnchor.constraint(equalTo: avatarContainer.centerXAnchor),
            avatarImageView.centerYAnchor.constraint(equalTo: avatarContainer.centerYAnchor),

            islandDropView.leadingAnchor.constraint(equalTo: avatarContainer.leadingAnchor),
            islandDropView.trailingAnchor.constraint(equalTo: avatarContainer.trailingAnchor),
            islandDropView.topAnchor.constraint(equalTo: avatarContainer.topAnchor),
            islandDropView.bottomAnchor.constraint(equalTo: avatarContainer.bottomAnchor),

            avatarBlurView.leadingAnchor.constraint(
                equalTo: avatarImageView.leadingAnchor,
                constant: -AVATAR_BLUR_PADDING
            ),
            avatarBlurView.trailingAnchor.constraint(
                equalTo: avatarImageView.trailingAnchor,
                constant: AVATAR_BLUR_PADDING
            ),
            avatarBlurView.topAnchor.constraint(equalTo: avatarImageView.topAnchor, constant: -AVATAR_BLUR_PADDING),
            avatarBlurView.bottomAnchor.constraint(
                equalTo: avatarImageView.bottomAnchor,
                constant: AVATAR_BLUR_PADDING
            ),
            
            titleStack.topAnchor.constraint(equalTo: titleContainer.topAnchor),
            titleStack.leadingAnchor.constraint(equalTo: titleContainer.leadingAnchor),
            titleStack.trailingAnchor.constraint(equalTo: titleContainer.trailingAnchor),
            titleStack.bottomAnchor.constraint(equalTo: titleContainer.bottomAnchor),

            titleCenterYConstraint,
            titleContainer.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor, constant: layoutGeometry.titleHorMargin),
            titleContainer.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -layoutGeometry.titleHorMargin),
            
            balanceStack.centerYAnchor.constraint(equalTo: titleStack.centerYAnchor, constant: 30),
            balanceStack.centerXAnchor.constraint(equalTo: titleContainer.centerXAnchor),
            balanceStack.leadingAnchor.constraint(greaterThanOrEqualTo: titleContainer.leadingAnchor),
            balanceStack.trailingAnchor.constraint(lessThanOrEqualTo: titleContainer.trailingAnchor),
                        
            heightAnchor.constraint(equalToConstant: 200) // in fact it affects almost nothing
        ])
    }

    private func updateHeaderInteractions() {
        let isDebugMenuEnabled = onLargeAvatarLongPress != nil

        avatarLongPressGestureRecognizer.isEnabled = isDebugMenuEnabled

        if isDebugMenuEnabled, avatarLongPressGestureRecognizer.view == nil {
            avatarImageView.addGestureRecognizer(avatarLongPressGestureRecognizer)
        } else if !isDebugMenuEnabled, avatarLongPressGestureRecognizer.view != nil {
            avatarImageView.removeGestureRecognizer(avatarLongPressGestureRecognizer)
        }

        avatarImageView.isUserInteractionEnabled = isDebugMenuEnabled
        titleStack.nameLabel.isUserInteractionEnabled = false
        avatarImageView.isAccessibilityElement = isDebugMenuEnabled
        avatarImageView.accessibilityLabel = isDebugMenuEnabled ? "Debug menu" : nil
        avatarImageView.accessibilityTraits = isDebugMenuEnabled ? .button : []
        titleStack.isAccessibilityElement = false
        titleStack.nameLabel.isAccessibilityElement = false
        titleStack.nameLabel.accessibilityLabel = nil
        titleStack.nameLabel.accessibilityHint = nil
        titleStack.nameLabel.accessibilityTraits = []

        var accessibilityActions: [UIAccessibilityCustomAction] = []
        if isDebugMenuEnabled {
            accessibilityActions.append(
                UIAccessibilityCustomAction(
                    name: "Open Debug Menu",
                    target: self,
                    selector: #selector(openDebugMenuFromAccessibility)
                )
            )
        }
        avatarImageView.accessibilityCustomActions = accessibilityActions.nilIfEmpty
    }

    @objc private func avatarLongPressed(_ gestureRecognizer: UILongPressGestureRecognizer) {
        guard gestureRecognizer.state == .began, !isCollapsed else { return }
        onLargeAvatarLongPress?()
    }

    @objc private func openDebugMenuFromAccessibility() -> Bool {
        guard !isCollapsed, let onLargeAvatarLongPress else { return false }
        onLargeAvatarLongPress()
        return true
    }

    func updateAll() {
        avatarImageView.config(with: accountContext.account)
        updateTitle()
        updateBalanceRow()
    }

    func updateBalance() {
        updateBalanceRow()
    }

    func setUpdateStatus(_ state: WalletUpdateStatus, animated: Bool) {
        guard updateStatus != state else { return }
        updateStatus = state
        statusAnimationId += 1
        let animationId = statusAnimationId
        switch state {
        case .waitingForNetwork:
            statusLabel.text = lang("Waiting for network…")
        case .updating:
            statusLabel.text = lang("Updating…")
        case .updated:
            break
        }
        if state != .updated {
            statusIndicator.startAnimating(animated: false)
        }
        headerTouchTarget.contentView?.invalidateIntrinsicContentSize()
        headerTouchTarget.setNeedsLayout()
        UIView.animate(
            withDuration: animated && !UIAccessibility.isReduceMotionEnabled ? 0.3 : 0,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction]
        ) {
            self.updateStatusVisibility()
        } completion: { [weak self] _ in
            guard let self, statusAnimationId == animationId, updateStatus == .updated else { return }
            statusIndicator.stopAnimating(animated: false)
        }
    }

    private func updateStatusVisibility() {
        let alpha = updateStatus == .updated ? 0 : 1 - clamp(lastScrollOffset / 32, to: 0...1)
        headerTouchTarget.contentView?.alpha = alpha
        headerTouchTarget.isAccessibilityElement = false
        headerTouchTarget.contentView?.accessibilityElementsHidden = alpha == 0
    }
    
    private func updateTitle() {
        titleStack.updateWithAccount(accountContext.account)
    }
    
    private func updateBalanceRow() {
        let balance = accountContext.balance
        balanceLabel.text = balance?.formatted(.baseCurrencyEquivalent)
        balanceContainer.isDisabled = balance == nil
        balanceContainer.isHidden = balance == nil
        updateBalanceWidth()

        for view in accountTypeIcons.arrangedSubviews {
            view.removeFromSuperview()
        }
        let addressLine = accountContext.addressLine
        var names: [String] = []
        if addressLine.isTestnet { names.append("inline_testnet") }
        if let leadingIcon = addressLine.leadingIcon {
            names.append(leadingIcon == .ledger ? "AccountTypeLedger" : "AccountTypeView")
        }
        for name in names {
            let imageView = UIImageView(image: .airBundle(name).withRenderingMode(.alwaysTemplate))
            imageView.translatesAutoresizingMaskIntoConstraints = false
            imageView.contentMode = .scaleAspectFit
            imageView.tintColor = .air.secondaryLabel
            accountTypeIcons.addArrangedSubview(imageView)
            NSLayoutConstraint.activate([
                imageView.widthAnchor.constraint(equalToConstant: 14),
                imageView.heightAnchor.constraint(equalToConstant: name == "inline_testnet" ? 14 : 14 * 2 / 3),
            ])
        }
        accountTypeIcons.isHidden = names.isEmpty
    }

    private func updateBalanceWidth() {
        // Keep the icon and balance centered together when the mask replaces the amount.
        balanceWidthConstraint.constant = balanceContainer.contentSizeThatFits(
            CGSize(width: .greatestFiniteMagnitude, height: balanceLabel.font.lineHeight)
        ).width
    }
    
    fileprivate func updateWithLastScrollOffset() {
        update(scrollOffset: lastScrollOffset)
    }

    func update(scrollOffset: CGFloat) {
        let horizontalSpace = bounds.width
        guard horizontalSpace > 0 else { return }
        guard headerTouchTarget.superview != nil else { return }
        
        lastScrollOffset = scrollOffset
        updateStatusVisibility()
        
        let navigationCenterY = headerTouchTarget.convert(headerTouchTarget.bounds.center, to: self).y
        let scrollRange = layoutGeometry.scrollRange
        let collapseProgress = max(0, min(1, scrollOffset / layoutGeometry.fullScrollRange))
        
        balanceStack.alpha = 1 - collapseProgress
        balanceStack.accessibilityElementsHidden = collapseProgress == 1
        
        let titleMinScale = 17.0 / 24.0
        let titleScale = interpolate(from: 1.0, to: titleMinScale, progress: collapseProgress)
        let titleTransform = CGAffineTransform.identity.scaledBy(x: titleScale, y: titleScale)
        let topOverscroll = -min(0, scrollOffset)
        let titlePosition = interpolate(from: scrollRange, to: 0, progress: collapseProgress) + navigationCenterY + topOverscroll
        let island = dynamicIsland
        let avatar = avatarState(scrollOffset: scrollOffset, navigationCenterY: navigationCenterY, island: island)
        let avatarScale = avatar.frame.width / AVATAR_SIZE
        avatarCenterYConstraint.constant = avatar.frame.midY - titlePosition
        avatarBlurView.transform = CGAffineTransform(scaleX: avatarScale, y: avatarScale)
        avatarBlurView.blurRadius = avatar.blurRadius
        let avatarContentZoom = island == nil ? 1 : 1 + avatar.blurRadius * ISLAND_AVATAR_BLUR_ZOOM
        avatarImageView.transform = CGAffineTransform(scaleX: avatarContentZoom, y: avatarContentZoom)
        let blurMask = island == nil ? nil : islandAvatarBlurMask
        if avatarBlurView.layer.mask !== blurMask {
            avatarBlurView.layer.mask = blurMask
        }
        avatarContainer.alpha = avatar.alpha
        islandDropView.isHidden = avatar.islandShade.top == 0
        // Once all black, the avatar is fully under the drop, which is then free to take shapes that would not cover it
        avatarBlurView.isHidden = avatar.islandShade.bottom >= 1

        let balanceTransform = CGAffineTransform.identity
            .scaledBy(x: titleScale, y: titleScale)
            .translatedBy(x: 0, y: layoutGeometry.balanceRowShift * collapseProgress)
        
        isCollapsed = collapseProgress >= layoutGeometry.collapseThreshold
        
        applyUpdate(titlePosition: titlePosition, titleTransform: titleTransform, balanceTransform: balanceTransform)
        updateTitleMaximumContentWidth(collapseProgress: collapseProgress)
        if let island, !islandDropView.isHidden {
            islandDropView.update(
                avatarCenter: islandDropView.convert(avatar.frame.center, from: self),
                avatarRadius: avatar.frame.width / 2,
                island: islandDropView.convert(island, from: self),
                shade: avatar.islandShade
            )
        }
    }

    private func updateTitleMaximumContentWidth(collapseProgress: CGFloat) {
        // The navigation title and screen move independently during transitions
        guard !shouldPreserveTitleWidth else { return }
        let titleBounds = titleStack.bounds
        guard titleBounds.width > 0 else { return }

        let navigationBounds = headerTouchTarget.convert(headerTouchTarget.bounds, to: titleStack)
        let distanceToLeadingEdge = titleBounds.midX - navigationBounds.minX
        let distanceToTrailingEdge = navigationBounds.maxX - titleBounds.midX
        let collapsedMaximumWidth = 2 * max(0, min(distanceToLeadingEdge, distanceToTrailingEdge))
        titleStack.maximumContentWidth = floor(
            interpolate(from: titleBounds.width, to: collapsedMaximumWidth, progress: collapseProgress)
        )
        titleStack.layoutIfNeeded()
    }
    
    private func applyUpdate(titlePosition: CGFloat, titleTransform: CGAffineTransform, balanceTransform: CGAffineTransform) {
        self.titleCenterYConstraint.constant = titlePosition
        self.titleStack.transform = titleTransform
        self.balanceStack.transform = balanceTransform
        self.layoutIfNeeded()
    }
}

private class TitleStackView: UIView {
    let nameLabel: UILabel = {
        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.numberOfLines = 1
        label.lineBreakMode = .byTruncatingMiddle
        label.textAlignment = .center
        label.font = WTypography.uiFont(.prominentTitle)
        label.textColor = UIColor(light: "#333333", dark: "#FFFFFF")
        return label
    }()

    private var nameWidthConstraint: NSLayoutConstraint!
    var maximumContentWidth: CGFloat? {
        didSet {
            guard maximumContentWidth != oldValue else { return }
            setNeedsLayout()
        }
    }

    init() {
        super.init(frame: .zero)
        addSubview(nameLabel)
        nameWidthConstraint = nameLabel.widthAnchor.constraint(equalToConstant: 0)
        NSLayoutConstraint.activate([
            nameWidthConstraint,
            nameLabel.centerXAnchor.constraint(equalTo: centerXAnchor),
            nameLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func updateWithAccount(_ account: MAccount) {
        guard nameLabel.text != account.displayName else { return }
        nameLabel.text = account.displayName
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: nameLabel.intrinsicContentSize.height)
    }

    override func layoutSubviews() {
        nameWidthConstraint.constant = min(bounds.width, maximumContentWidth ?? bounds.width)
        super.layoutSubviews()
    }
}
