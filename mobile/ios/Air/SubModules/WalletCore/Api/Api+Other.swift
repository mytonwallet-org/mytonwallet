//
//  Api+Other.swift
//  WalletCore
//
//  Created by Sina on 11/6/24.
//

import Foundation
import WalletContext
import WalletCoreTypes

public struct ApiEnvironmentVariables: Decodable, Sendable {
    public let appVersion: String?
}

extension Api {

    public static func getEnvironmentVariables() async throws -> ApiEnvironmentVariables {
        try await bridge.callApi("getEnvironmentVariables", decoding: ApiEnvironmentVariables.self)
    }

    public static func setIsAppFocused(_ isFocused: Bool) async throws {
        try await bridge.callApiVoid("setIsAppFocused", isFocused)
        if isFocused{
            WalletCoreData.notify(event: .applicationWillEnterForeground)
        } else {
            WalletCoreData.notify(event: .applicationDidEnterBackground)
        }
    }
    
    /// Switches the account data between the backend transport and the direct requests of the wallet, for as long as
    /// the SDK runs: the backend config no longer switches it
    public static func setIsTransportEnabled(_ isEnabled: Bool) async throws {
        try await bridge.callApiVoid("setIsTransportEnabled", isEnabled)
    }

    public static func getLogs() async throws -> Any? {
        try await bridge.callApiRaw("getLogs")
    }

    static func getLogsIfReady() async throws -> Any? {
        try await bridge.callApiRawIfReady("getLogs")
    }
    
    public static func ping() async throws -> Bool {
        try await bridge.callApi("ping", decoding: Bool.self)
    }
    
    public static func getMoonpayOnrampUrl(params: MoonpayOnrampParams) async throws -> MoonpayOnrampResult {
        try await bridge.callApi("getMoonpayOnrampUrl", params, decoding: MoonpayOnrampResult.self)
    }
    
    public static func getMoonpayOfframpUrl(params: Moonpay.Offramp.UrlRequestParams) async throws -> Moonpay.Offramp.UrlRequestResult {
        try await bridge.callApi("getMoonpayOfframpUrl", params, decoding:  Moonpay.Offramp.UrlRequestResult.self)
    }

    public static func waitForLedgerApp(chain: ApiChain, options: WaitForLedgerAppOptions?) async throws -> Bool {
            try await bridge.callApi("waitForLedgerApp", chain, options, decoding: Bool.self)
    }
}

// MARK: - Types

public struct Moonpay: Sendable {
    
    public struct Offramp: Sendable {
        
        // The app's MoonPay sell integration offers EUR; the shared buy/sell allowlist may only narrow it
        private static let BASELINE_CURRENCIES: [MBaseCurrency] = [.EUR]

        public static var supportedCurrencies: [MBaseCurrency] {
            let allowed = ConfigStore.shared.config?.allowedOnOffRampCurrencies
            return BASELINE_CURRENCIES.filter { currency in
                allowed?.contains { $0.uppercased() == currency.rawValue } ?? true
            }
        }

        public static let limitsByTokenId: [String: Double] = [
            TONCOIN_TOKEN_ID: 2000
        ]
        
        public struct UrlRequestParams: Encodable, Sendable {
            public let chain: ApiChain
            public let address: String
            public let theme: ResolvedTheme
            public let currency: MBaseCurrency
            public let amount: String
            public let baseUrl: String
            
            public init(chain: ApiChain, address: String, theme: ResolvedTheme, currency: MBaseCurrency, amount: String, baseUrl: String) {
                self.chain = chain
                self.address = address
                self.theme = theme
                self.currency = currency
                self.amount = amount
                self.baseUrl = baseUrl
            }
        }

        public struct UrlRequestResult: Decodable, Sendable {
            public var url: String
            
            /// Sandboxed version
            public var sandboxUrl: String {
                guard let parsed = URL(string: url), var components = URLComponents(url: parsed, resolvingAgainstBaseURL: false)
                else { fatalError("Failed to parse URL: \(url)") }
                let queryItems = (components.queryItems ?? []).compactMap { item -> URLQueryItem? in
                    if item.name == "signature" { return nil }
                    if item.name == "apiKey" { return URLQueryItem(name: "apiKey", value: "pk_test_123") }
                    return item
                }
                assert(components.host == "sell.moonpay.com", "Unexpected host in URL: \(url)")
                components.host = "sell-sandbox.moonpay.com"
                components.queryItems = queryItems.isEmpty ? nil : queryItems
                return components.url?.absoluteString ?? url
            }
        }
    }
}

extension Api {
    /// Whether text that is about to leave the app may hold a private key or a part of a recovery phrase
    @concurrent static func getHasSentSecret(_ text: String) async throws -> Bool {
        try await bridge.callApi("getHasSentSecret", text, decoding: Bool.self)
    }
}

public struct MoonpayOnrampResult: Decodable, Sendable {
    public var url: String
}

public struct MoonpayOnrampParams: Encodable, Sendable {
    public let chain: ApiChain
    /// Address of every wallet chain, so MoonPay delivers each selected currency to the matching
    /// network's address (preventing a cross-network mismatch, e.g. USDT-Ethereum to a TON address)
    public let addressByChain: [String: String]
    public let theme: ResolvedTheme
    public let currency: MBaseCurrency

    public init(chain: ApiChain, addressByChain: [String: String], theme: ResolvedTheme, currency: MBaseCurrency) {
        self.chain = chain
        self.addressByChain = addressByChain
        self.theme = theme
        self.currency = currency
    }
}

public struct WaitForLedgerAppOptions: Encodable, Sendable {
    public var timeout: Int?
    public var attemptPause: Int?
}
