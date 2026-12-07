//
//  WScalableButton.swift
//  MyWalletAir
//
//  Created by Sina on 11/22/24.
//

import UIKit
import WalletContext

public class WScalableButton: UIControl {
    
    public enum Style {
        case standard, thinGlass, plain
    }
    
    public var onTap: (() -> Void)?

    public let style: Style
    private let imageSize: CGSize?
    
    /// If nil then UIColor.label is used
    public var titleColor: UIColor? {
        didSet {
            titleLabel.textColor = titleColor
        }
    }

    /// If nil then .tintColor is used
    public var imageTintColor: UIColor? {
        didSet {
            imageView.tintColor = imageTintColor
        }
    }
    
    public var fillColor: UIColor? {
        didSet {
            assert(style == .thinGlass || style == .plain)
            if style == .plain { containerView.backgroundColor = fillColor }
            else { thinGlassView?.fillColor = fillColor }
        }
    }

    public var highlightedFillColor: UIColor? {
        didSet {
            assert(style == .thinGlass || style == .plain)
        }
    }

    public var edgeColor: UIColor? {
        didSet {
            assert(style == .thinGlass || style == .plain)
            if style == .thinGlass { thinGlassView?.edgeColor = edgeColor }
        }
    }

    public static let preferredHeight: CGFloat = 62
    public static let preferredCornerRadius: CGFloat = 26
    public static let preferredImageSize = CGSize(width: 27, height: 27)
    static let preferredTitleHeight: CGFloat = 16
    static let preferredTitleTracking: CGFloat = -0.24

    static var preferredTitleFont: UIFont {
        WTypography.uiFont(.footnoteEmphasized).withSize(Language.current == .ru ? 11.5 : 13)
    }

