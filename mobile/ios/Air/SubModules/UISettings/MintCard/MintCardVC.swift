import UIKitNavigation
import UIComponents
import UIKit
import WalletContext
import WalletCore

private let log = Log("MintCardVC")

public final class MintCardVC: WViewController {
    private static var initialPreload: Task<Void, Never>?

    public static func preloadMedia() {
        guard initialPreload == nil, AppStorageHelper.animations, !UIAccessibility.isReduceMotionEnabled else { return }
        initialPreload = Task(priority: .utility) {
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled, UIApplication.shared.applicationState == .active else {
                initialPreload = nil
                return
            }
            _ = await MintCardVideoCache.shared.fileURL(for: .standard, priority: .utility)
        }
    }

    private let accountContext: AccountContext
    private let initialType: ApiMwCardType?
    /// Until when the buttons of the tiers still short of their token wait for the tokens of a top-up swap the mint sent
    private let awaitedSwapUntil: Date?
    private let sheet = MintCardView(frame: .zero)
    private var observation: ObserveToken?
    private var swapWaitObservation: ObserveToken?
    private var swapWaitEnd: Task<Void, Never>?
    private var notifications: [NSObjectProtocol] = []
    private var isVisible = false
    private var upgradeTask: Task<Void, Never>?
    /// The bar's style before this screen made it dark, kept while the override lasts
    private var previousNavigationBarStyle: UIUserInterfaceStyle?

    public init(accountContext: AccountContext, initialType: ApiMwCardType? = nil, awaitedSwapUntil: Date? = nil) {
        self.accountContext = accountContext
        self.initialType = initialType
        self.awaitedSwapUntil = awaitedSwapUntil
        super.init(nibName: nil, bundle: nil)
    }

