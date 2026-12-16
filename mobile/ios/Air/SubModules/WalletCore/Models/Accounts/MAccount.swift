//
//  MAccount.swift
//  WalletCore
//
//  Created by Sina on 3/20/24.
//

import UIKit
import WalletContext
import GRDB
import WalletCoreTypes

public let DUMMY_ACCOUNT = MAccount(id: "dummy-mainnet", title: " ", type: .view, byChain: [.ton: .init(address: " ")])

// see src/global/types.ts > Account

public struct MAccount: Equatable, Hashable, Sendable, Codable, Identifiable, FetchableRecord, PersistableRecord {
    
    public let id: String
    
    public var title: String?
    public var type: AccountType
    public var byChain: [String: AccountChain] // keys have to be strings because encoding won't work with ApiChain as keys
    public var isTemporary: Bool?
    public var secretState: AccountSecretState?

    static public let databaseTableName: String = "accounts"

    init(
        id: String,
        title: String?,
        type: AccountType,
        byChain: [String: AccountChain],
        isTemporary: Bool? = nil,
        secretState: AccountSecretState? = nil
    ) {
        self.id = id
        self.title = title
        self.type = type
        self.byChain = Self.normalizeByChain(byChain)
        self.isTemporary = isTemporary
        self.secretState = secretState
    }
    
    public init(
        id: String,
        title: String?,
        type: AccountType,
        byChain: [ApiChain: AccountChain],
        isTemporary: Bool? = nil,
        secretState: AccountSecretState? = nil
    ) {
        self.init(
            id: id,
            title: title,
            type: type,
            byChain: Dictionary(byChain.map { ($0.rawValue, $1) }, uniquingKeysWith: { first, _ in first }),
            isTemporary: isTemporary,
            secretState: secretState
        )
    }
}

extension MAccount {
    public func getChainInfo(chain: ApiChain?) -> AccountChain? {
        guard let chain else { return nil }
        return byChain[chain.rawValue]
    }

    public func getAddress(chain: ApiChain?) -> String? {
        guard let chain, let address = getChainInfo(chain: chain)?.address else { return nil }
        return chain.normalizeAddress(address)
    }
    
    public var firstChain: ApiChain {
        ApiChain.allCases.first(where: { self.supports(chain: $0) }) ?? FALLBACK_CHAIN
    }
    
    public var firstAddress: String {
        getAddress(chain: firstChain) ?? ""
    }
    
    public func supports(chain: ApiChain?) -> Bool {
        guard let chain, chain.isSupported else { return false }
        return byChain[chain.rawValue] != nil
    }
    
    public var supportedChains: Set<ApiChain> {
        Set(byChain.compactMap { chain, _ in ApiChain(rawValue: chain) }.filter(\.isSupported))
    }
    
    public var isMultichain: Bool {
        byChain.keys.count > 1
    }
    
    public var isHardware: Bool {
        type == .hardware
    }
    
    public var isView: Bool {
        type == .view
    }
    
    public var isTemporaryView: Bool {
        isTemporary == true
    }
    
    public var network: ApiNetwork {
        getNetwork(accountId: id)
    }
    
    public var supportsSend: Bool {
        !isView && getChainInfo(chain: .ton)?.mfaRecovery?.isRunning != true
    }

    public var supportsReceive: Bool {
        !isTemporaryView && !supportedChains.isEmpty
    }
    
    public var supportsBurn: Bool {
        supportsSend
    }
    
    public var supportsSwap: Bool {
        network == .mainnet && !isHardware && supportsSend && !ConfigStore.shared.shouldRestrictSwaps
    }

    public var supportsWalletConnectPay: Bool {
        type == .mnemonic && isMultichain
    }
    
    public var supportsEarn: Bool {
        network == .mainnet && supportsSend
    }

