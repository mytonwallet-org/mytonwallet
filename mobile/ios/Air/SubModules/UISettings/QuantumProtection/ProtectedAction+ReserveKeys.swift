import ProtectedAction
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

let RESERVE_KEY_SELF_TRANSFER_AMOUNT = BigInt(1_000_000)

extension MFee {
    /// The screen and the passcode sheet show the fee through this one text, so the two never differ
    var reserveKeyFeeText: String { toString(token: .TONCOIN, nativeToken: .TONCOIN) }
}

enum ReserveKeyPublishStage: Sendable {
    case preparing
    case prepared(ApiPreparedReserveKeyRegistration)
    case submitting
    /// The SDK has let the transfer go, sent or not
    case released
    case mfaRequested
}

/// The chain could not be asked whether the record is there already. `underlying` is for the log, never for the screen.
struct ReserveKeyLookupError: LocalizedError {
    let underlying: any Error

    // The confirmation sheet alerts a thrown error by its description, so it says what the screen says
    var errorDescription: String? { reserveKeyFailure(self).reason }
}

/// The account id came to name another wallet than the confirmed one, after a removal and an import
struct ReserveKeyWalletChangedError: LocalizedError {
    var errorDescription: String? { reserveKeyFailure(self).reason }
}

struct ReserveKeyFailure {
    let reason: String
    let canRetry: Bool

    init(_ reason: String, canRetry: Bool = true) {
        self.reason = reason
        self.canRetry = canRetry
    }
}

private func reserveKeyLookupFailure(_ error: any Error) -> ReserveKeyFailure? {
    switch (error as? SdkError)?.backendMessage {
    case "ReserveKeyUnsupportedVersion": return ReserveKeyFailure(lang("$qp_unsupported_version"), canRetry: false)
    case "ReserveKeyMismatch": return ReserveKeyFailure(lang("$qp_mismatch"))
    case "ReserveKeyLookupFailed": return ReserveKeyFailure(lang("Please make sure your internet connection is working and try again."))
    default: return nil
    }
}

/// What a failed attempt says. Only the app's own texts pass: an SDK or transport message never reaches the screen.
func reserveKeyFailure(_ error: any Error) -> ReserveKeyFailure {
    let cause = (error as? ReserveKeyLookupError)?.underlying ?? error
    if let reason = reserveKeyLookupFailure(cause) { return reason }
    if error is ReserveKeyLookupError {
        return ReserveKeyFailure(lang("Please make sure your internet connection is working and try again."))
    }
    if let error = error as? DisplayError {
        return ReserveKeyFailure(error.text)
    }
    let displayError: ApiAnyDisplayError?
    var rawValue: String?
    switch error as? SdkError {
    case .message(let message)?:
        displayError = message
    case .apiReturnedError(let error, let known, _)?:
        displayError = known
        rawValue = error
    case .javaScriptException(let exception)?:
        displayError = exception.knownDisplayError
        rawValue = exception.message
    default:
        displayError = error as? ApiAnyDisplayError
    }
    if case .unknown(let unknownValue)? = displayError {
        rawValue = unknownValue
    } else if let displayError {
        return ReserveKeyFailure(displayError.toLocalized)
    }
    return ReserveKeyFailure(rawValue.flatMap(ApiAnyDisplayError.localizedFallback(forRawValue:)) ?? lang("Something went wrong"))
}

/// Either the record this wallet has on chain already, or the transfer that publishes it
struct ReserveKeyPublishResult: MfaProtectedActionResult {
    let bodyHash: String
    let found: ApiReserveKeyPublication?
    let submission: ApiSubmitTransferResult?

    var mfaRequestHash: String? { submission?.mfaRequestHash }
    var protectedActionError: String? { submission?.protectedActionError }
    var protectedActionActivityIds: [String] { submission?.protectedActionActivityIds ?? [] }

    func handleMfaConfirmation(accountId: String, request: ApiMfaRequest) async throws {
        try await submission?.handleMfaConfirmation(accountId: accountId, request: request)
    }
}