    public required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .air.sheetBackground
        configureNavigationItemWithTransparentBackground()
        addCloseNavigationItemIfNeeded()
        navigationItem.rightBarButtonItem?.tintColor = .white
        sheet.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(sheet)
        NSLayoutConstraint.activate([
            sheet.topAnchor.constraint(equalTo: view.topAnchor),
            sheet.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            sheet.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            sheet.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        if let initialType {
            sheet.showInitially(initialType)
        }
        sheet.onUpgrade = { [weak self] type, payment in
            guard let self, !sheet.isSubmitting else { return }
            sheet.isSubmitting = true
            upgradeTask = Task { @MainActor [weak self] in
                guard let self else { return }
                defer { sheet.isSubmitting = false }
                await upgrade(type: type, payment: payment)
            }
        }
        // The SDK polls the config of the active account only, and this screen may show another one
        sheet.canRequestConfigAtMintStart = { [weak self] in
            guard let self else { return false }
            return accountContext.accountId == AccountStore.accountId
        }
        sheet.onMintStartReached = { _ in
            Task {
                do {
                    try await Api.pollAccountConfigAtMintStart()
                } catch {
                    log.error("pollAccountConfigAtMintStart failed: \(error, .public)")
                }
            }
        }
        observation = observe { [weak self] in
            guard let self else { return }
            let tokens = [
                TON_USDT_TOKEN_ID: TokenStore.getToken(tokenId: TON_USDT_TOKEN_ID),
                TONCOIN_TOKEN_ID: TokenStore.getToken(tokenId: TONCOIN_TOKEN_ID),
            ].compactMapValues { $0 }
            sheet.configure(cardsInfo: accountContext.config.cardsInfo, tokens: tokens)
        }
        observeSwapWait()
        for name in [UIApplication.willResignActiveNotification, UIApplication.didBecomeActiveNotification, UIAccessibility.reduceMotionStatusDidChangeNotification, AppStorageHelper.animationsChangedNotification] {
            notifications.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
                let isResigning = notification.name == UIApplication.willResignActiveNotification
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    sheet.setPlaybackActive(isVisible && !isResigning && UIApplication.shared.applicationState == .active)
                }
            })
        }
    }

    isolated deinit {
        for notification in notifications { NotificationCenter.default.removeObserver(notification) }
        swapWaitEnd?.cancel()
    }

    /// The balances rebind the wait as the swapped tokens arrive, and the deadline ends it if they never do
    private func observeSwapWait() {
        guard let awaitedSwapUntil, awaitedSwapUntil > .now else { return }
        // Every tier still short of its token waits, so another tier cannot open a second swap meanwhile
        swapWaitObservation = observe { [weak self] in
            guard let self else { return }
            let cards = accountContext.config.fundableCardsInfo
            let balances = accountContext.balances
            sheet.awaitingSwapTypes = Set(MintCardTypeInfo.ordered.map(\.type).filter { type in
                MintCardMintRequest(cards: cards, type: type, tokenById: { TokenStore.getToken(tokenId: $0) })?
                    .isAwaitingSwap(balances: balances, until: awaitedSwapUntil) == true
            })
        }
        swapWaitEnd = Task { [weak self] in
            try? await Task.sleep(for: .seconds(awaitedSwapUntil.timeIntervalSinceNow))
            guard !Task.isCancelled, let self else { return }
            swapWaitObservation = nil
            sheet.awaitingSwapTypes = []
        }
    }

    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard let navigationBar = navigationController?.navigationBar else { return }
        if previousNavigationBarStyle == nil {
            previousNavigationBarStyle = navigationBar.overrideUserInterfaceStyle
        }
        navigationBar.overrideUserInterfaceStyle = .dark
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        isVisible = true
        sheet.setPlaybackActive(UIApplication.shared.applicationState == .active)
    }

    public override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        isVisible = false
        sheet.setPlaybackActive(false)
        // A swipe-down already reports a dismissal as it starts, so the press ends only once the sheet is gone: one the
        // user takes back keeps it going
        if navigationController?.isBeingDismissed == true {
            if let transitionCoordinator {
                transitionCoordinator.animate(alongsideTransition: nil) { [weak self] context in
                    if !context.isCancelled { self?.upgradeTask?.cancel() }
                }
            } else {
                upgradeTask?.cancel()
            }
        }
        // A dismissed sheet takes its bar along, and restoring the style now would redraw the bar's buttons light while the sheet slides away
        guard navigationController?.isBeingDismissed != true, let previousNavigationBarStyle else { return }
        navigationController?.navigationBar.overrideUserInterfaceStyle = previousNavigationBarStyle
        self.previousNavigationBarStyle = nil
    }

    private func upgrade(type: ApiMwCardType, payment: MintCardPayment) async {
        guard isVisible else { return }
        let account = accountContext.account
        guard account.supportsSend else {
            AppActions.showError(error: DisplayError(text: lang("Read-only account")))
            return
        }
        guard let request = MintCardMintRequest(
            cards: accountContext.config.fundableCardsInfo,
            type: type,
            tokenById: { TokenStore.getToken(tokenId: $0) }
        ), request.matches(payment) else {
            AppActions.showError(error: DisplayError(text: lang("MintCardQuoteExpired")))
            return
        }
        switch request.nextStep(balances: accountContext.balances) {
        case .swap(let buying):
            // Without swaps on this account the mint would close before the swap refuses to open
            guard account.supportsSwap else {
                showAlert(
                    title: lang("Insufficient Balance"),
                    text: L10n.pleaseTopUpYourTokenBalance(token: request.token.symbol),
                    button: lang("OK")
                )
                return
            }
            let notice = L10n.mintCardTopUpToken(token: request.token.symbol)
            dismiss(animated: true) { [accountContext] in
                Task {
                    await AppActions.showSwap(
                        accountContext: accountContext,
                        defaultSellingToken: TONCOIN_TOKEN_ID,
                        defaultBuyingToken: buying.type.tokenId,
                        defaultSellingAmount: nil,
                        defaultBuyingAmount: buying.doubleValue,
                        push: nil,
                        isAccountSwitchingAllowed: false,
                        notice: notice,
                        // Leaving the swap returns to the tier, which waits for the tokens of a sent swap
                        onDismiss: { isSent in
                            AppActions.showMintCard(
                                accountContext: accountContext,
                                initialType: type,
                                awaitedSwapUntil: isSent ? Date.now.addingTimeInterval(MINT_CARD_SWAP_WAIT) : nil
                            )
                        }
                    )
                }
            }
        case .insufficientBalance:
            showAlert(
                title: lang("Insufficient Balance"),
                text: L10n.pleaseTopUpYourTokenBalance(token: ApiToken.TONCOIN.symbol),
                button: lang("OK")
            )
        case .insufficientFee:
            // A hardware wallet cannot sign a W5 gasless transfer, so it never goes this way
            if request.tokenAddress != nil && accountContext.config.isMintGaslessEnabled && !account.isHardware {
                await upgradeGaslessly(request, account: account)
            } else {
                showInsufficientFee()
            }
        case .submit:
            let submission = MintCardSubmission(account: account, request: request)
            Haptics.prepare(.success)
            await executeMintCard(submission, on: self)
        }
    }

    /// The wallet holds the payment but too little TON for the fee: asks the SDK whether the fee can go in the token
    private func upgradeGaslessly(_ request: MintCardMintRequest, account: MAccount) async {
        let draft: ApiCheckTransactionDraftResult
        do {
            draft = try await Api.checkTransactionDraft(chain: .ton, options: ApiCheckTransactionDraftOptions(
                accountId: account.id,
                toAddress: MINT_CARD_ADDRESS,
                amount: request.amount,
                payload: .comment(text: MINT_CARD_COMMENT, shouldEncrypt: false),
                stateInit: nil,
                tokenAddress: request.tokenAddress,
                allowGasless: true
            ))
        } catch {
            // Closing the sheet cancels the check, which is no error to show
            guard isVisible, !(error is CancellationError) else { return }
            AppActions.showError(error: error)
            return
        }
        // The sheet was closed or the account switched while the SDK checked the transfer
        guard isVisible, accountContext.account.id == account.id else { return }
        // The tier may have sold out or been repriced while the SDK checked the transfer
        guard request.isStillOffered(
            by: accountContext.config.fundableCardsInfo,
            tokenById: { TokenStore.getToken(tokenId: $0) }
        ) else { return }

        var submission = MintCardSubmission(account: account, request: request)
        switch MintCardGaslessStep(draft: draft) {
        case .submitGasless(let diesel, let explainedFee):
            submission.diesel = diesel
            submission.explainedFee = explainedFee
            Haptics.prepare(.success)
            await executeMintCard(submission, on: self)
        case .submit:
            Haptics.prepare(.success)
            await executeMintCard(submission, on: self)
        case .authorizeDiesel:
            if let link = account.dieselAuthLink {
                await UIApplication.shared.open(link)
            } else {
                showInsufficientFee()
            }
        case .awaitingPreviousDiesel:
            showAlert(title: lang("Awaiting Previous Fee"), text: lang("$mint_card_awaiting_previous_fee"), button: lang("OK"))
        case .insufficientForGaslessFee(let fee):
            showAlert(
                title: lang("Insufficient Balance"),
                text: fee.map {
                    L10n.mintCardInsufficientForGaslessFee(fee: TokenAmount($0, request.token).formatted(.defaultAdaptive, roundHalfUp: false))
                } ?? L10n.pleaseTopUpYourTokenBalance(token: request.token.symbol),
                button: lang("OK")
            )
        case .insufficientFee:
            showInsufficientFee()
        case .error(let error):
            AppActions.showError(error: error)
        }
    }

    private func showInsufficientFee() {
        showAlert(
            title: lang("Insufficient Fee"),
            text: L10n.pleaseTopUpYourTokenBalance(token: ApiToken.TONCOIN.symbol),
            button: lang("OK")
        )
    }
}
