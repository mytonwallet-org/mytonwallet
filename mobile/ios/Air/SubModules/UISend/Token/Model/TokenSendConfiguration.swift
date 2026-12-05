import WalletContext
import WalletCore

enum TokenSendMode: Equatable, Sendable {
    case send
    case sellToMoonpay
}

struct TokenSendConfiguration: Equatable, Sendable {
    let mode: TokenSendMode
    let initialAddress: String?
    let initialAmount: BigInt?
    let isMaxAmount: Bool
    let initialTokenId: String?
    let jettonAddress: String?
    let initialComment: String
    let binaryPayload: String?
    let stateInit: String?
}
