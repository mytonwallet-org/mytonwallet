//
//  TokenActionsView.swift
//  MyWalletAir
//
//  Created by Sina on 11/11/24.
//

import UIKit
import UIComponents
import WalletContext
import WalletCore

class TokenActionsView: WTouchPassStackView {
    private static let splitStyleActionCount: CGFloat = 4
    private static let splitStyleSpacing: CGFloat = 16
    private static let splitStyleHorizontalPadding: CGFloat = 16
    private static var splitStyleMinimumWidth: CGFloat {
        splitStyleActionCount * WActionTileButton.sideLength
            + (splitStyleActionCount - 1) * splitStyleSpacing
            + 2 * splitStyleHorizontalPadding
    }

    static func usesSplitHomeActionStyle(horizontalSizeClass: UIUserInterfaceSizeClass, availableWidth: CGFloat) -> Bool {
        horizontalSizeClass == .regular && availableWidth >= splitStyleMinimumWidth
    }

    static func rowHeight(usesSplitHomeActionStyle: Bool) -> CGFloat {
        usesSplitHomeActionStyle ? WActionTileButton.sideLength : WScalableButton.preferredHeight
    }
    
    private let accountContext: AccountContext
    let usesSplitHomeActionStyle: Bool
    var rowHeight: CGFloat { Self.rowHeight(usesSplitHomeActionStyle: usesSplitHomeActionStyle) }
    var glassSpacing: CGFloat { usesSplitHomeActionStyle ? Self.splitStyleSpacing * 0.5 : buttonsToolbar.spacing }
    
    var token: ApiToken?
    
    init(accountContext: AccountContext, token: ApiToken?, usesSplitHomeActionStyle: Bool) {
        self.accountContext = accountContext
        self.token = token
        self.usesSplitHomeActionStyle = usesSplitHomeActionStyle
        super.init(frame: .zero)
        setupViews()
    }
    
    required init(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private var addButton: UIView!
    private var swapButton: UIView!
    private var earnButton: UIView!
    private var sendButton: UIView!
    
    private let buttonsToolbar = ButtonsToolbar()

    private func setupViews() {
        translatesAutoresizingMaskIntoConstraints = false
        spacing = 16
        distribution = .fill
        clipsToBounds = false
        
        var buttons: [UIView] = []
        
        addButton = makeButton(
            title: lang("Fund"),
            image: usesSplitHomeActionStyle ? .airBundle("DepositIconLarge") : WActionButtonIcon.fund,
            onTap: { [weak self] in self?.addPressed() },
        )
        addButton.accessibilityIdentifier = "header_action_fund"
        buttons += addButton
        
        sendButton = makeButton(
            title: lang("Send"),
            image: usesSplitHomeActionStyle ? .airBundle("SendIconLarge") : WActionButtonIcon.send,
            onTap: { [weak self] in self?.sendPressed() },
        )
        sendButton.accessibilityIdentifier = "header_action_send"
        buttons += sendButton

        swapButton = makeButton(
            title: lang("Trade"),
            image: usesSplitHomeActionStyle ? .airBundle("SwapIconLarge") : WActionButtonIcon.trade,
            onTap: { [weak self] in self?.swapPressed() },
        )
        swapButton.accessibilityIdentifier = "header_action_swap"
        buttons += swapButton

        earnButton = makeButton(
            title: lang("Earn"),
            image: usesSplitHomeActionStyle ? .airBundle("EarnIconLarge") : WActionButtonIcon.earn,
            onTap: { [weak self] in self?.earnPressed() },
        )
        earnButton.accessibilityIdentifier = "header_action_earn"
        buttons += earnButton

        if usesSplitHomeActionStyle {
            for button in buttons {
                addArrangedSubview(button)
            }
        } else {
            buttonsToolbar.translatesAutoresizingMaskIntoConstraints = false
            addSubview(buttonsToolbar)
            NSLayoutConstraint.activate([
                buttonsToolbar.leadingAnchor.constraint(equalTo: leadingAnchor),
                buttonsToolbar.trailingAnchor.constraint(equalTo: trailingAnchor),
                buttonsToolbar.topAnchor.constraint(equalTo: topAnchor), // will be broken when pushed against the top
                buttonsToolbar.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
            for button in buttons {
                buttonsToolbar.addArrangedSubview(button)
            }
        }
    }
    
    private func makeButton(title: String, image: UIImage?, onTap: @escaping () -> Void) -> UIView {
        if usesSplitHomeActionStyle {
            let button = WActionTileButton(title: title, image: image, onTap: onTap)
            NSLayoutConstraint.activate([
                button.widthAnchor.constraint(equalToConstant: WActionTileButton.sideLength),
            ])
            return button
        }

        return WScalableButton(title: title, image: image, onTap: onTap)
    }
    
    private func updateSpacing() {
        if usesSplitHomeActionStyle {
            spacing = 16
        } else {
            buttonsToolbar.update()
        }
    }
    
    var fundAvailable: Bool {
        get {
            return !addButton.isHidden
        }
        set {
            guard fundAvailable != newValue else { return }
            addButton.isHidden = !newValue
            updateSpacing()
        }
    }
    var swapAvailable: Bool {
        get {
            return !swapButton.isHidden
        }
        set {
            guard swapAvailable != newValue else { return }
            swapButton.isHidden = !newValue
            updateSpacing()
        }
    }
    var sendAvailable: Bool {
        get {
            return !sendButton.isHidden
        }
        set {
            guard sendAvailable != newValue else { return }
            sendButton.isHidden = !newValue
            updateSpacing()
        }
    }
    var earnAvailable: Bool {
        get {
            return !earnButton.isHidden
        }
        set {
            guard earnAvailable != newValue else { return }
            earnButton.isHidden = !newValue
            updateSpacing()
        }
    }

    var hasVisibleActions: Bool {
        fundAvailable || sendAvailable || swapAvailable || earnAvailable
    }
    
    func addPressed() {
        AppActions.showReceive(
            accountContext: accountContext,
            chain: token?.chain,
            buyingToken: token?.tokenId
        )
    }

    func sendPressed() {
        AppActions.showSend(accountContext: accountContext, prefilledValues: .init(
            token: token?.tokenId
        ))
    }

    func swapPressed() {
        Task {
            await AppActions.showSwap(
                accountContext: accountContext,
                defaultSellingToken: token?.tokenId,
                defaultBuyingToken: nil,
                defaultSellingAmount: nil,
                push: nil
            )
        }
    }

    func earnPressed() {
        AppActions.showEarn(accountContext: accountContext, tokenId: token?.tokenId)
    }
}