    static var preferredTitleParagraphStyle: NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = preferredTitleHeight
        style.maximumLineHeight = preferredTitleHeight
        style.alignment = .center
        return style
    }

    private let baseCornerRadius: CGFloat = WScalableButton.preferredCornerRadius

    private let imageView: UIImageView = {
        let view = UIImageView()
        view.contentMode = .scaleAspectFit
        view.translatesAutoresizingMaskIntoConstraints = false
        view.tintColor = .tintColor
        return view
    }()

    private let baseTitleLabelFont = WScalableButton.preferredTitleFont
    private let titleLabelHorMargin: CGFloat = 8

    private lazy var titleLabel: UILabel = {
        let label = UILabel()
        label.font = baseTitleLabelFont
        label.textColor = UIColor.label
        label.translatesAutoresizingMaskIntoConstraints = false
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.5
        label.textAlignment = .center
        return label
    }()

    private lazy var containerView: UIView = {
        switch style {
        case .standard:
            if #available(iOS 26, iOSApplicationExtension 26, *) {
                let effect = UIGlassEffect(style: .regular)
                effect.isInteractive = true
                effect.tintColor = UIColor.air.folderFill
                let view = UIVisualEffectView(effect: effect)
                view.cornerConfiguration = .corners(radius: .init(floatLiteral: baseCornerRadius))
                return view
            }
            
            let view = UIView()
            view.backgroundColor = .air.groupedItem
            view.layer.cornerRadius = baseCornerRadius
            view.layer.cornerCurve = .continuous
            view.clipsToBounds = true
            view.isUserInteractionEnabled = false
            return view
            
        case .plain:
            let view = UIView()
            view.layer.cornerRadius = baseCornerRadius
            view.layer.cornerCurve = .continuous
            view.isUserInteractionEnabled = false
            return view

        case .thinGlass:
            let view = ThinGlassView()
            view.cornerRadius = baseCornerRadius
            view.isUserInteractionEnabled = false
            return view
        }
    }()
    
    private var thinGlassView: ThinGlassView? {
        guard let cv = containerView as? ThinGlassView else {
            assertionFailure()
            return nil
        }
        return cv
    }
    
    private var containerContentView: UIView {
        switch style {
        case .standard:
            if #available(iOS 26, iOSApplicationExtension 26, *), let effectView = containerView as? UIVisualEffectView {
                effectView.contentView
            } else {
                containerView
            }
        case .thinGlass, .plain:
            containerView
        }
    }

    public init(
        title: String,
        image: UIImage?,
        imageSize: CGSize? = nil,
        style: Style = .standard,
        onTap: (() -> Void)? = nil
    ) {
        self.style = style
        self.imageSize = imageSize ?? Self.preferredImageSize
        self.onTap = onTap
        super.init(frame: .zero)
        setup()
        configure(title: title, image: image)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func configure(title: String, image: UIImage?) {
        titleLabel.attributedText = NSAttributedString(string: title, attributes: [
            .kern: Self.preferredTitleTracking,
            .paragraphStyle: Self.preferredTitleParagraphStyle,
        ])
        imageView.image = image
        accessibilityLabel = title
    }
    
    private func setup() {
        translatesAutoresizingMaskIntoConstraints = false
        isAccessibilityElement = true
        accessibilityTraits = .button

        containerView.translatesAutoresizingMaskIntoConstraints = false
        containerView.isAccessibilityElement = false
        imageView.isAccessibilityElement = false
        titleLabel.isAccessibilityElement = false
        
        containerContentView.addSubview(imageView)
        containerContentView.addSubview(titleLabel)

        addSubview(containerView)

        var constraints: [NSLayoutConstraint] = [
            containerView.leadingAnchor.constraint(equalTo: leadingAnchor),
            containerView.trailingAnchor.constraint(equalTo: trailingAnchor),
            containerView.centerYAnchor.constraint(equalTo: centerYAnchor),
            // Keep the content layout fixed so the icon and title scale as one unit.
            containerView.heightAnchor.constraint(equalToConstant: Self.preferredHeight),
                  
            imageView.centerXAnchor.constraint(equalTo: containerContentView.centerXAnchor, constant: 0),
            imageView.centerYAnchor.constraint(equalTo: containerContentView.topAnchor, constant: 21.5),
            
            titleLabel.bottomAnchor.constraint(equalTo: containerContentView.bottomAnchor, constant: -9),
            titleLabel.heightAnchor.constraint(equalToConstant: Self.preferredTitleHeight),
            titleLabel.leadingAnchor.constraint(equalTo: containerContentView.leadingAnchor, constant: titleLabelHorMargin),
            titleLabel.trailingAnchor.constraint(equalTo: containerContentView.trailingAnchor, constant: -titleLabelHorMargin),
        ]
        if let imageSize {
            constraints += [
                imageView.widthAnchor.constraint(equalToConstant: imageSize.width),
                imageView.heightAnchor.constraint(equalToConstant: imageSize.height),
            ]
        }
        NSLayoutConstraint.activate(constraints)

        addTarget(self, action: #selector(didTap), for: .touchUpInside)
        
        if #available(iOS 26, iOSApplicationExtension 26, *) {
            let g = UITapGestureRecognizer(target: self, action: #selector(didTap))
            containerView.addGestureRecognizer(g)
        }
    }

    public override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.noIntrinsicMetric, height: Self.preferredHeight)
    }

    public override var isHighlighted: Bool {
        didSet {
            switch style {
            case .standard:
                guard !IOS_26_MODE_ENABLED else { return }
                UIView.animate(withDuration: isHighlighted ? 0.1 : 0.3, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
                    self.containerView.backgroundColor = self.isHighlighted ? .air.highlight : .air.groupedItem
                }
            case .plain:
                UIView.animate(withDuration: isHighlighted ? 0.1 : 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
                    self.alpha = self.isHighlighted ? 0.5 : 1
                }
            case .thinGlass:
                UIView.animate(withDuration: isHighlighted ? 0.1 : 0.3, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
                    let fillColor = self.fillColor
                    var effectiveFillColor = fillColor
                    var transform: CGAffineTransform = .identity
                    if self.isHighlighted {
                        effectiveFillColor = self.highlightedFillColor ?? fillColor?.withAlphaComponent(max(fillColor?.alpha ?? 0, 0.2))
                        let scale: CGFloat = 1.15
                        transform = CGAffineTransform(scaleX: scale, y: scale)
                    }
                    self.thinGlassView?.fillColor = effectiveFillColor
                    self.transform = transform
                }
            }
        }
    }

    @objc private func didTap() {
        onTap?()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if traitCollection.hasDifferentColorAppearance(comparedTo: previousTraitCollection) {
            if titleColor == nil {
                titleLabel.textColor = UIColor.label
            }
            if imageTintColor == nil {
                imageView.tintColor = .tintColor
            }
        }
    }
    
    public override func layoutSubviews() {
        super.layoutSubviews()

        let scale = min(1, max(0, bounds.height / Self.preferredHeight))
        containerView.alpha = scale
        containerView.transform = CGAffineTransform(scaleX: scale, y: scale)
    }
}

extension WScalableButton: HomeToolbarGlyphLocating {
    public var glyphFrame: CGRect {
        imageView.convert(imageView.bounds, to: self)
    }

    /// The title's font as the row fitted it, for a copy of the button to draw its title the same way
    public var titleFont: UIFont {
        get { titleLabel.font }
        set { titleLabel.font = newValue }
    }
}

extension WScalableButton: ButtonsToolbarItem {

    public func onToolbarLayout(layoutContext: ButtonsToolbarLayoutContext) {
        guard let text = titleLabel.text?.nilIfEmpty else { return }
        switch layoutContext.pass {
        case .draft:
            let availableWidth = layoutContext.itemWidth - titleLabelHorMargin * 2
            let maxFont = self.maxFontSize(for: text, maxWidth: availableWidth)
            if let lFont = layoutContext.font {
                if lFont.pointSize > maxFont.pointSize {
                    layoutContext.font = maxFont
                }
            } else {
                layoutContext.font = maxFont
            }
        case .finalizing:
            titleLabel.font = layoutContext.font ?? baseTitleLabelFont
        }
    }

