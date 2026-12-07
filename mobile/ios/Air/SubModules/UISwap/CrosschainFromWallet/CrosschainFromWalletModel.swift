import Foundation
import UIKit
import Perception
import SwiftNavigation
import UIComponents
import WalletCore
import WalletContext

private let debounceAddressValidation: Duration = .seconds(0.250)

@Perceptible
@MainActor
final class CrosschainFromWalletModel {
    
    let sellingToken: TokenAmount
    let buyingToken: TokenAmount
    let cexLabel: ApiSwapCexLabel?
    
    var addressInputString: String = ""
    var addressWithTrimming: String {
        get { addressInputString }
        set { addressInputString = newValue.trimmingCharacters(in: .whitespacesAndNewlines) }
    }
    
    var isAddressFocused = false
    var hasAddressError = false
    var canContinue = false
    var isSubmitting = false

    @PerceptionIgnored
    private var validateAddressTask: Task<Void, Never>?
    @PerceptionIgnored
    private var validateObserver: ObserveToken?
    @PerceptionIgnored
    @AccountContext var account: MAccount
    
    init(
        sellingToken: TokenAmount,
        buyingToken: TokenAmount,
        cexLabel: ApiSwapCexLabel?,
        accountContext: AccountContext
    ) {
        self._account = accountContext
        self.sellingToken = sellingToken
        self.buyingToken = buyingToken
        self.cexLabel = cexLabel
        validateObserver = observe { [weak self] in
            guard let self else { return }
            let address = self.toAddress
            self.validateAddress(address)
        }
    }

    deinit {
        validateAddressTask?.cancel()
    }

    var toAddress: String {
        addressInputString.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var infoText: String {
        hasAddressError
            ? lang("Incorrect address.")
            : L10n.pleaseProvideAnAddressOfYourWalletInBlockchainBlockchainToReceiveBoughtTokens(blockchain: getChainName(buyingToken.type.chain))
    }

    var showsSuggestions: Bool {
        buyingToken.type.chain.isSupported
    }

    func applyAddress(_ address: String) {
        addressInputString = address
        isAddressFocused = false
    }

    func clearAddress() {
        addressInputString = ""
        isAddressFocused = false
    }

    func pasteAddress() {
        guard let pastedAddress = UIPasteboard.general.string?.trimmingCharacters(in: .whitespacesAndNewlines), !pastedAddress.isEmpty else { return }
        applyAddress(pastedAddress)
        endEditing()
    }

    func handleScanResult(_ result: ScanResult) {
        switch result {
        case .url:
            return
        case .address(let address, let possibleChains):
            guard possibleChains.isEmpty || possibleChains.contains(buyingToken.type.chain) else { return }
            applyAddress(address)
        }
    }

    private func validateAddress(_ address: String) {
        validateAddressTask?.cancel()

        guard !address.isEmpty else {
            hasAddressError = false
            canContinue = false
            return
        }

        hasAddressError = false
        canContinue = false

        let tokenId = buyingToken.type.tokenId
        let cexLabel = self.cexLabel
        validateAddressTask = Task { [weak self] in
            do {
                try await Task.sleep(for: debounceAddressValidation)
                let result = try await Api.swapCexValidateAddress(
                    params: ApiSwapCexValidateAddressParams(tokenId: tokenId, address: address, cexLabel: cexLabel)
                )
                guard !Task.isCancelled, let self else { return }
                self.hasAddressError = !result.result
                self.canContinue = result.result
            } catch {
                guard !Task.isCancelled, let self else { return }
                self.hasAddressError = false
                self.canContinue = false
            }
        }
    }
}