extension ProtectedAction where HeaderView == ReserveKeysAuthHeader, Result == ReserveKeyPublishResult {
    /// One authorization derives the record, looks it up on chain and publishes it when it is not there
    static func publishReserveKeys(
        account: MAccount,
        fee: ExplainedTransferFee,
        prepare: @escaping @MainActor (String, EnclaveToken) async throws -> ApiPreparedReserveKeyRegistration =
            Api.prepareReserveKeyRegistration,
        onAuthorized: @escaping @MainActor () -> Void,
        onStage: @escaping @MainActor (ReserveKeyPublishStage) async -> Void
    ) -> Self {
        let confirmedAddress = account.byChain[ApiChain.ton.rawValue]?.address
        return Self(
            account: account,
            software: .single { enclaveToken in
                await onStage(.preparing)
                // Nothing is signed before the transfer, so a failure here leaves the chain untouched
                let (prepared, found) = try await withNotSubmitted {
                    let prepared: ApiPreparedReserveKeyRegistration
                    do {
                        prepared = try await prepare(account.id, enclaveToken)
                    } catch where reserveKeyLookupFailure(error) != nil {
                        throw ReserveKeyLookupError(underlying: error)
                    }
                    guard prepared.address == confirmedAddress else { throw ReserveKeyWalletChangedError() }
                    await onStage(.prepared(prepared))
                    do {
                        let found = try await Api.findReserveKeyPublication(
                            accountId: account.id,
                            bodyHash: prepared.bodyHash,
                            isAwaitedByUser: true
                        )
                        return (prepared, found)
                    } catch {
                        throw ReserveKeyLookupError(underlying: error)
                    }
                }
                if let found {
                    return ReserveKeyPublishResult(bodyHash: prepared.bodyHash, found: found, submission: nil)
                }
                await onStage(.submitting)
                let submission: ApiSubmitTransferResult
                do {
                    submission = try await trackReserveKeyTransfer(bodyHash: prepared.bodyHash) {
                        try await Api.submitTransfer(chain: .ton, options: ApiSubmitTransferOptions(
                            accountId: account.id,
                            toAddress: prepared.address,
                            amount: RESERVE_KEY_SELF_TRANSFER_AMOUNT,
                            payload: .base64(data: prepared.boc),
                            stateInit: nil,
                            tokenAddress: nil,
                            realFee: fee.realFee?.nativeSum,
                            isGasless: nil,
                            dieselAmount: nil,
                            isGaslessWithStars: nil,
                            gaslessTransaction: nil,
                            enclaveToken: enclaveToken,
                            fee: fee.fullFee?.nativeSum,
                            noFeeCheck: false
                        ))
                    }
                } catch {
                    await onStage(.released)
                    throw error
                }
                await onStage(.released)
                // Thrown so the outcome classifier sees it: the SDK also returns an error when the transfer left
                if let error = submission.error {
                    throw SdkError.apiReturnedError(error: error, context: submission)
                }
                if submission.mfaRequestHash != nil {
                    await onStage(.mfaRequested)
                }
                return ReserveKeyPublishResult(bodyHash: prepared.bodyHash, found: nil, submission: submission)
            },
            hardware: nil,
            confirmation: .init(
                title: lang("Quantum Readiness"),
                header: ReserveKeysAuthHeader(feeText: fee.realFee?.reserveKeyFeeText),
                presentationStyle: .sheet,
                requiresFreshAuthentication: true,
                submissionPresentation: .originatingScreen(onAuthorized: onAuthorized)
            )
        )
    }
}

struct ReserveKeysAuthHeader: ConfirmationContent {
    let feeText: String?

    var body: some View {
        ConfirmationHero {
            Image.airBundle("QuantumProtectionIcon")
                .resizable()
                .frame(width: 80, height: 80)
        } title: {
            ConfirmationTitle(lang("Prepare Wallet"))
        } caption: {
            if let feeText {
                (Text("\(lang("Fee")): ").foregroundColor(Color.air.secondaryLabel) + Text(feeText))
                    .textStyle(.body)
            }
        }
    }

    var compactRepresentation: some View {
        CompactActionSummary {
            Image.airBundle("QuantumProtectionIcon").resizable()
        } label: {
            Text([lang("Prepare Wallet"), feeText].compactMap { $0 }.joined(separator: " · "))
                .textStyle(.bodyEmphasized)
        }
    }
}
