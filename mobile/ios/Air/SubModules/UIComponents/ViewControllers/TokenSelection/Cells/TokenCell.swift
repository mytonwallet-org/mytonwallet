//
//  TokenCell.swift
//  UIComponents
//
//  Created by Sina on 5/10/24.
//

import Foundation
import UIKit
import SwiftUI
import WalletCore
import WalletContext

public final class TokenCell: UICollectionViewCell {
    public enum SecondaryAmountMode: Equatable {
        case balanceValue
        case tokenPrice
        case balanceValueOrPrice
    }
    
    private static let horizontalInset: CGFloat = 12
    private static let tokenImageToTextSpacing: CGFloat = 10
    private let selectionIndicatorView = UIImageView(image: UIImage(systemName: "checkmark.circle.fill"))

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }
    
    public required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    private var onSelect: (() -> Void)? = nil
    private let stackView = WHighlightStackView()
    private let iconContainer = UIView()
    private var fiatIconView: UIView?
    private let iconView = IconView(size: 40, accessoryGeometry: .forIcon40)
    private let contentStackView = UIStackView()
    private let leftLabelsStackView = UIStackView()
    private let titleRowStackView = UIStackView()
    private let titleLabel = UILabel()
    private let descriptionLabel = UILabel()
    private let badgeView = BadgeView()
    private let amountLabelContainer = WSensitiveData(cols: 8, rows: 2, cellSize: 6, cornerRadius: 3, theme: .adaptive, alignment: .trailing)
    private let amountLabel = UILabel()
    private let secondaryAmountLabelContainer = WSensitiveData(cols: 8, rows: 2, cellSize: 6, cornerRadius: 3, theme: .adaptive, alignment: .trailing)
    private let secondaryAmountLabel = UILabel()
    private lazy var marketRowHeight = contentView.heightAnchor.constraint(equalToConstant: 60)
    
    private func setupViews() {
        isUserInteractionEnabled = true
        backgroundColor = .clear
        contentView.backgroundColor = .clear

        stackView.translatesAutoresizingMaskIntoConstraints = false
        stackView.axis = .horizontal
        stackView.alignment = .center
        stackView.spacing = Self.tokenImageToTextSpacing
        stackView.isLayoutMarginsRelativeArrangement = true
        stackView.directionalLayoutMargins = .init(top: 10, leading: Self.horizontalInset, bottom: 10, trailing: Self.horizontalInset)
        let stackViewBottom = stackView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor)
        stackViewBottom.priority = .defaultHigh
        contentView.addSubview(stackView)
        NSLayoutConstraint.activate([
            stackView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            stackView.topAnchor.constraint(equalTo: contentView.topAnchor),
            stackView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            stackViewBottom,
        ])

        iconContainer.translatesAutoresizingMaskIntoConstraints = false
        iconContainer.addStretchedToBounds(subview: iconView)
        NSLayoutConstraint.activate([
            iconContainer.widthAnchor.constraint(equalToConstant: 40),
            iconContainer.heightAnchor.constraint(equalToConstant: 40),
        ])
        stackView.addArrangedSubview(iconContainer)

        contentStackView.translatesAutoresizingMaskIntoConstraints = false
        contentStackView.axis = .horizontal
        contentStackView.alignment = .center
        contentStackView.spacing = 12
        stackView.addArrangedSubview(contentStackView)

        leftLabelsStackView.translatesAutoresizingMaskIntoConstraints = false
        leftLabelsStackView.axis = .vertical
        leftLabelsStackView.alignment = .leading
        leftLabelsStackView.spacing = 1
        leftLabelsStackView.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        contentStackView.addArrangedSubview(leftLabelsStackView)

        titleRowStackView.translatesAutoresizingMaskIntoConstraints = false
        titleRowStackView.axis = .horizontal
        titleRowStackView.alignment = .center
        titleRowStackView.spacing = 4
        titleRowStackView.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        leftLabelsStackView.addArrangedSubview(titleRowStackView)

        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.applyTextStyle(.calloutEmphasized)
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        titleLabel.lineBreakMode = .byTruncatingTail
        titleRowStackView.addArrangedSubview(titleLabel)

        badgeView.setContentCompressionResistancePriority(.required, for: .horizontal)
        badgeView.setContentHuggingPriority(.required, for: .horizontal)
        titleRowStackView.addArrangedSubview(badgeView)
        badgeView.configureHidden()

        descriptionLabel.translatesAutoresizingMaskIntoConstraints = false
        descriptionLabel.applyTextStyle(.supporting)
        descriptionLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        leftLabelsStackView.addArrangedSubview(descriptionLabel)

        let spacer = UIView()
        spacer.translatesAutoresizingMaskIntoConstraints = false
        spacer.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        spacer.setContentHuggingPriority(.defaultLow, for: .horizontal)
        contentStackView.addArrangedSubview(spacer)

        let trailingLabelsStackView = UIStackView()
        trailingLabelsStackView.translatesAutoresizingMaskIntoConstraints = false
        trailingLabelsStackView.axis = .vertical
        trailingLabelsStackView.alignment = .trailing
        trailingLabelsStackView.spacing = 1
        trailingLabelsStackView.setContentCompressionResistancePriority(.required, for: .horizontal)
        trailingLabelsStackView.setContentHuggingPriority(.required, for: .horizontal)
        contentStackView.addArrangedSubview(trailingLabelsStackView)

        amountLabel.translatesAutoresizingMaskIntoConstraints = false
        amountLabel.applyTextStyle(.callout, content: .technical)
        amountLabel.textAlignment = .right
        amountLabelContainer.addContent(amountLabel)
        trailingLabelsStackView.addArrangedSubview(amountLabelContainer)

        secondaryAmountLabel.translatesAutoresizingMaskIntoConstraints = false
        secondaryAmountLabel.applyTextStyle(.supporting, content: .technical)
        secondaryAmountLabel.textAlignment = .right
        secondaryAmountLabelContainer.addContent(secondaryAmountLabel)
        trailingLabelsStackView.addArrangedSubview(secondaryAmountLabelContainer)

        amountLabelContainer.isTapToRevealEnabled = false
        secondaryAmountLabelContainer.isTapToRevealEnabled = false

        selectionIndicatorView.translatesAutoresizingMaskIntoConstraints = false
        selectionIndicatorView.tintColor = .tintColor
        selectionIndicatorView.setContentCompressionResistancePriority(.required, for: .horizontal)
        selectionIndicatorView.setContentHuggingPriority(.required, for: .horizontal)
        selectionIndicatorView.isHidden = true
        contentStackView.addArrangedSubview(selectionIndicatorView)

        updateTheme()

        stackView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tokenSelected)))
    }
    
    private func updateTheme() {
        stackView.backgroundColor = .clear
        stackView.highlightBackgroundColor = .air.highlight
        titleLabel.textColor = .label
        descriptionLabel.textColor = .air.secondaryLabel
        amountLabel.textColor = .label
        secondaryAmountLabel.textColor = .air.secondaryLabel
        selectionIndicatorView.tintColor = .tintColor
    }
    
    @objc func tokenSelected() {
        onSelect?()
    }
    
    public func configure(with walletToken: MTokenBalance,
                          isAvailable: Bool,
                          secondaryAmountMode: SecondaryAmountMode = .balanceValue,
                          isCurrentSelection: Bool = false,
                          onSelect: @escaping () -> Void) {
        let token = TokenStore.tokens[walletToken.tokenId]
        configure(
            token: token,
            balance: walletToken.balance,
            isAvailable: isAvailable,
            secondaryAmountMode: secondaryAmountMode,
            isStaking: walletToken.isStaking,
            fallbackName: walletToken.tokenId,
            isCurrentSelection: isCurrentSelection,
            onSelect: onSelect
        )
    }

    public func configure(with token: ApiToken,
                          balance: BigInt,
                          isAvailable: Bool,
                          secondaryAmountMode: SecondaryAmountMode = .balanceValue,
                          isCurrentSelection: Bool = false,
                          onSelect: @escaping () -> Void) {
        configure(
            token: token,
            balance: balance,
            isAvailable: isAvailable,
            secondaryAmountMode: secondaryAmountMode,
            isStaking: false,
            fallbackName: token.displayName(strippingLabelWhenShown: false),
            isCurrentSelection: isCurrentSelection,
            onSelect: onSelect
        )
    }
    
    private func configure(token: ApiToken?,
                           balance: BigInt,
                           isAvailable: Bool,
                           secondaryAmountMode: SecondaryAmountMode,
                           isStaking: Bool,
                           fallbackName: String,
                           isCurrentSelection: Bool,
                           onSelect: @escaping () -> Void) {
        self.onSelect = onSelect
        marketRowHeight.isActive = secondaryAmountMode == .balanceValueOrPrice
        accessibilityIdentifier = "token_selector_row"
        amountLabelContainer.isDisabled = false
        secondaryAmountLabelContainer.isDisabled = secondaryAmountMode == .balanceValueOrPrice && balance <= 0
        fiatIconView?.removeFromSuperview()
        fiatIconView = nil
        iconView.isHidden = false
        descriptionLabel.isHidden = false
        secondaryAmountLabelContainer.isHidden = false
        secondaryAmountLabel.textColor = .air.secondaryLabel
        iconView.config(with: token, isStaking: isStaking, isWalletView: false, shouldShowChain: AccountStore.account?.isMultichain == true || token?.chain != .ton)
        let badgeText = token?.badgeLabel
        titleLabel.text = if let token {
            MTokenBalance.displayName(
                apiToken: token,
                isStaking: isStaking,
                strippingLabelWhenShown: badgeText != nil
            )
        } else {
            fallbackName
        }
        if let badgeText {
            badgeView.configureTokenLabel(
                text: badgeText,
                style: token?.isRwaStock == true ? .stock : .regular
            )
        } else {
            badgeView.configureHidden()
        }
        descriptionLabel.text = isAvailable ? token?.chain.title : lang("Unavailable")
        amountLabel.text = formatAmount(balance: balance, token: token)
        secondaryAmountLabel.text = formatSecondaryAmount(balance: balance, token: token, mode: secondaryAmountMode)
        if secondaryAmountMode == .balanceValueOrPrice || token?.isVenueToken == true {
            descriptionLabel.isHidden = isAvailable
        }
        stackView.alpha = isAvailable ? 1 : 0.5
        selectionIndicatorView.isHidden = !isCurrentSelection
    }
    
    public func configure(currency: MBaseCurrency, onSelect: @escaping () -> Void) {
        self.onSelect = onSelect
        marketRowHeight.isActive = true
        fiatIconView?.removeFromSuperview()
        let icon = UIHostingConfiguration { FiatCurrencyIcon(currency: currency, size: 40) }
            .margins(.all, 0).makeContentView()
        iconContainer.addStretchedToBounds(subview: icon)
        fiatIconView = icon
        iconView.isHidden = true
        amountLabelContainer.isDisabled = true
        secondaryAmountLabelContainer.isDisabled = true
        titleLabel.text = currency == .RUB ? lang("Ruble") : currency.name
        descriptionLabel.isHidden = true
        badgeView.configureHidden()
        selectionIndicatorView.isHidden = true
        secondaryAmountLabelContainer.isHidden = true
        let rate = TokenStore.getCurrencyRate(currency)
        amountLabel.text = rate > 0
            ? BaseCurrencyAmount.fromDouble(TokenStore.getCurrencyRate(TokenStore.baseCurrency) / rate,
                                            TokenStore.baseCurrency).formatted(.baseCurrencyEquivalent)
            : nil
        stackView.alpha = 1
        accessibilityIdentifier = "tokenSelection.fiat." + currency.rawValue
    }

    private func formatAmount(balance: BigInt, token: ApiToken?) -> String {
        guard let token else { return "" }
        return TokenAmount(balance, token).formatted(.defaultAdaptive, roundHalfUp: false)
    }
    
    private func formatSecondaryAmount(balance: BigInt, token: ApiToken?, mode: SecondaryAmountMode) -> String {
        let marketPrice = mode == .balanceValueOrPrice ? token.flatMap { TokenStore.tokens[$0.tokenId]?.price } : nil
        guard let price = marketPrice ?? token?.price, price != 0 else {
            return lang("No Price")
        }
        if mode == .tokenPrice || (mode == .balanceValueOrPrice && balance <= 0) {
            let tokenPrice = BaseCurrencyAmount.fromDouble(price, TokenStore.baseCurrency)
            let formattedPrice = tokenPrice.formatted(.baseCurrencyEquivalent, roundHalfUp: true)
            return mode == .balanceValueOrPrice ? L10n.tokenPriceValue(value: formattedPrice) : formattedPrice
        }
        let amount = balance.doubleAbsRepresentation(decimals: token?.decimals ?? 0)
        let baseCurrencyAmount = BaseCurrencyAmount.fromDouble(amount * price, TokenStore.baseCurrency)
        return baseCurrencyAmount.formatted(.baseCurrencyEquivalent, roundHalfUp: true)
    }
}
