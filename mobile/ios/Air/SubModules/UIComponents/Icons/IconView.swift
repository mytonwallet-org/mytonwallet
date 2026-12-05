//
//  IconView.swift
//  UIComponents
//
//  Created by Sina on 4/18/24.
//

import SwiftUI
import UIKit
import WalletCore
import WalletContext
import Kingfisher

private let log = Log("IconView")
public let stockTokenCornerRadiusRatio: CGFloat = 0.3

public class IconView: UIView {
    @MainActor
    public struct Configuration {
        public enum Shape {
            case circle
            case roundedSquare
            case square
        }

        public let image: UIImage?
        public let systemName: String?
        public let initials: String?
        public let shape: Shape
        public let foregroundColor: UIColor?
        public let backgroundColor: UIColor
        public let initialsFont: UIFont?

        public init(
            image: UIImage,
            shape: Shape = .circle,
            foregroundColor: UIColor? = nil,
            backgroundColor: UIColor = .clear
        ) {
            self.image = image
            self.systemName = nil
            self.initials = nil
            self.shape = shape
            self.foregroundColor = foregroundColor
            self.backgroundColor = backgroundColor
            self.initialsFont = nil
        }

        public init(
            systemName: String,
            shape: Shape = .square,
            foregroundColor: UIColor? = nil,
            backgroundColor: UIColor = .clear
        ) {
            self.image = nil
            self.systemName = systemName
            self.initials = nil
            self.shape = shape
            self.foregroundColor = foregroundColor
            self.backgroundColor = backgroundColor
            self.initialsFont = nil
        }

        public init(
            initials: String,
            backgroundColor: UIColor,
            foregroundColor: UIColor = .white,
            shape: Shape = .circle,
            initialsFont: UIFont? = nil
        ) {
            self.image = nil
            self.systemName = nil
            self.initials = initials
            self.shape = shape
            self.foregroundColor = foregroundColor
            self.backgroundColor = backgroundColor
            self.initialsFont = initialsFont
        }
    }

