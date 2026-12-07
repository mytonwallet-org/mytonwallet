import Testing
import WalletCore
import WalletContext
@testable import UISend

@Suite("Token send automatic selection")
@MainActor
struct TokenSendSelectionTests {
    @Test("TRON recipients exclude SOL even when its balance is higher")
    func excludeSolanaForTronRecipient() {
        var tron = ApiChain.tron.nativeToken
        tron.priceUsd = 1
        var solana = ApiChain.solana.nativeToken
        solana.priceUsd = 100
        let chains = ApiChain.allCases.filter {
            $0.isValidAddressOrDomain("TVQ1BBt6WEQ1gcbkLNaJAWumuQrfDo1MgW")
        }
        let selected = TokenSendModel.preferredToken(
            tokens: [tron, solana],
            balances: [tron.tokenId: 1_000_000, solana.tokenId: 1_000_000_000],
            compatibleChains: chains
        )

        #expect(chains == [.tron])
        #expect(selected?.tokenId == tron.tokenId)
    }

    @Test("Solana recipients include short addresses with leading zero bytes", arguments: [
        "35YT7tt9edJbroEKaC3T3XY4cLNWKtVzmyTEfW8LHPEA",
        "JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG",
        "11111111QLbz7JHiBTspS962RLKV8GndWFwiEaqKL",
        "11111111111111111111111111111111",
    ])
    func acceptSolanaRecipient(address: String) {
        #expect(ApiChain.solana.isValidAddress(address))
    }

    @Test("EVM addresses select the highest fiat balance across compatible chains")
    func highestCompatibleBalance() {
        var eth = ApiChain.ethereum.nativeToken
        eth.priceUsd = 2_000
        var bnb = ApiChain.bnb.nativeToken
        bnb.priceUsd = 500
        var ton = ApiChain.ton.nativeToken
        ton.priceUsd = 5
        let chains = ApiChain.allCases.filter {
            $0.isValidAddressOrDomain("0x1111111111111111111111111111111111111111")
        }
        let selected = TokenSendModel.preferredToken(
            tokens: [ton, eth, bnb],
            balances: [
                ton.tokenId: 1_000_000_000_000,
                eth.tokenId: 100_000_000_000_000_000,
                bnb.tokenId: 1_000_000_000_000_000_000,
            ],
            compatibleChains: chains
        )
        #expect(selected?.tokenId == bnb.tokenId)
    }

    @Test("a token on the same chain can outrank the native token and display order")
    func highestTokenBalance() {
        var eth = ApiChain.ethereum.nativeToken
        eth.priceUsd = 2_000
        let usdt = ApiToken(
            tokenId: "ethereum-usdt", name: "Tether", symbol: "USDT",
            decimals: 6, chain: .ethereum, priceUsd: 1
        )
        let selected = TokenSendModel.preferredToken(
            tokens: [eth, usdt],
            balances: [eth.tokenId: 100_000_000_000_000_000, usdt.tokenId: 500_000_000],
            compatibleChains: [.ethereum]
        )
        #expect(selected?.tokenId == usdt.tokenId)
    }

    @Test("unsupported chains are excluded and missing candidates allow fallback")
    func supportedChainsOnly() {
        let eth = ApiChain.ethereum.nativeToken
        let bnb = ApiChain.bnb.nativeToken
        #expect(TokenSendModel.preferredToken(
            tokens: [bnb, eth], balances: [:], compatibleChains: [.ethereum]
        )?.tokenId == eth.tokenId)
        #expect(TokenSendModel.preferredToken(
            tokens: [bnb], balances: [:], compatibleChains: [.ethereum]
        ) == nil)
    }
}
