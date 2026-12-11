import Dependencies
import UIComponents
import XCTest
@testable import UIDapp
@testable import WalletCore

@MainActor
final class ConnectViewModelTests: XCTestCase {
    func testViewWalletConfirmsAddressOnlyRequest() async {
        let confirmed = expectation(description: "Address-only connection confirmed")
        let model = makeViewWalletModel { _, confirmation in
            XCTAssertEqual(confirmation.accountId, "view-mainnet")
            XCTAssertNil(confirmation.proofSignatures)
            XCTAssertNil(confirmation.proofPublicKeys)
            confirmed.fulfill()
        }
        let presenter = WViewController()
        model.presenter = presenter

        model.onConnectWallet()
        await fulfillment(of: [confirmed], timeout: 2)
    }

    func testViewWalletCannotSubmitWhenSigningIsRequired() {
        let proof = ApiTonConnectProof(timestamp: 1, domain: "example.com", payload: "challenge")
        let requests: [(ApiTonConnectProof?, AccountMfa?)] = [(proof, nil), (nil, AccountMfa(address: "protected"))]
        for (requestedProof, mfa) in requests {
            let model = makeViewWalletModel(proof: requestedProof, mfa: mfa) { _, _ in
                XCTFail("View wallet confirmed a request requiring signing")
            }
            let presenter = WViewController()
            model.presenter = presenter

            XCTAssertTrue(model.isDisabled)
            model.onConnectWallet()
            XCTAssertFalse(model.isSubmitting)
        }
    }

    private func makeViewWalletModel(
        proof: ApiTonConnectProof? = nil,
        mfa: AccountMfa? = nil,
        confirm: @escaping ConnectRequestResolver.ConfirmRequest
    ) -> ConnectViewModel {
        let account = MAccount(
            id: "view-mainnet", title: "View Wallet", type: .view,
            byChain: [.ton: .init(address: "address", mfa: mfa)]
        )
        let request = ApiUpdate.DappConnect(
            identifier: nil, promiseId: "connect", accountId: account.id,
            dapp: ApiDapp(
                protocolType: .tonConnect, url: "https://example.com", name: "Test",
                connectedAt: nil, urlTrustStatus: .verified, sse: nil
            ),
            permissions: .init(address: true, proof: proof != nil), proof: proof, multichainResolution: nil
        )
        return withDependencies {
            $0.accountStore = .shared
        } operation: {
            let resolver = ConnectRequestResolver(promiseId: request.promiseId, confirmRequest: confirm)
            let model = ConnectViewModel(accountId: account.id, update: request, resolver: resolver)
            model.accountContext = AccountContext(source: .constant(account))
            return model
        }
    }
}