    private static let labelFont = UIFont.systemFont(ofSize: 20, weight: .semibold)
    private static let tokenPlaceholderTextColor = UIColor.air.secondaryLabel
    private static let tokenPlaceholderBorderColor = UIColor.air.secondaryLabel.withAlphaComponent(0.5)
    private static let tokenLoadingPlaceholderColor = UIColor.air.secondaryLabel.withAlphaComponent(0.08)
    /// Sits behind dark glyph icons, which would otherwise disappear on dark backgrounds.
    private static let darkGlyphBackingColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.94, alpha: 1) : .clear }

    private enum IconShape {
        case circle
        case roundedSquare
        case rectangle

        func cornerRadius(for size: CGFloat) -> CGFloat {
            switch self {
            case .circle:
                size / 2
            case .roundedSquare:
                size * stockTokenCornerRadiusRatio
            case .rectangle:
                0
            }
        }

        func maskPath(in rect: CGRect, cornerRadius: CGFloat) -> CGPath {
            switch self {
            case .circle:
                return UIBezierPath(ovalIn: rect).cgPath
            case .roundedSquare:
                return RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .path(in: rect)
                    .cgPath
            case .rectangle:
                return CGPath(rect: rect, transform: nil)
            }
        }
    }
    
    private(set) public var imageView: UIImageView!
    /// Shows through the transparent parts of a loaded rounded-square image
    public var roundedSquareBackgroundColor: UIColor = .black
        
    private var gradientLayer: CAGradientLayer!
    
    private var largeLabel: UILabel!
    private var tokenPlaceholderLabel: UILabel!
    private var tokenPlaceholderBorderLayer: CALayer!
    
    private var smallLabelTop: UILabel!
    private var smallLabelBottom: UILabel!
    private var smallLabelGuide: UILayoutGuide!
    private var smallLabelTopBottomConstraint: NSLayoutConstraint!
    
    private var size: CGFloat = 40
    private var sizeConstraints: [NSLayoutConstraint] = []
    
    private var imageViewChainCutoutMask: CAShapeLayer?
    private var gradientChainCutoutMask: CAShapeLayer?
    private var chainAccessoryMaskContextIconGeometry: IconAccessoryView.LayoutGeometry? = nil
    private var chainAccessoryMaskContextSize: CGFloat? = nil
    private var chainAccessoryMaskContextLayoutDirection: UIUserInterfaceLayoutDirection? = nil
    private var chainAccessoryMaskContextCornerRadius: CGFloat? = nil
    private let chainAccessoryView: IconAccessoryView
    
    private var resolveGradientColors: (() -> [CGColor]?)?
    private var iconShape: IconShape = .circle
    
    private var cachedActivityId: String?
    private var cachedAccountAvatarURL: URL?
    private var currentAccountPlaceholder: MAccount?
    private var accountAvatarState: AccountAvatarState = .none
    private var accountAvatarRetryWorkItem: DispatchWorkItem?
    private var cachedTokenId: String?
    private var cachedTokenImageURL: String?
    private var tokenImageState: TokenImageState = .none

    private enum AccountAvatarState {
        case none
        case loading
        case loaded
        case failed
        case unavailable
    }

    private enum TokenImageState {
        case none
        case loading
        case loaded
        case failed
    }
    
    public init(size: CGFloat, accessoryGeometry: IconAccessoryView.LayoutGeometry? = nil) {
        chainAccessoryView = IconAccessoryView(layoutGeometry: accessoryGeometry)
        
        super.init(frame: CGRect.square(size))

        setupView()
        setSize(size)
    }
    
    required public init?(coder: NSCoder) {
        fatalError()
    }
    
    private func setupView() {
        translatesAutoresizingMaskIntoConstraints = false
        isUserInteractionEnabled = false
        
        // add symbol image
        imageView = UIImageView()
        imageView.translatesAutoresizingMaskIntoConstraints = false
        imageView.layer.cornerRadius = 20
        imageView.layer.cornerCurve = .continuous
        imageView.layer.masksToBounds = true
        imageView.tintAdjustmentMode = .normal
        addSubview(imageView)
        NSLayoutConstraint.activate([
            imageView.topAnchor.constraint(equalTo: topAnchor),
            imageView.leadingAnchor.constraint(equalTo: leadingAnchor),
            imageView.trailingAnchor.constraint(equalTo: trailingAnchor),
            imageView.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])

        gradientLayer = CAGradientLayer()
        gradientLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
        gradientLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
        gradientLayer.cornerRadius = 20
        gradientLayer.cornerCurve = .continuous
        gradientLayer.masksToBounds = true
        layer.insertSublayer(gradientLayer, at: 0)

        tokenPlaceholderBorderLayer = CALayer()
        tokenPlaceholderBorderLayer.isHidden = true
        layer.addSublayer(tokenPlaceholderBorderLayer)
        
        // add large address name label
        largeLabel = UILabel()
        largeLabel.translatesAutoresizingMaskIntoConstraints = false
        largeLabel.font = Self.labelFont
        largeLabel.textColor = .white
        addSubview(largeLabel)
        NSLayoutConstraint.activate([
            largeLabel.centerXAnchor.constraint(equalTo: centerXAnchor),
            largeLabel.centerYAnchor.constraint(equalTo: centerYAnchor)
        ])

        tokenPlaceholderLabel = UILabel()
        tokenPlaceholderLabel.translatesAutoresizingMaskIntoConstraints = false
        tokenPlaceholderLabel.textAlignment = .center
        tokenPlaceholderLabel.adjustsFontSizeToFitWidth = true
        tokenPlaceholderLabel.minimumScaleFactor = 0.5
        tokenPlaceholderLabel.textColor = Self.tokenPlaceholderTextColor
        tokenPlaceholderLabel.isHidden = true
        addSubview(tokenPlaceholderLabel)
        NSLayoutConstraint.activate([
            tokenPlaceholderLabel.centerXAnchor.constraint(equalTo: centerXAnchor),
            tokenPlaceholderLabel.centerYAnchor.constraint(equalTo: centerYAnchor),
            tokenPlaceholderLabel.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 4),
            tokenPlaceholderLabel.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -4)
        ])
        
        // add small address name label
        smallLabelGuide = UILayoutGuide()
        addLayoutGuide(smallLabelGuide)
        
        smallLabelTop = UILabel()
        smallLabelTop.translatesAutoresizingMaskIntoConstraints = false
        smallLabelTop.setContentHuggingPriority(.required, for: .vertical)
        addSubview(smallLabelTop)
        smallLabelBottom = UILabel()
        smallLabelBottom.translatesAutoresizingMaskIntoConstraints = false
        smallLabelBottom.setContentHuggingPriority(.required, for: .vertical)
        addSubview(smallLabelBottom)
        smallLabelTopBottomConstraint = smallLabelBottom.topAnchor.constraint(equalTo: smallLabelTop.bottomAnchor, constant: 0).withPriority(.defaultHigh)
        NSLayoutConstraint.activate([
            // centered vertically
            smallLabelGuide.centerXAnchor.constraint(equalTo: centerXAnchor),
            smallLabelTop.centerXAnchor.constraint(equalTo: smallLabelGuide.centerXAnchor),
            smallLabelBottom.centerXAnchor.constraint(equalTo: smallLabelGuide.centerXAnchor),
            
            // centered vertically in container
            smallLabelGuide.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -0.333),
            
            smallLabelGuide.topAnchor.constraint(equalTo: smallLabelTop.topAnchor),
            smallLabelGuide.bottomAnchor.constraint(equalTo: smallLabelBottom.bottomAnchor),
            
            // spaced vertically
            smallLabelTopBottomConstraint
        ])
        
        smallLabelTop.textColor = .white
        smallLabelBottom.textColor = .white

        addSubview(chainAccessoryView)
        chainAccessoryView.apply(layoutGeometry: chainAccessoryView.layoutGeometry, in: self)
    }
    
    public override func layoutSubviews() {
        super.layoutSubviews()
        
        gradientLayer.frame = bounds
        chainAccessoryView.updateLayoutDirection(in: self)
        updateTokenPlaceholderAppearance()
        updateChainAccessoryMask()
    }
    
    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        gradientLayer.colors = resolveGradientColors?()
        tokenPlaceholderLabel.textColor = Self.tokenPlaceholderTextColor
        tokenPlaceholderBorderLayer.borderColor = Self.tokenPlaceholderBorderColor.cgColor
        if tokenImageState == .loading {
            imageView.backgroundColor = Self.tokenLoadingPlaceholderColor
        }
        super.traitCollectionDidChange(previousTraitCollection)
    }
    
    private func hideChainAccessoryMask() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        imageView.layer.mask = nil
        gradientLayer.mask = nil
        CATransaction.commit()
        imageViewChainCutoutMask = nil
        gradientChainCutoutMask = nil
        chainAccessoryMaskContextIconGeometry = nil
        chainAccessoryMaskContextSize = nil
        chainAccessoryMaskContextLayoutDirection = nil
        chainAccessoryMaskContextCornerRadius = nil
    }
        
    private func updateChainAccessoryMask(geometry: IconAccessoryView.LayoutGeometry? = nil,
                                          animationDuration: CGFloat = 0, onComplete: (() -> Void)? = nil) {
        guard !chainAccessoryView.isHidden, chainAccessoryView.alpha > 0.01, bounds.width > 0, bounds.height > 0 else {
            hideChainAccessoryMask()
            onComplete?()
            return
        }
        
        let lg = geometry ?? chainAccessoryView.layoutGeometry
        let layoutDirection = effectiveUserInterfaceLayoutDirection
        let iconCornerRadius = self.iconCornerRadius
        let shouldUpdateMask = chainAccessoryMaskContextSize != size
            || chainAccessoryMaskContextIconGeometry != lg
            || chainAccessoryMaskContextLayoutDirection != layoutDirection
            || chainAccessoryMaskContextCornerRadius != iconCornerRadius
        chainAccessoryMaskContextIconGeometry = lg
        chainAccessoryMaskContextSize = size
        chainAccessoryMaskContextLayoutDirection = layoutDirection
        chainAccessoryMaskContextCornerRadius = iconCornerRadius
        let area = CGRect.square(size)
        let radius = lg.fullSize / 2
        let centerIn = chainAccessoryCenter(in: area, geometry: lg, layoutDirection: layoutDirection)

        func buildPath() -> CGPath {
            let p = UIBezierPath(cgPath: iconShape.maskPath(in: area, cornerRadius: iconCornerRadius))
            p.append(UIBezierPath(ovalIn: CGRect(
                x: centerIn.x - radius,
                y: centerIn.y - radius,
                width: radius * 2,
                height: radius * 2
            )))
            return p.cgPath
        }

        func applyMask(_ existing: CAShapeLayer?, parent: CALayer) -> CAShapeLayer {
            if let m = existing {
                if shouldUpdateMask {
                    let newPath = buildPath()
                    if animationDuration > 0 {
                        let anim = CABasicAnimation(keyPath: "path")
                        anim.fromValue = m.presentation()?.path ?? m.path
                        anim.toValue = newPath
                        anim.duration = animationDuration
                        anim.timingFunction = CATransaction.animationTimingFunction() ?? CAMediaTimingFunction(name: .easeInEaseOut)
                        m.add(anim, forKey: "pathAnim")
                    }
                    CATransaction.begin()
                    CATransaction.setDisableActions(true)
                    m.path = newPath
                    CATransaction.commit()
                }
                return m
            } else {
                let m = CAShapeLayer()
                m.fillRule = .evenOdd
                m.path = buildPath()
                m.frame = area
                
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                parent.mask = m
                CATransaction.commit()
                
                return m
            }
        }

        if let onComplete, animationDuration > 0, shouldUpdateMask {
            CATransaction.begin()
            CATransaction.setCompletionBlock(onComplete)
            imageViewChainCutoutMask = applyMask(imageViewChainCutoutMask, parent: imageView.layer)
            gradientChainCutoutMask = applyMask(gradientChainCutoutMask, parent: gradientLayer)
            CATransaction.commit()
        } else {
            imageViewChainCutoutMask = applyMask(imageViewChainCutoutMask, parent: imageView.layer)
            gradientChainCutoutMask = applyMask(gradientChainCutoutMask, parent: gradientLayer)
            onComplete?()
        }
    }

    private func chainAccessoryCenter(in area: CGRect, geometry: IconAccessoryView.LayoutGeometry, layoutDirection: UIUserInterfaceLayoutDirection) -> CGPoint {
        let radius = geometry.fullSize / 2
        let x = layoutDirection == .rightToLeft
            ? area.minX - geometry.horizontalOffset + radius
            : area.maxX + geometry.horizontalOffset - radius
        return CGPoint(
            x: x,
            y: area.maxY + geometry.verticalOffset - radius
        )
    }

    /// `operationStatus`, the status of the long operation the activity started, takes the place of the activity's own
    public func config(with activity: ApiActivity, isTransactionConfirmation: Bool = false, hideMainIcon: Bool = false,
                       operationStatus: ActivityAccessoryStatus? = nil) {
        applyIconShape(.circle)
        resetAccountAvatarState()
        cachedTokenId = nil
        cachedTokenImageURL = nil
        tokenImageState = .none
        cachedActivityId = activity.id
        imageView.kf.cancelDownloadTask()
        hideTokenLoadingPlaceholder()
        hideTokenPlaceholder()
        imageView.tintColor = nil
        self.resolveGradientColors = { activity.iconColors.map(\.cgColor) }
        gradientLayer.colors = resolveGradientColors?()
        gradientLayer.isHidden = hideMainIcon
        let content = activity.avatarContent
        if case .image(let image) = content {
            largeLabel.text = nil
            smallLabelTop.text = nil
            smallLabelBottom.text = nil
            imageView.contentMode = .scaleAspectFit
            imageView.image = hideMainIcon ? nil : .airBundle(image)
        }

        configureActivityAccessory(isTransactionConfirmation ? nil : operationStatus ?? activityAccessoryStatus(for: activity))
    }

    /// The mark of an activity's status in the corner of its icon, such as the clock of one in progress; nil takes it away
    public func configureActivityAccessory(_ status: ActivityAccessoryStatus?) {
        guard let status else {
            hideChainAccessoryViewAnimated()
            return
        }
        setChainSize(18, borderWidth: 1.667, horizontalOffset: 2 + 1.667, verticalOffset: 2 + 1.667)
        switch status {
        case .pending:
            chainAccessoryView.configurePending()
        case .pendingTrusted:
            chainAccessoryView.configurePendingTrusted()
        case .failed:
            chainAccessoryView.configureError()
        case .hold:
            chainAccessoryView.configureHold()
        case .expired:
            chainAccessoryView.configureExpired()
        }
        chainAccessoryView.isHidden = false
        chainAccessoryView.alpha = 1
        chainAccessoryView.transform = .identity
        updateChainAccessoryMask()
    }
    
    private func hideChainAccessoryViewAnimated() {
        guard chainAccessoryView.alpha > 0 else {
            updateChainAccessoryMask()
            return
        }
        
        var geometry = self.chainAccessoryView.layoutGeometry
        let scale: CGFloat = 0.2
        let duration: CGFloat = 0.2
        let rx = (geometry.size + geometry.borderWidth) * (1.0 - scale) / 2.0
        geometry.size *= scale
        geometry.borderWidth *= scale
        geometry.horizontalOffset -= rx
        geometry.verticalOffset -= rx
        updateChainAccessoryMask(geometry: geometry, animationDuration: 0.1) {
            self.hideChainAccessoryMask()
        }
        UIView.animate(withDuration: duration, animations: {
            self.chainAccessoryView.alpha = 0
            self.chainAccessoryView.transform = .identity.scaledBy(x: scale, y: scale)
        })
    }

    public func config(
        with token: ApiToken?,
        isStaking: Bool = false,
        isWalletView: Bool = false,
        stakingAccessory: StakingAccessoryContent? = nil,
        shouldShowChain: Bool
    ) {
        defer {
            updateChainAccessoryMask()
        }
        
        let tokenId = token?.tokenId
        let tokenImageURL = token?.image?.nilIfEmpty
        let tokenChanged = cachedTokenId != tokenId
        let imageChanged = cachedTokenImageURL != tokenImageURL
        let shouldCancelAccountImageLoad = cachedAccountAvatarURL != nil || accountAvatarState == .loading
        resetAccountAvatarState(cancelDownload: shouldCancelAccountImageLoad)
        cachedTokenId = tokenId
        cachedTokenImageURL = tokenImageURL
        if tokenChanged || imageChanged {
            imageView.kf.cancelDownloadTask()
            imageView.image = nil
            tokenImageState = .none
        }
        hideTokenLoadingPlaceholder()
        hideTokenPlaceholder()
        largeLabel.text = nil
        smallLabelTop.text = nil
        smallLabelBottom.text = nil
        imageView.tintColor = nil
        applyIconShape(token?.isRwaStock == true ? .roundedSquare : .circle)
        resolveGradientColors = nil
        gradientLayer.colors = nil
        gradientLayer.isHidden = true
        guard let token else {
            imageView.kf.cancelDownloadTask()
            imageView.image = nil
            chainAccessoryView.reset()
            chainAccessoryView.isHidden = true
            return
        }
        imageView.contentMode = .scaleAspectFill
        guard token.tokenId != STAKED_TON_TOKEN_ID else {
            configAsStakedToken(
                inWalletTokensList: isWalletView,
                token: token,
                stakingAccessory: stakingAccessory,
                shouldShowChain: shouldShowChain
            )
            return
        }
        configureTokenImage(token: token, tokenChanged: tokenChanged, imageChanged: imageChanged)
        applyAccessory(
            stakingAccessory: stakingAccessory,
            legacyPercentFallback: isStaking && !isWalletView,
            chain: shouldShowChain && !token.isNative && !token.isVenueToken ? token.chain : nil
        )
    }
    
    public func config(with account: MAccount?, showIcon: Bool = true) {
        defer {
            updateChainAccessoryMask()
        }

        applyIconShape(.circle)
        cachedTokenId = nil
        cachedTokenImageURL = nil
        currentAccountPlaceholder = account
        let avatarURL = account?.telegramAvatarUrl
        let avatarURLChanged = cachedAccountAvatarURL != avatarURL
        if avatarURLChanged {
            resetAccountAvatarState()
            cachedAccountAvatarURL = avatarURL
            currentAccountPlaceholder = account
        }
        tokenImageState = .none
        hideTokenLoadingPlaceholder()
        hideTokenPlaceholder()
        imageView.contentMode = .center
        chainAccessoryView.isHidden = true
        if avatarURLChanged {
            imageView.kf.cancelDownloadTask()
            imageView.image = nil
        }
        guard let account else {
            resolveGradientColors = nil
            gradientLayer.colors = resolveGradientColors?()
            gradientLayer.isHidden = true
            largeLabel.text = nil
            smallLabelTop.text = nil
            smallLabelBottom.text = nil
            imageView.image = UIImage(named: "AddAccountIcon", in: AirBundle, compatibleWith: nil)?.withRenderingMode(.alwaysTemplate)
            imageView.tintColor = .air.backgroundReverse
            return
        }
        imageView.tintColor = nil
        configureAccountPlaceholder(account)
        resolveGradientColors = { account.firstAddress.gradientColors }
        gradientLayer.colors = resolveGradientColors?()
        gradientLayer.isHidden = false
        if let avatarURL {
            configureAccountAvatarImage(avatarURL, fallbackAccount: account)
        } else {
            imageView.kf.cancelDownloadTask()
            imageView.image = nil
        }
    }
    
    public func config(with earnHistoryItem: MStakingHistoryItem) {
        applyIconShape(.circle)
        resetAccountAvatarState()
        cachedTokenId = nil
        cachedTokenImageURL = nil
        tokenImageState = .none
        hideTokenLoadingPlaceholder()
        hideTokenPlaceholder()
        imageView.contentMode = .scaleAspectFill
        imageView.tintColor = nil
        largeLabel.text = nil
        smallLabelTop.text = nil
        smallLabelBottom.text = nil
        gradientLayer.isHidden = true
        imageView.image = earnHistoryItem.type.image
    }
    
    public func config(with image: UIImage?, tintColor: UIColor? = nil) {
        applyIconShape(.rectangle)
        resetAccountAvatarState()
        cachedTokenId = nil
        cachedTokenImageURL = nil
        tokenImageState = .none
        hideTokenLoadingPlaceholder()
        hideTokenPlaceholder()
        imageView.image = image
        imageView.contentMode = .center
        imageView.tintColor = tintColor
        resolveGradientColors = nil
        gradientLayer.colors = nil
        largeLabel.text = nil
        smallLabelTop.text = nil
        smallLabelBottom.text = nil
        gradientLayer.isHidden = true
        chainAccessoryView.isHidden = true
    }

    /// Centered glyph using the same gradient surface as transaction icons.
    public func config(activityImage: UIImage, gradientColors: [UIColor], shape: Configuration.Shape = .circle) {
        config(with: activityImage, tintColor: .white)
        imageView.kf.cancelDownloadTask()
        imageView.backgroundColor = .clear
        switch shape {
        case .circle: applyIconShape(.circle)
        case .roundedSquare: applyIconShape(.roundedSquare)
        case .square: applyIconShape(.rectangle)
        }
        resolveGradientColors = { gradientColors.map(\.cgColor) }
        gradientLayer.colors = resolveGradientColors?()
        gradientLayer.isHidden = false
    }

    public func config(with configuration: Configuration) {
        switch configuration.shape {
        case .circle:
            applyIconShape(.circle)
        case .roundedSquare:
            applyIconShape(.roundedSquare)
        case .square:
            applyIconShape(.rectangle)
        }

        resetAccountAvatarState()
        cachedTokenId = nil
        cachedTokenImageURL = nil
        tokenImageState = .none
        hideTokenLoadingPlaceholder()
        hideTokenPlaceholder()
        imageView.kf.cancelDownloadTask()
        resolveGradientColors = nil
        gradientLayer.colors = nil
        gradientLayer.isHidden = true
        smallLabelTop.text = nil
        smallLabelBottom.text = nil
        chainAccessoryView.reset()
        chainAccessoryView.isHidden = true
        largeLabel.font = defaultLargeLabelFont
        largeLabel.textColor = .white

        imageView.backgroundColor = configuration.backgroundColor
        if let image = configuration.image {
            imageView.image = image
            imageView.contentMode = .scaleAspectFill
            imageView.tintColor = configuration.foregroundColor
            largeLabel.text = nil
        } else if let systemName = configuration.systemName {
            imageView.image = UIImage(systemName: systemName)
            imageView.contentMode = .center
            imageView.tintColor = configuration.foregroundColor
            largeLabel.text = nil
        } else {
            imageView.image = nil
            imageView.contentMode = .center
            imageView.tintColor = nil
            largeLabel.text = configuration.initials
            largeLabel.textColor = configuration.foregroundColor
            largeLabel.font = configuration.initialsFont ?? defaultLargeLabelFont
        }
        updateChainAccessoryMask()
    }

    public func config(
        withRemoteImageURL url: URL?,
        placeholder: Configuration
    ) {
        config(with: placeholder)
        guard let url else { return }
        let placeholderImage = imageView.image
        imageView.contentMode = .scaleAspectFill
        imageView.kf.setImage(
            with: url,
            placeholder: placeholderImage,
            options: [.transition(.fade(0.15))]
        ) { [weak self] result in
            guard let self, case .success(let value) = result,
                  self.imageView.image === value.image else { return }
            self.largeLabel.text = nil
        }
    }
    
    private func configAsStakedToken(
        inWalletTokensList: Bool,
        token: ApiToken,
        stakingAccessory: StakingAccessoryContent?,
        shouldShowChain: Bool
    ) {
        var forceShowPercent = false
        if inWalletTokensList {
            imageView.kf.cancelDownloadTask()
            imageView.image = UIImage(named: "chain_ton", in: AirBundle, compatibleWith: nil)!
            tokenImageState = .loaded
        } else {
            configureTokenImage(token: token, tokenChanged: false, imageChanged: false)
            forceShowPercent = tokenImageState == .failed
        }
        let accessoryChain: ApiChain? = shouldShowChain && !inWalletTokensList ? .ton : nil
        if stakingAccessory == nil, !forceShowPercent, accessoryChain != nil {
            imageView.kf.cancelDownloadTask()
        }
        applyAccessory(
            stakingAccessory: stakingAccessory,
            legacyPercentFallback: forceShowPercent,
            chain: accessoryChain
        )
    }

    private func applyAccessory(
        stakingAccessory: StakingAccessoryContent?,
        legacyPercentFallback: Bool,
        chain: ApiChain?
    ) {
        if let stakingAccessory {
            chainAccessoryView.configurePercentBadge(isActive: stakingAccessory == .active)
            chainAccessoryView.isHidden = false
        } else if legacyPercentFallback {
            chainAccessoryView.configurePercentBadge()
            chainAccessoryView.isHidden = false
        } else if let chain {
            chainAccessoryView.configureChain(chain)
            chainAccessoryView.isHidden = false
        } else {
            chainAccessoryView.isHidden = true
        }
    }

    public func setSize(_ size: CGFloat) {
        self.size = size
        self.bounds = .init(x: 0, y: 0, width: size, height: size)

        NSLayoutConstraint.deactivate(self.sizeConstraints)
        self.sizeConstraints = [
            imageView.heightAnchor.constraint(equalToConstant: size),
            imageView.widthAnchor.constraint(equalToConstant: size)
        ]
        NSLayoutConstraint.activate(sizeConstraints)

        self.gradientLayer.frame = self.bounds
        self.imageView.frame = self.bounds
        
        applyIconShape(iconShape)

        largeLabel.font = defaultLargeLabelFont
        if size >= 80 {
            smallLabelTop.font = UIFont.roundedNative(ofSize: 24, weight: .heavy)
            smallLabelBottom.font = UIFont.roundedNative(ofSize: 24, weight: .heavy)
            smallLabelTopBottomConstraint.constant = -2.333
        } else if size >= 40 {
            smallLabelTop.font = UIFont.roundedNative(ofSize: 12, weight: .heavy)
            smallLabelBottom.font = UIFont.roundedNative(ofSize: 12, weight: .heavy)
            smallLabelTopBottomConstraint.constant = -1.333
        } else {
            smallLabelTop.font = UIFont.roundedNative(ofSize: 9, weight: .heavy)
            smallLabelBottom.font = UIFont.roundedNative(ofSize: 9, weight: .heavy)
            smallLabelTopBottomConstraint.constant = -1
        }
        
        updateTokenPlaceholderAppearance()
        updateChainAccessoryMask()
    }

    private var defaultLargeLabelFont: UIFont {
        if size >= 80 {
            UIFont.roundedNative(ofSize: 32, weight: .bold)
        } else if size >= 40 {
            UIFont.roundedNative(ofSize: 16, weight: .bold)
        } else {
            UIFont.roundedNative(ofSize: 14, weight: .bold)
        }
    }

    private var iconCornerRadius: CGFloat {
        iconShape.cornerRadius(for: size)
    }

    private func applyIconShape(_ shape: IconShape) {
        iconShape = shape
        let cornerRadius = iconCornerRadius
        imageView.layer.cornerRadius = cornerRadius
        gradientLayer.cornerRadius = cornerRadius
        updateTokenPlaceholderAppearance()
    }
        
    public func setChainSize(_ size: CGFloat, borderWidth: CGFloat, horizontalOffset: CGFloat, verticalOffset: CGFloat) {
        let geometry = IconAccessoryView.LayoutGeometry(
            size: size,
            borderWidth: borderWidth,
            horizontalOffset: horizontalOffset,
            verticalOffset: verticalOffset
        )
        if geometry != self.chainAccessoryView.layoutGeometry {
            chainAccessoryView.apply(layoutGeometry: geometry, in: self)
            updateChainAccessoryMask()
        }
    }

    private func configureAccountPlaceholder(_ account: MAccount) {
        let content = account.avatarContent
        switch content {
        case .initial(let string):
            largeLabel.text = string
            smallLabelTop.text = nil
            smallLabelBottom.text = nil
        case .sixCharacters(let string, let string2):
            largeLabel.text = nil
            smallLabelTop.text = string
            smallLabelBottom.text = string2
        case .typeIcon:
            largeLabel.text = nil
            smallLabelTop.text = nil
            smallLabelBottom.text = nil
        case .image(_):
            largeLabel.text = nil
            smallLabelTop.text = nil
            smallLabelBottom.text = nil
        }
    }

    private func hideAccountPlaceholder() {
        largeLabel.text = nil
        smallLabelTop.text = nil
        smallLabelBottom.text = nil
    }

    private func configureAccountAvatarImage(_ avatarURL: URL, fallbackAccount account: MAccount) {
        imageView.contentMode = .scaleAspectFill
        switch accountAvatarState {
        case .loaded:
            guard imageView.image != nil else {
                accountAvatarState = .none
                break
            }
            hideAccountPlaceholder()
            return
        case .loading:
            return
        case .failed, .unavailable:
            imageView.image = nil
            configureCurrentAccountPlaceholder(fallback: account)
            return
        case .none:
            break
        }

        accountAvatarState = .loading
        if imageView.image != nil {
            hideAccountPlaceholder()
        }

        imageView.kf.setImage(
            with: avatarURL,
            placeholder: nil,
            options: [
                .processor(SVGImageProcessor.default),
                .cacheSerializer(SVGImageProcessor.cacheSerializer),
                .transition(.fade(0.2)),
                .keepCurrentImageWhileLoading,
                .alsoPrefetchToMemory,
                .cacheOriginalImage,
            ]
        ) { [weak self] result in
            guard let self, self.cachedAccountAvatarURL == avatarURL else { return }
            switch result {
            case .success(let value):
                if value.image.size.width <= 1, value.image.size.height <= 1 {
                    self.accountAvatarRetryWorkItem?.cancel()
                    self.accountAvatarRetryWorkItem = nil
                    self.accountAvatarState = .unavailable
                    self.imageView.image = nil
                    self.configureCurrentAccountPlaceholder(fallback: account)
                } else {
                    self.accountAvatarRetryWorkItem?.cancel()
                    self.accountAvatarRetryWorkItem = nil
                    self.accountAvatarState = .loaded
                    self.hideAccountPlaceholder()
                }
            case .failure(let error):
                guard !error.isTaskCancelled else { return }
                self.accountAvatarState = .failed
                self.imageView.image = nil
                self.configureCurrentAccountPlaceholder(fallback: account)
                self.scheduleAccountAvatarRetry(for: avatarURL, fallbackAccount: account)
            }
        }
    }

    private func scheduleAccountAvatarRetry(for avatarURL: URL, fallbackAccount account: MAccount) {
        accountAvatarRetryWorkItem?.cancel()
        let workItem = DispatchWorkItem { [weak self] in
            guard let self, self.cachedAccountAvatarURL == avatarURL, self.accountAvatarState == .failed else { return }

            self.accountAvatarRetryWorkItem = nil
            self.accountAvatarState = .none
            self.configureAccountAvatarImage(avatarURL, fallbackAccount: self.currentAccountPlaceholder ?? account)
        }

        accountAvatarRetryWorkItem = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: workItem)
    }

    private func resetAccountAvatarState(cancelDownload: Bool = true) {
        if cancelDownload {
            imageView.kf.cancelDownloadTask()
        }
        currentAccountPlaceholder = nil
        cachedAccountAvatarURL = nil
        accountAvatarState = .none
        accountAvatarRetryWorkItem?.cancel()
        accountAvatarRetryWorkItem = nil
    }

    private func configureCurrentAccountPlaceholder(fallback account: MAccount) {
        configureAccountPlaceholder(currentAccountPlaceholder ?? account)
    }

    private func configureTokenImage(token: ApiToken, tokenChanged: Bool, imageChanged: Bool) {
        guard let url = Self.validTokenImageURL(from: token.image?.nilIfEmpty) else {
            tokenImageState = .failed
            showTokenPlaceholder(for: token)
            return
        }

        switch tokenImageState {
        case .loaded:
            guard imageView.image != nil else {
                log.error("token icon loaded state missing image tokenId=\(token.tokenId, .public) symbol=\(token.symbol, .public) url=\(url.absoluteString, .public)")
                tokenImageState = .none
                configureTokenImage(token: token, tokenChanged: tokenChanged, imageChanged: imageChanged)
                return
            }
            hideTokenLoadingPlaceholder()
            hideTokenPlaceholder()
        case .failed:
            hideTokenLoadingPlaceholder()
            showTokenPlaceholder(for: token)
        case .loading:
            showTokenLoadingPlaceholder()
            hideTokenPlaceholder()
        case .none:
            hideTokenPlaceholder()
            tokenImageState = .loading
            showTokenLoadingPlaceholder()
            let options = Self.tokenImageOptions(
                url: url,
                tokenImageURL: token.image?.nilIfEmpty,
                tokenChanged: tokenChanged,
                imageChanged: imageChanged
            )
            let tokenId = token.tokenId
            let tokenImageURL = token.image?.nilIfEmpty
            imageView.kf.setImage(with: url, placeholder: nil, options: options) { [weak self] result in
                guard let self, self.cachedTokenId == tokenId, self.cachedTokenImageURL == tokenImageURL else { return }
                switch result {
                case .success:
                    self.tokenImageState = .loaded
                    self.hideTokenLoadingPlaceholder()
                    self.hideTokenPlaceholder()
                case .failure(let error):
                    guard !error.isTaskCancelled else { return }
                    log.error("token icon image load failed tokenId=\(token.tokenId, .public) symbol=\(token.symbol, .public) url=\(url.absoluteString, .public) error=\(error, .public)")
                    self.tokenImageState = .failed
                    self.hideTokenLoadingPlaceholder()
                    self.showTokenPlaceholder(for: token)
                }
            }
        }
    }

    private func showTokenPlaceholder(for token: ApiToken) {
        imageView.kf.cancelDownloadTask()
        imageView.image = nil
        gradientLayer.isHidden = true
        tokenPlaceholderLabel.text = Self.tokenInitials(
            from: token.displayName(strippingLabelWhenShown: false).nilIfEmpty ?? token.symbol
        )
        tokenPlaceholderLabel.isHidden = false
        tokenPlaceholderBorderLayer.isHidden = false
        updateTokenPlaceholderAppearance()
    }

    private func hideTokenPlaceholder() {
        tokenPlaceholderLabel.text = nil
        tokenPlaceholderLabel.isHidden = true
        tokenPlaceholderBorderLayer.isHidden = true
    }

    private func showTokenLoadingPlaceholder() {
        imageView.backgroundColor = Self.tokenLoadingPlaceholderColor
    }

    private func hideTokenLoadingPlaceholder() {
        guard tokenImageState == .loaded else {
            imageView.backgroundColor = .clear
            return
        }
        // A stock tile would surround round artwork, such as XYZ 100 and PAX Gold, with black corners.
        if iconShape == .roundedSquare, imageView.image.map(Self.isRoundArtwork) == true {
            applyIconShape(.circle)
        }
        imageView.backgroundColor = iconShape == .roundedSquare ? roundedSquareBackgroundColor
            : imageView.image.map(Self.isDarkGlyph) == true ? Self.darkGlyphBackingColor : .clear
    }

    /// A dark shape that leaves much of its circle transparent, such as Hyperliquid's ETH and XRP icons.
    static func isDarkGlyph(_ image: UIImage) -> Bool {
        let side = 16
        guard let pixels = sampledPixels(of: image, side: side) else { return false }
        var inside = 0
        var covered = 0
        var luminance = 0.0
        for y in 0..<side {
            for x in 0..<side {
                let dx = Double(x) + 0.5 - Double(side) / 2
                let dy = Double(y) + 0.5 - Double(side) / 2
                guard dx * dx + dy * dy <= Double(side * side) / 4 else { continue }
                inside += 1
                let pixel = (y * side + x) * 4
                let alpha = Double(pixels[pixel + 3]) / 255
                guard alpha > 0.5 else { continue }
                covered += 1
                luminance += (0.2126 * Double(pixels[pixel]) + 0.7152 * Double(pixels[pixel + 1])
                    + 0.0722 * Double(pixels[pixel + 2])) / 255 / alpha
            }
        }
        guard covered > 0 else { return false }
        return Double(covered) / Double(inside) < 0.75 && luminance / Double(covered) < 0.3
    }

    /// Artwork that leaves the corners of its square transparent and fills a circle out to near its edge.
    static func isRoundArtwork(_ image: UIImage) -> Bool {
        let side = 32
        guard let pixels = sampledPixels(of: image, side: side) else { return false }
        func isOpaque(_ x: Double, _ y: Double) -> Bool {
            pixels[(Int(y * Double(side)) * side + Int(x * Double(side))) * 4 + 3] > 128
        }
        // These corner points lie inside a stock tile's rounded corners but outside the inscribed circle.
        guard [(0.12, 0.12), (0.88, 0.12), (0.12, 0.88), (0.88, 0.88)].allSatisfy({ !isOpaque($0.0, $0.1) }) else {
            return false
        }
        let rim = (0..<36).filter { step in
            let angle = Double(step) * .pi / 18
            return isOpaque(0.5 + 0.4 * cos(angle), 0.5 + 0.4 * sin(angle))
        }
        return rim.count >= 32
    }

    /// RGBA pixels, premultiplied, of the image drawn into a square of the given side.
    private static func sampledPixels(of image: UIImage, side: Int) -> [UInt8]? {
        guard let cgImage = image.cgImage else { return nil }
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                          bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(cgImage, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        return drawn ? pixels : nil
    }

    private func updateTokenPlaceholderAppearance() {
        tokenPlaceholderLabel.font = UIFont.roundedNative(ofSize: max(10, size * 0.45), weight: .bold)
        tokenPlaceholderBorderLayer.frame = bounds
        tokenPlaceholderBorderLayer.borderWidth = max(1, size * 0.025)
        tokenPlaceholderBorderLayer.borderColor = Self.tokenPlaceholderBorderColor.cgColor
        tokenPlaceholderBorderLayer.cornerRadius = iconCornerRadius
        tokenPlaceholderBorderLayer.cornerCurve = iconShape == .roundedSquare ? .continuous : .circular
    }

    /// The token's picture as this view loads it, for places that take an image rather than a view, such as native menus
    static func loadTokenImage(_ token: ApiToken) async -> UIImage? {
        let imageURLString = token.image?.nilIfEmpty
        guard let url = validTokenImageURL(from: imageURLString) else { return nil }
        let options = tokenImageOptions(
            url: url,
            tokenImageURL: imageURLString,
            tokenChanged: true,
            imageChanged: true
        )
        return try? await KingfisherManager.shared.retrieveImage(with: url, options: options).image
    }

    private static func validTokenImageURL(from string: String?) -> URL? {
        guard let string, let url = URL(string: string), url.scheme?.nilIfEmpty != nil else { return nil }
        return url
    }

    private static func tokenImageOptions(
        url: URL,
        tokenImageURL: String?,
        tokenChanged: Bool,
        imageChanged: Bool
    ) -> KingfisherOptionsInfo {
        var options: KingfisherOptionsInfo = [
            .transition(.fade(0.2)),
            .backgroundDecode,
            .alsoPrefetchToMemory,
            .cacheOriginalImage,
        ]
        if !(tokenChanged || imageChanged) {
            options.append(.keepCurrentImageWhileLoading)
        }
        if isSVGImageURL(url, originalString: tokenImageURL) {
            options.append(.processor(SVGImageProcessor.default))
            options.append(.cacheSerializer(SVGImageProcessor.cacheSerializer))
        }
        return options
    }

    private static func isSVGImageURL(_ url: URL, originalString: String?) -> Bool {
        if url.pathExtension.lowercased() == "svg" {
            return true
        }

        guard url.scheme?.lowercased() == "data",
              let originalString,
              originalString.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("data:image/svg+xml") else {
            return false
        }
        return true
    }

    private static func tokenInitials(from name: String) -> String {
        let parts = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        if parts.count >= 2 {
            return String(parts.prefix(2).compactMap(\.first)).uppercased()
        }
        if let first = parts.first {
            return String(first.prefix(2)).uppercased()
        }
        return "?"
    }
}
