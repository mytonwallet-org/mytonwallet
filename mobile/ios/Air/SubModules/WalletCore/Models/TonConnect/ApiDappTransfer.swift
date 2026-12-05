
import Foundation
import WalletContext
import WalletCoreTypes

public struct ApiDappTransfer: ApiTransferToSignProtocol, Equatable, Hashable, Decodable, Sendable {
    
    public var chain: ApiChain?
    public var toAddress: String
    public var amount: BigInt
    public var rawPayload: String?
    public var payload: ApiParsedPayload?
    public var stateInit: String?
    public var parsedStateInit: ApiParsedStateInit?

    public var isScam: Bool?
    /** Whether the transfer should be treated with cautiousness, because its payload is unclear */
    public var isDangerous: Bool
    public var normalizedAddress: String
    /** The transfer address to show in the UI */
    public var displayedToAddress: String
    public var networkFee: BigInt
    
    public init(chain: ApiChain? = nil, toAddress: String, amount: BigInt, rawPayload: String? = nil, payload: ApiParsedPayload? = nil, stateInit: String? = nil, parsedStateInit: ApiParsedStateInit? = nil, isScam: Bool? = nil, isDangerous: Bool, normalizedAddress: String, displayedToAddress: String, networkFee: BigInt) {
        self.chain = chain
        self.toAddress = toAddress
        self.amount = amount
        self.rawPayload = rawPayload
        self.payload = payload
        self.stateInit = stateInit
        self.parsedStateInit = parsedStateInit
        self.isScam = isScam
        self.isDangerous = isDangerous
        self.normalizedAddress = normalizedAddress
        self.displayedToAddress = displayedToAddress
        self.networkFee = networkFee
    }
}

public struct ApiParsedStateInit: Equatable, Hashable, Codable, Sendable {
    /** The known wallet whose code the StateInit carries */
    public var walletName: String?
    /** Whether the StateInit belongs to the message recipient. The network deploys nothing from one that does not. */
    public var isDeployable: Bool

    public init(walletName: String? = nil, isDeployable: Bool) {
        self.walletName = walletName
        self.isDeployable = isDeployable
    }
}

public extension ApiDappTransfer {            
    var isNftTransferPayload: Bool {
        if case .nftTransfer = payload {
            return true
        }

        return false
    }

    var nftTransferPayload: ApiNftTransferPayload? {
        if case .nftTransfer(let payload) = self.payload {
            return payload
        }

        return nil
    }

    /// The recipient declared in the payload when it differs from the address the message is sent to
    var payloadRecipientAddress: String? {
        let recipientAddress: String? = switch payload {
        case .nftTransfer(let payload): payload.newOwner
        case .tokensTransfer(let payload): payload.destination
        case .tokensTransferNonStandard(let payload): payload.destination
        default: nil
        }
        return recipientAddress != toAddress ? recipientAddress : nil
    }

    var transferPayloadToken: ApiToken? {
        guard let tokenId = transferPayloadTokenId else { return nil }
        return TokenStore.getToken(tokenId: tokenId)
    }

    func displayedAmounts(chain: ApiChain, includeNativeFee: Bool) -> [TokenAmount] {
        var amounts: [TokenAmount] = []

        switch payload {
        case .tokensTransfer(let p):
            amounts.append(TokenAmount(p.amount, tokenForPayload(tokenId: p.tokenId, chain: chain)))
        case .tokensTransferNonStandard(let p):
            amounts.append(TokenAmount(p.amount, tokenForPayload(tokenId: p.tokenId, chain: chain)))
        default:
            break
        }

        let nativeAmount = amount + (includeNativeFee ? networkFee : 0)
        if nativeAmount != 0 || (!isNftTransferPayload && amounts.isEmpty) {
            amounts.append(TokenAmount(nativeAmount, TokenStore.getNativeToken(chain: chain)))
        }

        return amounts
    }

    func getToken(chain: ApiChain) -> ApiToken {
        let tokenId = payloadTokenId
        
        // For missed tokenId (for example, TON transfers go as .comment() with no tokenId records at all,
        // let's use native network tokens
        if tokenId == nil {
            return TokenStore.getNativeToken(chain: chain)
        }
        
        // Get token for tokenId or fallback to one-time fake one
        guard let tokenId else { return TokenStore.getNativeToken(chain: chain) }
        return tokenForPayload(tokenId: tokenId, chain: chain)
    }
    
    var effectiveAmount: BigInt {
        var result = amount
        switch payload {
        case .tokensTransfer(let p): result = p.amount
        case .tokensTransferNonStandard(let p): result = p.amount
        case .tokensBurn(let p): result = p.amount
        default:
            break
        }
        return result
    }

    private var transferPayloadTokenId: String? {
        switch payload {
        case .tokensTransfer(let p): p.tokenId
        case .tokensTransferNonStandard(let p): p.tokenId
        default: nil
        }
    }

    private var payloadTokenId: String? {
        switch payload {
        case .tokensTransfer(let p): p.tokenId
        case .tokensTransferNonStandard(let p): p.tokenId
        case .tokensBurn(let p): p.tokenId
        default: nil
        }
    }

    private func tokenForPayload(tokenId: String, chain: ApiChain) -> ApiToken {
        if let token = TokenStore.getToken(tokenId: tokenId) {
            return token
        }

        return .unknown(tokenId: tokenId, chain: chain)
    }
}
