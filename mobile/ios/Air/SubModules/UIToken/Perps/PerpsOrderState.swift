import Foundation
import Perception
import UIComponents
import WalletCore
import WalletContext

/// Owns local editing and response ordering. The caller owns order and quote semantics.
@Perceptible @MainActor
final class PerpsOrderState {
    private(set) var data: PerpsOrderDisplayData
    private(set) var latestRequestID: UUID?
    private var latestRequestAction: PerpsOrderRequest.Action?
    private var swapAssets = TokenStore.swapAssets
    private var estimateRefreshActive = false
    private var estimateRefreshGeneration = UUID()
    @PerceptionIgnored private let onRequest: (PerpsOrderRequest) -> Void

    init(data: PerpsOrderDisplayData, onRequest: @escaping (PerpsOrderRequest) -> Void) {
        self.data = data
        self.onRequest = onRequest
    }

    var canReview: Bool {
        guard data.status == .ready, data.input.hasAmount, data.fundingRequirement == nil else { return false }
        return data.editingPosition.map { $0.change != nil } ?? true
    }

    var hasPositionChanges: Bool {
        guard let position = data.editingPosition else { return false }
        return data.input.amount != position.currentInput
    }

    var canSelectLeverage: Bool {
        data.editingPosition == nil && data.fundingRequirement == nil
    }

    var canRetryFunding: Bool {
        guard case .unavailable = data.status else { return false }
        return latestRequestAction == .refreshFunding
    }

    var depositBuyToken: ApiToken? {
        guard case .unavailable(_, true) = data.status, data.account?.supportsSwap == true else { return nil }
        return swapAssets?.first { $0.tokenId == data.paymentToken.tokenId }
    }

    func updateSwapAssets() {
        swapAssets = TokenStore.swapAssets
    }

    var fractionPresets: [Int] {
        data.editingPosition == nil ? [25, 50, 100] : [-25, -5, 5, 25]
    }

    struct EstimateRefreshRequest: Equatable, Sendable {
        var generation: UUID
        var requestID: UUID?
        var amount: String
        var leverage: Int
        var intent: PerpsOrderInput.Intent
        var funding: ApiPerpsFundingSource
        var deposit: ApiPerpsDepositAsset?
        var positionID: String?

        var input: PerpsOrderInput {
            .init(amount: amount, leverage: leverage, intent: intent, funding: funding, deposit: deposit)
        }
    }

    var estimateRefreshRequest: EstimateRefreshRequest? {
        guard estimateRefreshActive, data.input.hasAmount, data.fundingRequirement == nil,
              data.status == .ready || data.status == .idle else { return nil }
        return .init(generation: estimateRefreshGeneration, requestID: latestRequestID, amount: data.input.amount.text,
                     leverage: data.input.leverage, intent: data.input.intent, funding: data.input.funding,
                     deposit: data.input.deposit, positionID: data.editingPosition?.id)
    }

    func setEstimateRefreshActive(_ active: Bool) {
        guard estimateRefreshActive != active else { return }
        estimateRefreshActive = active
        estimateRefreshGeneration = UUID()
    }

    @discardableResult
    func applyEstimateRefresh(_ data: PerpsOrderDisplayData, for request: EstimateRefreshRequest) -> Bool {
        guard estimateRefreshRequest == request, data.editingPosition?.id == request.positionID else { return false }
        replace(with: data, keepingInput: true)
        return true
    }

    @discardableResult
    func update(data: PerpsOrderDisplayData, for request: PerpsOrderRequest? = nil) -> Bool {
        guard latestRequestID == request?.id,
              data.editingPosition?.id == self.data.editingPosition?.id else { return false }
        replace(with: data, keepingInput: false)
        return true
    }

    /// The streamed mark price of the title, until the next estimate brings its own
    func showPrice(_ price: String) {
        if data.price != price { data.price = price }
    }

    /// The opening maximum stays known between quotes that do not report it.
    private func replace(with data: PerpsOrderDisplayData, keepingInput: Bool) {
        var updated = data
        if keepingInput { updated.input = self.data.input }
        updated.availableCollateral = data.availableCollateral ?? self.data.availableCollateral
        // A Near Intents open pays an origin token, so the USDC opening maximum does not apply.
        if updated.input.deposit != nil, updated.editingPosition == nil { updated.availableCollateral = nil }
        if updated.depositAssets.isEmpty { updated.depositAssets = self.data.depositAssets }
        self.data = updated
    }

    /// The catalogue arrives after the screen opens. It does not invalidate the quote in progress.
    func setDepositCatalogue(_ assets: [ApiPerpsDepositAsset]) {
        guard data.depositAssets != assets else { return }
        data.depositAssets = assets
    }

