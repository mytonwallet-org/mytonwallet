import ProtectedAction
import UIKit
import WalletContext
import WalletCore

extension ProtectedAction where HeaderView == DappConfirmationHeaderView, Result == ApiMfaProtectedResult {
    static func signData(
        account: MAccount,
        accountContext: AccountContext,
        update: ApiUpdate.DappSignData,
        onCommitted: @escaping @MainActor () -> Void
    ) -> Self {
        Self(
            account: account,
            software: .single { enclaveToken in
                try await TonConnect.shared.submitSignData(update: update, enclaveToken: enclaveToken)
            },
            hardware: nil,
            confirmation: .init(
                title: lang("Confirm"),
                header: DappConfirmationHeaderView(
                    dapp: update.dapp,
                    action: .signData
                )
            ),
            completion: .handoff { _ in
                onCommitted()
            }
        )
    }
}

extension ProtectedAction where HeaderView == DappConfirmationHeaderView, Result == DappSendSubmitResult {
    static func sendDappTransactions(
        account: MAccount,
        accountContext: AccountContext,
        request: ApiUpdate.DappSendTransactions,
        onCommitted: @escaping @MainActor () -> Void
    ) -> Self {
        // The confirmation opens before the transfer is sent, so the transfer's activity can't be older
        let confirmationTime = Int64(Date().timeIntervalSince1970 * 1000)
        return Self(
            account: account,
            software: .single { enclaveToken in
                try await TonConnect.shared.submitSendTransactions(request: request, enclaveToken: enclaveToken)
            },
            hardware: .custom { _ in
                let signedMessages: [ApiSignedTransfer]
                do {
                    let chain = request.operationChain
                    guard let address = account.getAddress(chain: chain) else {
                        throw DisplayError(text: lang("No matching chains"))
                    }
                    guard request.transactions.allSatisfy({ $0.chain == nil || $0.chain == chain }) else {
                        throw DisplayError(text: lang("Unexpected error"))
                    }
                    let dappChain = ApiDappSessionChain(
                        chain: chain,
                        address: address,
                        network: account.network
                    )
                    signedMessages = try await Api.signDappTransfers(
                        dappChain: dappChain,
                        accountId: request.accountId,
                        messages: request.transactions.map { ApiTransferToSign($0, chain: chain) },
                        options: .init(
                            enclaveToken: nil,
                            vestingAddress: request.vestingAddress,
                            validUntil: request.validUntil,
                            isLegacyOutput: request.isLegacyOutput
                        )
                    )
                } catch {
                    return actionSubmissionFailure(for: error)
                }
                do {
                    try await Api.confirmDappRequestSendTransaction(
                        promiseId: request.promiseId,
                        data: signedMessages
                    )
                    return .committed(ActionSubmissionReceipt())
                } catch {
                    return .indeterminate(error: error, receipt: nil)
                }
            },
            confirmation: .init(
                title: lang("Confirm"),
                header: DappConfirmationHeaderView(
                    dapp: request.dapp,
                    action: .send(request)
                ),
                // The dapp's bridge sends the transfer, so only Activity tells its ID
                successToast: SuccessToast(colors: UIColor.air.blueGradient, title: lang("Sent"), matchesActivity: { activity in
                    request.matchesSentActivity(activity, since: confirmationTime)
                })
            ),
            completion: .handoff { _ in
                onCommitted()
            }
        )
    }
}

extension ProtectedAction where HeaderView == DappConfirmationHeaderView, Result == DappConnectSubmitResult {
    static func connectDapp(
        account: MAccount,
        accountContext: AccountContext,
        update: ApiUpdate.DappConnect,
        resolver: ConnectRequestResolver,
        onCommitted: @escaping @MainActor () -> Void
    ) -> Self {
        Self(
            account: account,
            software: .custom { enclaveToken in
                do {
                    let result = try await TonConnect.shared.prepareConnect(
                        request: update,
                        accountId: account.id,
                        enclaveToken: enclaveToken,
                        resolver: resolver
                    )
                    return .resolved(await result.resolveConfirmation())
                } catch {
                    // Proof signing only prepares Connect. Until the resolver claims
                    // confirmation, retrying the dapp request remains safe.
                    return .resolved(.notCommitted(error))
                }
            },
            hardware: .custom { _ in
                let signatures: [String]?
                let publicKeys: [String]?
                do {
                    if let proof = update.proof {
                        guard let tonAddress = account.getAddress(chain: .ton) else {
                            throw DisplayError(text: lang("No matching chains"))
                        }
                        let dappChains = [
                            ApiDappSessionChain(
                                chain: .ton,
                                address: tonAddress,
                                network: account.network
                            ),
                        ]
                        let result = try await Api.signDappProof(
                            dappChains: dappChains,
                            accountId: account.id,
                            proof: proof,
                            enclaveToken: nil
                        )
                        signatures = result.signatures
                        publicKeys = result.publicKeys
                    } else {
                        signatures = nil
                        publicKeys = nil
                    }
                } catch {
                    return .notCommitted(error)
                }
                let result = DappConnectSubmitResult(
                    accountId: account.id,
                    proofSignatures: signatures,
                    proofPublicKeys: publicKeys,
                    resolver: resolver
                )
                return await result.resolveConfirmation()
            },
            confirmation: .init(
                title: lang("Confirm"),
                header: DappConfirmationHeaderView(
                    dapp: update.dapp,
                    action: .connect
                ),
                presentationStyle: .sheet,
                biometricPolicy: .beforePresentation
            ),
            completion: .finish { _ in
                onCommitted()
            }
        )
    }
}