    /// The actions the home screen offers the account
    @MainActor public var homeActions: [HomeToolbarItem] {
        if isView {
            return (supportsReceive ? [.fund] : []) + [.scan]
        }
        var actions: [HomeToolbarItem] = [.fund]
        // Card providers trade real coins, so testnet gets no Buy or Sell. Buying only receives, so it stays while
        // a recovery stops sending.
        let isMainnet = network == .mainnet
        if isMainnet, !ConfigStore.shared.shouldRestrictOnRamp, OnRampCurrencyPolicy.defaultChain(for: self) != nil {
            actions.append(.buy)
        }
        if supportsSend {
            actions.append(.send)
            if isMainnet, !ConfigStore.shared.shouldRestrictSell {
                actions.append(.sell)
            }
        }
        if supportsSwap {
            actions.append(.trade)
        }
        if supportsEarn {
            actions.append(.earn)
        }
        actions.append(.scan)
        return actions
    }
    
    public var version: String? {
        guard
            let accountsData = KeychainHelper.getAccounts(),
            let account = accountsData[id]
        else {
            return nil
        }

        let rawByChain = account["byChain"] as? [String: Any]
        let tonDict = rawByChain?[ApiChain.ton.rawValue] as? [String: Any]
        let legacyTonDict = account[ApiChain.ton.rawValue] as? [String: Any]

        return tonDict?["version"] as? String ?? legacyTonDict?["version"] as? String
    }

    public var currentTonWalletVersion: String? {
        if AccountStore.accountId == id {
            return AccountStore.walletVersionsData?.currentVersion?.nilIfEmpty ?? version?.nilIfEmpty
        }

        return version?.nilIfEmpty
    }

    public func derivation(chain: ApiChain) -> ApiDerivation? {
        if let derivation = getChainInfo(chain: chain)?.derivation {
            return derivation
        }

        guard
            let accounts = KeychainHelper.getAccounts(),
            let account = accounts[id]
        else {
            return nil
        }

        let rawByChain = account["byChain"] as? [String: Any]
        return parseDerivation(from: rawByChain?[chain.rawValue] as? [String: Any])
            ?? parseDerivation(from: account[chain.rawValue] as? [String: Any])
    }

    private func parseDerivation(from rawChain: [String: Any]?) -> ApiDerivation? {
        guard
            let rawDerivation = rawChain?["derivation"] as? [String: Any],
            let path = rawDerivation["path"] as? String,
            let index = rawDerivation["index"] as? Int
        else {
            return nil
        }

        return ApiDerivation(
            path: path,
            index: index,
            label: rawDerivation["label"] as? String
        )
    }

    public func supportsSubwallets(on chain: ApiChain) -> Bool {
        guard isMultichain, supports(chain: chain), let multiWalletSupport = chain.multiWalletSupport else {
            return false
        }

        if chain == .ton && multiWalletSupport == .version {
            return currentTonWalletVersion == ApiTonWalletVersion.W5.rawValue
        }

        return true
    }
    
    public var orderedChains: [(ApiChain, AccountChain)] {
        ApiChain.allCases.compactMap { chain  in
            if let info = getChainInfo(chain: chain) {
                return (chain, info)
            }
            return nil
        }
    }
    
    public var shareLink: URL {
        shareLink(visibleChains: Set(orderedChains.map(\.0)))
    }

    public func shareLink(visibleChains: Set<ApiChain>) -> URL {
        var components = URLComponents(string: SHORT_UNIVERSAL_URL + "view/")!
        components.queryItems = viewAccountQueryItems(visibleChains: visibleChains)
        if network == .testnet {
            components.queryItems?.append(URLQueryItem(name: "testnet", value: "true"))
        }
        return components.url!
    }

    private func viewAccountQueryItems(visibleChains: Set<ApiChain>) -> [URLQueryItem] {
        let evmAddress = collapsedEvmAddress
        var didAddEvm = false

        return orderedChains.compactMap { (chain, info) in
            guard visibleChains.contains(chain) else { return nil }

            if let evmAddress, chain.isEvm {
                guard !didAddEvm else { return nil }
                didAddEvm = true
                return URLQueryItem(name: ApiChain.viewAccountEvmParam, value: evmAddress)
            }

            return URLQueryItem(name: chain.rawValue, value: info.preferredCopyString(for: chain))
        }
    }

