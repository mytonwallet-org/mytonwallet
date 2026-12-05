import WalletCore
import WalletContext
import Perception

enum SwapSide: Equatable, Sendable {
    case selling
    case buying

    var swapMode: ApiSwapMode {
        switch self {
        case .selling:
            .exactIn
        case .buying:
            .exactOut
        }
    }
}

enum SwapInputChangeSource: Sendable {
    case user
    case maxAmountRecalculation
}

enum SwapCommand {
    case dismissKeyboard
    case showTokenSelector(SwapSide)
    case showBuyingAmountDisabledToast
}

@MainActor protocol SwapInputModelDelegate: AnyObject {
    func swapDataChanged(
        swapSide: SwapSide,
        source: SwapInputChangeSource
    )
    func swapCommandRequested(_ command: SwapCommand)
}

@Perceptible
@MainActor final class SwapInputModel {
    
    var sellingAmount: BigInt?
    private var sellingTokenProvider: TokenProvider?
    var sellingToken: ApiToken? {
        get { sellingTokenProvider?.token }
        set {
            if let newValue {
                if sellingTokenProvider == nil {
                    sellingTokenProvider = TokenProvider(tokenId: newValue.tokenId)
                }
                sellingTokenProvider?.token = newValue
            } else {
                sellingTokenProvider = nil
            }
        }
    }
    
    var isUsingMax: Bool = false
    
    var buyingAmount: BigInt?
    private var buyingTokenProvider: TokenProvider?
    var buyingToken: ApiToken? {
        get { buyingTokenProvider?.token }
        set {
            if let newValue {
                if buyingTokenProvider == nil {
                    buyingTokenProvider = TokenProvider(tokenId: newValue.tokenId)
                }
                buyingTokenProvider?.token = newValue
            } else {
                buyingTokenProvider = nil
            }
        }
    }
    
    var sellingTokenAmount: TokenAmount? {
        sellingToken.map { TokenAmount(sellingAmount ?? 0, $0) }
    }
    var buyingTokenAmount: TokenAmount? {
        buyingToken.map { TokenAmount(buyingAmount ?? 0, $0) }
    }

    var tokenBalance: BigInt?
    var maxAmount: BigInt?
    /// Provided by the owner; reads through to the estimate engine so the
    /// views' observation follows the live loading state.
    @PerceptionIgnored
    var isEstimatingProvider: (@MainActor () -> Bool)?
    var isEstimating: Bool {
        isEstimatingProvider?() ?? false
    }
    var inputSource: SwapSide = .selling
    var staleAmountSide: SwapSide? {
        guard isEstimating else { return nil }
        return inputSource == .selling ? .buying : .selling
    }
    
    var sellingFocused: Bool = false
    var buyingFocused: Bool = false
    var buyingAmountInputDisabled: Bool = false
    
    @PerceptionIgnored
    weak var delegate: SwapInputModelDelegate? = nil

    @PerceptionIgnored
    private var swapType: SwapType = .onChain
    @PerceptionIgnored
    private var fullNetworkFee: MFee.FeeTerms?
    @PerceptionIgnored
    private var backendMaxAmount: BigInt?
    @PerceptionIgnored
    @AccountContext var account: MAccount

    /// Takes the tokens whole: a swap asset the wallet has never held is not in the token store, and a provider made
    /// from its id alone would fall back to the chain's native token
    init(sellingToken: ApiToken?, buyingToken: ApiToken?, tokenBalance: BigInt?, accountContext: AccountContext) {
        self.tokenBalance = tokenBalance
        self._account = accountContext
        self.sellingToken = sellingToken
        self.buyingToken = buyingToken
    }

    func userTappedUseAll() {
        isUsingMax = true
        let amount = maxAmount ?? tokenBalance
        sellingFocused = false
        buyingFocused = false
        sellingAmount = amount
        updateLocal(amount: amount, side: .selling)
        delegate?.swapCommandRequested(.dismissKeyboard)
    }

    func focusInitialInput() {
        sellingFocused = inputSource == .selling && sellingToken != nil
        buyingFocused = false
    }

    func userTappedReverse() {
        isUsingMax = false
        let tmp = (sellingAmount ?? 0, buyingAmount ?? 0, sellingToken, buyingToken)
        (buyingAmount, sellingAmount, buyingToken, sellingToken) = tmp
        clearBackendMaxAmount()
        refreshTokenBalanceFromAccount()
        let side: SwapSide = sellingToken == nil && buyingToken != nil ? .buying : .selling
        updateLocal(amount: side == .selling ? sellingAmount : buyingAmount, side: side)
    }

    func userTappedTokenPicker(side: SwapSide) {
        delegate?.swapCommandRequested(.showTokenSelector(side))
    }

    func userTappedBuyingAmountDisabled() {
        buyingFocused = false
        delegate?.swapCommandRequested(.showBuyingAmountDisabledToast)
    }

    func userEditedAmount(_ amount: BigInt?, side: SwapSide) {
        switch side {
        case .selling:
            sellingAmount = amount
            updateLocal(amount: amount, side: .selling)
        case .buying:
            buyingAmount = amount
            updateLocal(amount: amount, side: .buying)
        }
    }
    