    func editAmount(_ input: TradeAmountInput) {
        guard data.input.amount != input else { return }
        resetLeverageToCurrent()
        data.input.amount = input
        data.input.intent = input == data.editingPosition?.currentInput ? .current : .amount
        request(.amountChanged)
    }

    func selectLeverage(_ value: Int) {
        guard canSelectLeverage, data.leverageRange.contains(value), value != data.input.leverage else { return }
        data.input.leverage = value
        request(.leverageChanged)
    }

    var canSelectFunding: Bool {
        let hasChoice = data.hyperliquidBalance != nil || data.input.funding == .balance
            || !data.depositAssets.isEmpty || data.input.deposit != nil
        return hasChoice && data.editingPosition?.change != .reduce
    }

    /// The opening maximum depends on the source, so percentages wait for its quote; a filled share stays as typed text.
    func selectFunding(_ funding: ApiPerpsFundingSource) {
        guard data.input.deposit != nil || funding != data.input.funding else { return }
        guard funding == .bridge || canSelectFunding else { return }
        data.input.funding = funding
        data.input.deposit = nil
        if data.input.fraction != nil { data.input.intent = .amount }
        data.availableCollateral = nil
        request(.fundingChanged)
    }

    /// Wallet tokens the order can pay with: Arbitrum USDC over the bridge, and the tokens a Near Intents swap deposits
    var fundingTokenIds: Set<String> {
        Set([PerpsSDKAdapter.usdc.tokenId] + data.depositAssets.compactMap { PerpsSDKAdapter.walletToken($0)?.tokenId })
    }

    /// A wallet token the picker chose: Arbitrum USDC goes over the bridge, any other through its Near Intents deposit
    func selectFunding(tokenId: String) {
        if tokenId == PerpsSDKAdapter.usdc.tokenId {
            selectFunding(.bridge)
        } else if let asset = data.depositAssets.first(where: { PerpsSDKAdapter.walletToken($0)?.tokenId == tokenId }) {
            selectDeposit(asset)
        }
    }

    func selectDeposit(_ asset: ApiPerpsDepositAsset) {
        guard canSelectFunding, data.input.deposit?.tokenId != asset.tokenId else { return }
        data.input.deposit = asset
        data.input.funding = .bridge
        if data.input.fraction != nil { data.input.intent = .amount }
        data.availableCollateral = nil
        request(.fundingChanged)
    }

    private func resetLeverageToCurrent() {
        if let leverage = data.editingPosition?.currentLeverage { data.input.leverage = leverage }
    }

    func request(_ action: PerpsOrderRequest.Action) {
        switch action {
        case .review: guard canReview else { return }
        case .fraction(let percentage):
            guard data.canUseFractions, fractionPresets.contains(percentage),
                  data.fundingRequirement == nil || data.editingPosition != nil else { return }
            resetLeverageToCurrent()
            guard let amount = data.amount(forFraction: percentage) else { return }
            data.input.amount = amount
            if let position = data.editingPosition {
                data.input.intent = amount == position.currentInput ? .current : .amount
            } else {
                data.input.intent = .fraction(percentage)
            }
        case .resetAmount:
            guard hasPositionChanges else { return }
            resetLeverageToCurrent()
            if let position = data.editingPosition { data.input.amount = position.currentInput }
            data.input.intent = .current
        case .leverageChanged: guard canSelectLeverage else { return }
        case .buyUsdc, .buyEth, .buyDepositToken:
            if case .buyDepositToken(let token) = action {
                guard depositBuyToken == token else { return }
            } else {
                let expectedAction: PerpsOrderDisplayData.FundingAction = action == .buyUsdc ? .buyUsdc : .buyEth
                guard data.fundingRequirement?.action == expectedAction else { return }
            }
            onRequest(PerpsOrderRequest(id: UUID(), action: action, input: data.input, positionID: data.editingPosition?.id))
            return
        default: break
        }
        let request = PerpsOrderRequest(id: UUID(), action: action, input: data.input, positionID: data.editingPosition?.id)
        latestRequestID = request.id
        latestRequestAction = action
        data.status = data.editingPosition == nil && !data.input.hasAmount
            && (action == .amountChanged || action == .leverageChanged) ? .idle : .loading
        if action != .review && action != .refreshFunding {
            if action == .leverageChanged {
                data.paymentAmount = nil
            }
            if !data.input.hasAmount {
                data.conversion = nil
                data.paymentAmount = nil
            }
            data.positionSize = nil
            data.fee = nil
            data.networkFee = nil
            data.leverageEstimate = nil
            data.editingPosition?.change = nil
            data.editingPosition?.liquidationPrice = nil
        }
        onRequest(request)
    }
}