    private var collapsedEvmAddress: String? {
        let byChain = Dictionary(uniqueKeysWithValues: orderedChains.map { ($0.0, $0.1.preferredCopyString(for: $0.0)) })
        let evmAddresses = ApiChain.evmChains.map { byChain[$0] }
        guard let firstAddress = evmAddresses.first.flatMap({ $0 }),
              evmAddresses.allSatisfy({ $0 == firstAddress }) else {
            return nil
        }
        return firstAddress
    }
    
    public var dieselAuthLink: URL? {
        guard let tonAddress = getAddress(chain: .ton) else { return nil }
        return URL(string: "https://t.me/\(BOT_USERNAME)?start=auth-\(tonAddress)")!
    }
    
    public var dreamwalkersLink: String? {
        guard let tonAddress = getAddress(chain: .ton) else { return nil }
        return "https://dreamwalkers.io/ru/mytonwallet/?wallet=\(tonAddress)&give=CARDRUB&take=TON&type=buy"
    }
    
    public var crosschainIdentifyingFromAddress: String? {
        getAddress(chain: .ton)
    }

    fileprivate static func normalizeByChain(_ byChain: [String: AccountChain]) -> [String: AccountChain] {
        Dictionary(uniqueKeysWithValues: byChain.map { key, value in
            guard let chain = ApiChain(rawValue: key) else { return (key, value) }
            var copy = value
            copy.address = chain.normalizeAddress(value.address)
            return (key, copy)
        })
    }
}

public extension MAccount {
    static let sampleMnemonic = MAccount(
        id: "sample-mainnet",
        title: "Sample Wallet",
        type: .mnemonic,
        byChain: [
            "ton": .init(address: "748327432974324328094328903428"),
        ]
    )
}

public func getNetwork(accountId: String) -> ApiNetwork {
    accountId.contains("testnet") ? .testnet  : .mainnet
}

// The SDK's answers by account and TON address, since an account id can come back with another wallet
private let reserveKeySupportByWallet = UnfairLock<[String: Bool]>(initialState: [:])

extension MAccount {
    /// Reserve keys are derived from a recovery phrase, so only a phrase-based TON wallet can publish them
    public var supportsReserveKeys: Bool {
        guard mayPublishReserveKeys else { return false }
        let key = reserveKeyWalletKey
        return reserveKeySupportByWallet.withLock { $0[key] } != false
    }

    /// Asks the SDK on every call and keeps its answer for `supportsReserveKeys`: a wallet imported from a private key
    /// looks like a phrase wallet everywhere else, and its address can come back with a phrase. A failed call throws,
    /// so it is never read as an answer.
    public func checkReserveKeySupport() async throws -> Bool {
        guard mayPublishReserveKeys else { return false }
        let key = reserveKeyWalletKey
        let isSupported = try await Api.checkReserveKeySupport(accountId: id)
        // The SDK answers by account id, which can hold another wallet by now
        if AccountStore.accountsById[id]?.reserveKeyWalletKey == key {
            reserveKeySupportByWallet.withLock { $0[key] = isSupported }
        }
        return isSupported
    }

    /// Tells apart the wallets that one account id can hold over time
    public var reserveKeyWalletKey: String { "\(id):\(getAddress(chain: .ton) ?? "")" }

    private var mayPublishReserveKeys: Bool {
        // The record is a transfer, so a wallet that cannot send during 2FA removal cannot publish it
        guard type == .mnemonic, secretState?.isRecoveryRequired != true, supports(chain: .ton), supportsSend else {
            return false
        }
        // A wallet under the multisig scam warning is not invited to pay for anything
        guard !byChain.values.contains(where: { $0.isMultisig == true }) else { return false }
        guard let version = currentTonWalletVersion else { return false }
        // A Telegram Wallet cannot publish them, and a V1 wallet sends nothing from the transfer the SDK signs
        switch ApiTonWalletVersion(rawValue: version) {
        case .telegram, .simpleR1, .simpleR2, .simpleR3: return false
        default: return true
        }
    }
}