    private func maxFontSize(for text: String, maxWidth: CGFloat) -> UIFont {
        // In most cases the base font is good enough so we check it immediately
        let width = (text as NSString).size(withAttributes: [.font: baseTitleLabelFont, .kern: Self.preferredTitleTracking]).width
        if width <= maxWidth {
            return baseTitleLabelFont
        }
        
        let minSize: CGFloat = 6
        let maxSize: CGFloat = baseTitleLabelFont.pointSize
        let tolerance: CGFloat = 0.5
        var low = minSize
        var high = maxSize
        while (high - low) > tolerance {
            let mid = (low + high) / 2
            let font = baseTitleLabelFont.withSize(mid)
            let width = (text as NSString).size(withAttributes: [.font: font, .kern: Self.preferredTitleTracking]).width
            if width <= maxWidth {
                low = mid
            } else {
                high = mid
            }
        }
        return baseTitleLabelFont.withSize(low)
    }
}

// MARK: - Toolbar

@MainActor
public protocol ButtonsToolbarItem {
    func onToolbarLayout(layoutContext: ButtonsToolbarLayoutContext)
}

public class ButtonsToolbarLayoutContext {
    enum Pass {
        case draft
        case finalizing
    }
    
    var font: UIFont?
    var itemWidth: CGFloat
    var pass: Pass
    
    init(font: UIFont? = nil, itemWidth: CGFloat, pass: Pass) {
        self.font = font
        self.itemWidth = itemWidth
        self.pass = pass
    }
}

open class ButtonsToolbar: UIView {
    public static let preferredItemWidth: CGFloat = 100
    public static var preferredSpacing: CGFloat { screenWidth < 390 ? 8 : 10 }

    private struct ArrangedView {
        let view: UIView
        let toolbarItem: (any ButtonsToolbarItem)?
        let widthConstraint: NSLayoutConstraint
    }

    private var arrangedSubviews: [ArrangedView] = []
    private var updateCounter: Int = 0
    private var minItemWidth: CGFloat { Self.preferredItemWidth }
    private let stackView = UIStackView()
    
    public var spacing: CGFloat {
        didSet {
            if oldValue != spacing {
                stackView.spacing = spacing
                update()
            }
        }
    }
    
    public override init(frame: CGRect) {
        spacing = Self.preferredSpacing
        super.init(frame: frame)
        setupStackView()
    }
    
    @MainActor public required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupStackView() {
        stackView.axis = .horizontal
        stackView.alignment = .fill
        stackView.distribution = .fillEqually
        stackView.spacing = spacing
        stackView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stackView)
        NSLayoutConstraint.activate([
            stackView.centerXAnchor.constraint(equalTo: centerXAnchor),
            stackView.topAnchor.constraint(equalTo: topAnchor),
            stackView.bottomAnchor.constraint(equalTo: bottomAnchor),
            stackView.leftAnchor.constraint(greaterThanOrEqualTo: leftAnchor),
            stackView.rightAnchor.constraint(lessThanOrEqualTo: rightAnchor),
        ])
    }
    
    public func beginUpdate() {
        updateCounter += 1
    }
    
    public func endUpdate() {
        updateCounter -= 1
        assert(updateCounter >= 0)
        if updateCounter <= 0 {
            updateCounter = 0
            setNeedsLayout()
        }
    }
    
    public func update() {
        beginUpdate()
        endUpdate()
    }
    
    public func addArrangedSubview(_ view: UIView) {
        beginUpdate()
        defer {
            endUpdate()
        }
        stackView.addArrangedSubview(view)
        view.tintColor = .tintColor
        let widthConstraint = view.widthAnchor.constraint(equalToConstant: minItemWidth)
        widthConstraint.priority = UILayoutPriority(999)
        arrangedSubviews.append(.init(view: view, toolbarItem: view as? ButtonsToolbarItem, widthConstraint: widthConstraint))
        NSLayoutConstraint.activate([
             widthConstraint,
             view.heightAnchor.constraint(equalTo: stackView.heightAnchor)
        ])
    }
        
    public override func layoutSubviews() {
        super.layoutSubviews()
        
        let width = bounds.width
        
        let visibleItems = arrangedSubviews.filter { !$0.view.isHidden }
        let visibleCount = visibleItems.count
        let visibleCountF = CGFloat(visibleItems.count)
        let availableItemWidth = visibleCount > 0 ? max(0, (width - spacing * (visibleCountF - 1)) / visibleCountF) : minItemWidth
        let displayScale = max(1, traitCollection.displayScale)
        // Keep equal, whole-pixel widths without overflowing and compressing one button.
        let itemWidth = (min(availableItemWidth, minItemWidth) * displayScale).rounded(.down) / displayScale
        
        let context = ButtonsToolbarLayoutContext(font: nil, itemWidth: itemWidth, pass: .draft)
        visibleItems.forEach { arrangedView in
            if let item = arrangedView.toolbarItem {
                item.onToolbarLayout(layoutContext: context)
            }
        }
        context.pass = .finalizing
        visibleItems.forEach { arrangedView in
            if let item = arrangedView.toolbarItem {
                item.onToolbarLayout(layoutContext: context)
            }
        }
        for btn in arrangedSubviews {
            let width = btn.view.isHidden ? 0 : itemWidth
            if btn.widthConstraint.constant != width { btn.widthConstraint.constant = width }
        }
    }
}
