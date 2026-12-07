import Foundation
import Testing
import WalletContext
import WalletCoreTypes
@testable import WalletCore

// Nested under the on-ramp suite so its `.serialized` trait covers both: they write the same shared ConfigStore.
extension OnRampCurrencyPolicyTests {
@Suite("Account Home Actions")
@MainActor
final class AccountHomeActionsTests {

    deinit {
        ConfigStore.shared.clean()
        _ = ConfigStore.shared.config
    }

    private func setConfig(json: String?) throws {
        if let json {
            ConfigStore.shared.config = try JSONDecoder().decode(ApiUpdate.UpdateConfig.self, from: Data(json.utf8))
        } else {
            ConfigStore.shared.config = nil
        }
    }

    @Test
    func `a mainnet mnemonic account takes every action`() throws {
        try setConfig(json: nil)
        #expect(makeAccount().homeActions == [.fund, .buy, .send, .sell, .trade, .earn, .scan])
    }

    @Test
    func `a view wallet keeps only fund and scan`() throws {
        try setConfig(json: nil)
        #expect(makeAccount(type: .view).homeActions == [.fund, .scan])
    }

    @Test
    func `a view wallet that cannot receive keeps only scan`() throws {
        try setConfig(json: nil)
        #expect(makeAccount(type: .view, isTemporary: true).homeActions == [.scan])
        #expect(makeAccount(type: .view, byChain: [:]).homeActions == [.scan])
    }

    @Test
    func `a testnet account takes no buy, sell, trade or earn`() throws {
        try setConfig(json: nil)
        #expect(makeAccount(id: "home-actions-testnet").homeActions == [.fund, .send, .scan])
    }

    @Test
    func `a hardware account takes no trade`() throws {
        try setConfig(json: nil)
        #expect(makeAccount(type: .hardware).homeActions == [.fund, .buy, .send, .sell, .earn, .scan])
    }

    @Test
    func `a recovery that stops sending keeps fund, buy and scan`() throws {
        try setConfig(json: nil)
        var account = makeAccount()
        account.byChain[ApiChain.ton.rawValue]?.mfaRecovery = ApiMfaRecoveryState(phase: .inProgress, blockedUntil: 0)
        #expect(!account.supportsSend)
        #expect(account.homeActions == [.fund, .buy, .scan])
    }

    @Test
    func `a limited config takes away buy, sell and trade`() throws {
        try setConfig(json: #"{"isLimited": true}"#)
        // TODO(parity): Android keeps Trade while the config is limited (`HomeToolbarActions.isSupported` checks
        // `isLimited` only for Buy and Sell)
        #expect(makeAccount().homeActions == [.fund, .send, .earn, .scan])
    }

    @Test
    func `a restricted on-ramp takes away buy alone`() throws {
        try setConfig(json: #"{"restrictedFeatures": ["cardOnRamp", "rubOnRamp"]}"#)
        #expect(ConfigStore.shared.shouldRestrictOnRamp)
        #expect(makeAccount().homeActions == [.fund, .send, .sell, .trade, .earn, .scan])
    }

    @Test
    func `a restricted off-ramp takes away sell alone`() throws {
        try setConfig(json: #"{"restrictedFeatures": ["offRamp"]}"#)
        #expect(ConfigStore.shared.shouldRestrictSell)
        #expect(makeAccount().homeActions == [.fund, .buy, .send, .trade, .earn, .scan])
    }

    @Test
    func `no currency to buy with takes away buy`() throws {
        try setConfig(json: #"{"allowedOnOffRampCurrencies": []}"#)
        #expect(OnRampCurrencyPolicy.defaultChain(for: makeAccount()) == nil)
        #expect(makeAccount().homeActions == [.fund, .send, .sell, .trade, .earn, .scan])
    }

    @Test
    func `restricted swaps take away trade alone`() throws {
        try setConfig(json: #"{"restrictedFeatures": ["dexSwap", "crossChainSwap", "cexSwap"]}"#)
        #expect(makeAccount().homeActions == [.fund, .buy, .send, .sell, .earn, .scan])
    }

    private func makeAccount(
        id: String = "home-actions-mainnet",
        type: AccountType = .mnemonic,
        byChain: [ApiChain: AccountChain] = [.ton: AccountChain(address: "ton-address")],
        isTemporary: Bool = false
    ) -> MAccount {
        MAccount(id: id, title: nil, type: type, byChain: byChain, isTemporary: isTemporary)
    }
}
}