extension ProtectedAction where HeaderView == WalletConnectPayAuthHeaderView, Result == ApiSignDappTransfersResult {
    static func walletConnectPayTransaction(
        account: MAccount,
        accountContext: AccountContext,
        request: ApiUpdate.WalletConnectPaySignTransaction,
        submit: @escaping (ApiUpdate.WalletConnectPaySignTransaction, EnclaveToken?) async throws -> ApiSignDappTransfersResult,
        onCommitted: @escaping @MainActor () -> Void
    ) -> Self {
        Self(
            account: account,
            software: .single { enclaveToken in
                try await submit(request, enclaveToken)
            },
            hardware: nil,
            confirmation: .init(
                title: lang("Confirm Sending"),
                header: WalletConnectPayAuthHeaderView(
                    merchant: request.merchant,
                    paymentContext: WalletConnectPayPaymentContext(
                        paymentInfo: request.paymentInfo,
                        paymentOption: request.paymentOption
                    ),
                    accountContext: accountContext
                ),
                prefersNavigationTitleWithCustomHeader: true
            ),
            completion: .handoff { _ in
                onCommitted()
            }
        )
    }
}

extension ProtectedAction where HeaderView == WalletConnectPayAuthHeaderView, Result == ApiMfaProtectedResult {
    static func walletConnectPaySignData(
        account: MAccount,
        accountContext: AccountContext,
        update: ApiUpdate.WalletConnectPaySignData,
        submit: @escaping (ApiUpdate.WalletConnectPaySignData, EnclaveToken?) async throws -> ApiMfaProtectedResult,
        onCommitted: @escaping @MainActor () -> Void
    ) -> Self {
        Self(
            account: account,
            software: .single { enclaveToken in
                try await submit(update, enclaveToken)
            },
            hardware: nil,
            confirmation: .init(
                title: lang("Confirm Sending"),
                header: WalletConnectPayAuthHeaderView(
                    merchant: update.merchant,
                    paymentContext: WalletConnectPayPaymentContext(
                        paymentInfo: update.paymentInfo,
                        paymentOption: update.paymentOption
                    ),
                    accountContext: accountContext
                ),
                prefersNavigationTitleWithCustomHeader: true
            ),
            completion: .handoff { _ in
                onCommitted()
            }
        )
    }
}

/// How much earlier than the device's clock a chain may date a transfer the device has just sent
private let SENT_ACTIVITY_CLOCK_TOLERANCE_MS: Int64 = 5_000

extension ApiUpdate.DappSendTransactions {
    /// Whether `activity` can be what this request sent: an outgoing activity on its chain dated from `confirmationTime`
    /// on, so a pending activity the chain lists again is not taken for it. A request of one transfer without a payload or
    /// StateInit also gives the amount; any other request shows in Activity as what its payloads do.
    func matchesSentActivity(_ activity: ApiActivity, since confirmationTime: Int64) -> Bool {
        guard activity.shouldHide != true,
              activity.timestamp >= confirmationTime - SENT_ACTIVITY_CLOCK_TOLERANCE_MS,
              getChainByTokenId(activity.tokenId) == operationChain else { return false }
        guard case .transaction(let transaction) = activity else { return true }
        guard !transaction.isIncoming else { return false }
        guard transactions.count == 1, let transfer = transactions.first,
              transfer.payload == nil, transfer.rawPayload == nil, transfer.stateInit == nil else { return true }
        return transaction.tokenId == operationChain.nativeToken.tokenId && transaction.amount == -transfer.amount
    }
}