    private func updateLocal(amount: BigInt?, side: SwapSide) {
        inputSource = side
        switch side {
        case .selling:
            if amount != maxAmount {
                self.isUsingMax = false
            }
            updateRemote(side: .selling)
        case .buying:
            self.isUsingMax = false
            updateRemote(side: .buying)
        }
    }
    
    private func updateRemote(side: SwapSide, source: SwapInputChangeSource = .user) {
        delegate?.swapDataChanged(swapSide: side, source: source)
    }

    func refreshTokenBalanceFromAccount() {
        if let sellingToken, account.supports(chain: sellingToken.chain) {
            updateTokenBalance($account.balances[sellingToken.tokenId] ?? 0)
        } else {
            updateTokenBalance(nil)
        }
    }

    func updateTokenBalance(_ balance: BigInt?) {
        tokenBalance = balance.flatMap { max(0, $0) }
        recalculateMaxAmount()
    }

    func updateMaxAmountContext(swapType: SwapType, fullNetworkFee: MFee.FeeTerms?, notifyAmountChange: Bool = true) {
        self.swapType = swapType
        self.fullNetworkFee = fullNetworkFee
        recalculateMaxAmount(notifyAmountChange: notifyAmountChange)
    }

    func setBackendMaxAmount(_ amount: BigInt?) {
        backendMaxAmount = amount
        recalculateMaxAmount(notifyAmountChange: false)
    }

    func clearBackendMaxAmount() {
        backendMaxAmount = nil
        recalculateMaxAmount(notifyAmountChange: false)
    }

    private func recalculateMaxAmount(notifyAmountChange: Bool = true) {
        guard let sellingToken else {
            maxAmount = nil
            return
        }
        maxAmount = getMaxSwapAmount(.init(
            swapType: swapType,
            tokenBalance: tokenBalance,
            tokenIn: sellingToken,
            fullNetworkFee: fullNetworkFee,
            maxAmountFromBackend: backendMaxAmount
        ))
        if isUsingMax, let targetAmount = maxAmount ?? tokenBalance, sellingAmount != targetAmount {
            sellingAmount = targetAmount
            if notifyAmountChange {
                updateRemote(
                    side: .selling,
                    source: .maxAmountRecalculation
                )
            }
        }
    }

    func updateBuyingAmountInputDisabled(_ isDisabled: Bool) {
        buyingAmountInputDisabled = isDisabled
        if isDisabled {
            buyingFocused = false
        }
    }
    
    struct Estimate: Equatable, Sendable {
        var changedFrom: SwapSide
        var fromAmount: MDouble
        var toAmount: MDouble
    }

    func updateWithEstimate(_ swapEstimate: Estimate) {
        guard let sellingToken, let buyingToken else { return }
        switch swapEstimate.changedFrom {
        case .selling:
            if !buyingFocused {
                buyingAmount = TokenAmount(swapEstimate.toAmount.bigintAmount(decimals: buyingToken.decimals), buyingToken).roundedForSwap.amount
            }
            if isUsingMax {
                sellingAmount = TokenAmount(swapEstimate.fromAmount.bigintAmount(decimals: sellingToken.decimals), sellingToken).roundedForSwap.amount
            }
        case .buying:
            if !sellingFocused {
                sellingAmount = TokenAmount(swapEstimate.fromAmount.bigintAmount(decimals: sellingToken.decimals), sellingToken).roundedForSwap.amount
            }
        }
    }

    func clearEstimatedAmount(changedFrom: SwapSide) {
        switch changedFrom {
        case .selling:
            if !buyingFocused {
                buyingAmount = nil
            }
        case .buying:
            if !sellingFocused {
                sellingAmount = nil
            }
        }
    }

    func userSelectedToken(_ newToken: ApiToken, side: SwapSide) {
        switch side {
        case .selling:
            let wasEmpty = sellingToken == nil
            if newToken == buyingToken {
                userTappedReverse()
                return
            }
            isUsingMax = false
            let newAmount: BigInt? = if let sellingTokenAmount, sellingTokenAmount.amount > 0 {
                sellingTokenAmount.switchKeepingDecimalValue(newType: newToken).amount
            } else {
                nil
            }
            sellingAmount = newAmount
            sellingToken = newToken
            clearBackendMaxAmount()
            updateTokenBalance($account.balances[newToken.tokenId])
            if wasEmpty, inputSource == .buying {
                updateLocal(amount: buyingAmount, side: .buying)
            } else {
                updateLocal(amount: newAmount, side: .selling)
            }
        case .buying:
            if newToken.tokenId == sellingToken?.tokenId {
                userTappedReverse()
                return
            }
            let newAmount: BigInt? = if let buyingTokenAmount, buyingTokenAmount.amount > 0 {
                buyingTokenAmount.switchKeepingDecimalValue(newType: newToken).amount
            } else {
                nil
            }
            buyingToken = newToken
            buyingAmount = newAmount
            if buyingFocused { buyingFocused = false }
            clearBackendMaxAmount()
            if sellingToken == nil {
                updateLocal(amount: newAmount, side: .buying)
            } else {
                updateLocal(amount: sellingAmount, side: .selling)
            }
        }
    }
}
