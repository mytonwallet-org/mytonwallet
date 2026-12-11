import Foundation
import WalletContext

public extension Deeplink {
    init?(url: URL) {
        let deeplink: Deeplink? = if isWalletConnectPayUrl(url) {
            parseWalletConnectUrl(url)
        } else {
            switch url.scheme?.lowercased() {
            case "ton":
                parseTonInvoiceUrl(url)
            case "tc":
                parseTonConnectUrl(url)
            case let scheme? where scheme == TONCONNECT_PROTOCOL_SCHEME:
                parseTonConnectUrl(url)
            case "wc":
                parseWalletConnectUrl(url)
            case let scheme? where compatibleWalletConnectSelfProtocolSchemes.contains(scheme) && url.host?.lowercased() == "wc":
                parseWalletConnectWrapperUrl(url)
            case let scheme? where compatibleWalletConnectWrapperProtocolSchemes.contains(scheme):
                parseWalletConnectWrapperUrl(url)
            case let scheme? where compatibleSelfProtocolSchemes.contains(scheme):
                parseMtwUrl(url)
            case "https", "http":
                switch url.host?.lowercased() {
                case let host? where isWalletConnectUniversalUrl(host: host, path: url.path):
                    parseWalletConnectWrapperUrl(url)
                case let host? where isTonConnectUniversalUrl(host: host, path: url.path):
                    parseTonConnectUrl(url)
                case "walletconnect.com":
                    if url.path == "/wc" {
                        parseWalletConnectWrapperUrl(url) ?? parseWalletConnectUrl(url)
                    } else {
                        nil
                    }
                case let host? where compatibleSelfUniversalHosts.contains(host):
                    parseMtwUrl(url)
                default:
                    nil
                }
            default:
                nil
            }
        }
        if let deeplink {
            self = deeplink
        } else {
            return nil
        }
    }
}

private let gramLegacySelfProtocolScheme = "mtw"
private let gramLegacySelfUniversalHosts: Set<String> = ["my.tt", "go.mytonwallet.org"]
private let compatibleWalletConnectSelfProtocolSchemes: Set<String> = ["mtw", "gramwallet"]
private let compatibleWalletConnectWrapperProtocolSchemes: Set<String> = ["mw", "mywallet-wc", "gramwallet-wc"]
private let compatibleWalletConnectUniversalHosts: Set<String> = [
    "connect.mywallet.io",
    "connect.mytonwallet.org",
    "connect.gramwallet.io",
]

private var compatibleSelfProtocolSchemes: Set<String> {
    var schemes: Set<String> = [SELF_PROTOCOL_SCHEME]
    if IS_PREVIEW_APP {
        schemes.insert("mtw-preview")
    }
    if IS_GRAM_WALLET {
        schemes.insert(gramLegacySelfProtocolScheme)
    }
    return schemes
}

private var compatibleSelfUniversalHosts: Set<String> {
    var hosts = SELF_UNIVERSAL_URL_HOSTS
    if IS_GRAM_WALLET {
        hosts.formUnion(gramLegacySelfUniversalHosts)
    }
    return hosts
}

private func normalizeSelfProtocolUrl(_ url: URL) -> URL? {
    guard let scheme = url.scheme?.lowercased(),
          scheme != SELF_PROTOCOL_SCHEME,
          compatibleSelfProtocolSchemes.contains(scheme),
          var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
        return nil
    }
    components.scheme = SELF_PROTOCOL_SCHEME
    return components.url
}

private func normalizeSelfUniversalUrl(_ url: URL) -> URL? {
    guard let scheme = url.scheme?.lowercased(),
          scheme == "https" || scheme == "http",
          let host = url.host?.lowercased(),
          compatibleSelfUniversalHosts.contains(host),
          let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
        return nil
    }

    var path = components.percentEncodedPath
    if path.hasPrefix("/") {
        path.removeFirst()
    }
    var urlString = SELF_PROTOCOL + path
    if let query = components.percentEncodedQuery {
        urlString += "?\(query)"
    }
    if let fragment = components.percentEncodedFragment {
        urlString += "#\(fragment)"
    }
    return URL(string: urlString)
}

private func isWalletConnectUniversalUrl(host: String, path: String) -> Bool {
    guard compatibleWalletConnectUniversalHosts.contains(host.lowercased()) else {
        return false
    }
    return isWalletConnectWrapperPath(path)
}

private func isWalletConnectWrapperPath(_ path: String) -> Bool {
    let normalizedPath = path.trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
    return normalizedPath == "wc" || normalizedPath == "wc/wc"
}

private func isTonConnectUniversalUrl(host: String, path: String) -> Bool {
    guard let url = URL(string: TONCONNECT_UNIVERSAL_URL),
          let universalHost = url.host?.lowercased() else {
        return false
    }
    guard host.lowercased() == universalHost else {
        return false
    }
    let universalPath = url.path
    if universalPath.isEmpty {
        return true
    }
    return path == universalPath
}

private func isWalletConnectPayUrl(_ url: URL) -> Bool {
    let absoluteString = url.absoluteString
    if absoluteString.hasPrefix("pay_") {
        return true
    }
    if absoluteString.contains("?pay=") || absoluteString.contains("&pay=") {
        return true
    }
    if let host = url.host?.lowercased(), isWalletConnectPayHost(host) {
        return true
    }
    return false
}

private func isWalletConnectPayHost(_ host: String) -> Bool {
    let host = host.lowercased()
    return host == "pay.walletconnect.com"
        || host == "pay.walletconnect.org"
        || host.hasSuffix(".pay.walletconnect.com")
        || host.hasSuffix(".pay.walletconnect.org")
}

private func parseTonConnectUrl(_ url: URL) -> Deeplink {
    Deeplink.tonConnect2(requestLink: url.absoluteString)
}

private func parseWalletConnectUrl(_ url: URL) -> Deeplink {
    Deeplink.walletConnect(requestLink: url.absoluteString)
}

private func parseWalletConnectWrapperUrl(_ url: URL) -> Deeplink? {
    if isWalletConnectSessionRequest(url) {
        return Deeplink.walletConnect(requestLink: url.absoluteString)
    }
    guard let requestLink = walletConnectRequestLink(from: url) else {
        return nil
    }
    return Deeplink.walletConnect(requestLink: requestLink)
}

private func isWalletConnectSessionRequest(_ url: URL) -> Bool {
    guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
        return false
    }
    let fields = Set((components.queryItems ?? []).compactMap { item in
        item.value?.isEmpty == false ? item.name : nil
    })
    return fields.isSuperset(of: ["requestId", "sessionTopic"])
        || fields.isSuperset(of: ["topic", "wc_ev"])
        || fields.isSuperset(of: ["topic", "message"])
}

private func walletConnectRequestLink(from url: URL) -> String? {
    guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
        return nil
    }
    if let percentEncodedQuery = components.percentEncodedQuery,
       let value = extractUriValue(from: percentEncodedQuery) {
        let requestLink = value.removingPercentEncoding ?? value
        return requestLink.lowercased().hasPrefix("wc:") ? requestLink : nil
    }
    if let requestLink = components.queryItems?.first(where: { $0.name == "uri" })?.value,
       requestLink.lowercased().hasPrefix("wc:") {
        return requestLink
    }
    return nil
}

private func extractUriValue(from percentEncodedQuery: String) -> String? {
    if percentEncodedQuery.hasPrefix("uri=") {
        return String(percentEncodedQuery.dropFirst("uri=".count))
    }
    if let range = percentEncodedQuery.range(of: "&uri=") {
        return String(percentEncodedQuery[range.upperBound...])
    }
    return nil
}

private func parseTonInvoiceUrl(_ url: URL) -> Deeplink? {
    guard let parsedWalletURL = parseTonTransferUrl(url) else {
        return nil
    }
    return Deeplink.invoice(
        address: parsedWalletURL.address,
        amount: parsedWalletURL.amount,
        comment: parsedWalletURL.comment,
        binaryPayload: parsedWalletURL.bin,
        token: parsedWalletURL.token.map(LegacyTokenReference.resolve) ?? TONCOIN_TOKEN_ID,
        jetton: parsedWalletURL.jetton,
        stateInit: parsedWalletURL.stateInit
    )
}

private func parseMtwUrl(_ url: URL) -> Deeplink? {

    let isUniversalLink = ["http", "https"].contains(url.scheme?.lowercased())
    var url = url

    if let normalizedUrl = normalizeSelfProtocolUrl(url) {
        url = normalizedUrl
    }

    if url.scheme == "http", var components = URLComponents(url: url, resolvingAgainstBaseURL: false) {
        components.scheme = "https"
        if let newUrl = components.url {
            url = newUrl
        }
    }

    if let normalizedUrl = normalizeSelfUniversalUrl(url) {
        url = normalizedUrl
    }

    switch url.host {
    case "news":
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let eventId = Int32(components.percentEncodedPath.dropFirst()), eventId > 0,
              components.percentEncodedPath == "/\(eventId)",
              components.queryItems?.contains(where: { $0.name == "digest" }) != true else {
            return nil
        }
        return .agentNews(eventId: Int(eventId))

    case "agent":
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let value = query.first(where: { $0.name == "news" })?.value,
           !value.isEmpty, value.allSatisfy({ $0.isASCII && $0.isNumber }),
           let eventId = Int(value), eventId > 0 {
            return .agentNews(eventId: eventId)
        }
        if let value = query.first(where: { $0.name == "digest" })?.value,
           !value.isEmpty,
           value.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters)) == nil {
            return .agentDigest(id: value)
        }
        return .agent

    case "e2e-unlock":
        #if DEBUG
        // Custom scheme only: universal links (https://my.tt/…) do not unlock.
        guard !isUniversalLink else { return nil }
        let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        let passcode = queryItems?.first(where: { $0.name == "passcode" })?.value
        let next = queryItems?.first(where: { $0.name == "next" })?.value.flatMap { URL(string: $0) }
        return passcode.flatMap { $0.isEmpty ? nil : .e2eUnlock(passcode: $0, next: next) }
        #else
        return nil
        #endif

    case "e2e-reset-provider-terms":
        #if DEBUG
        return isUniversalLink ? nil : .e2eResetProviderTerms
        #else
        return nil
        #endif

    case "e2e-scan-result":
        #if DEBUG
        guard !isUniversalLink else { return nil }
        let data = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "data" })?.value
        return data.flatMap { $0.isEmpty ? nil : .e2eScanResult(data: $0) }
        #else
        return nil
        #endif

    case "e2e-send-token":
        #if DEBUG
        guard !isUniversalLink else { return nil }
        let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func readQuery(_ name: String) -> String? {
            queryItems.first(where: { $0.name == name })?.value?.nilIfEmpty
        }
        return .e2eSendToken(
            account: readQuery("account"),
            tokenId: readQuery("token"),
            amount: readQuery("amount").flatMap { Double($0) },
            recipient: readQuery("recipient"),
            comment: readQuery("comment")
        )
        #else
        return nil
        #endif

    case "wc":
        return parseWalletConnectWrapperUrl(url)
        
    case "swap", "buy-with-crypto":
        var from: String? = nil
        var to: String? = nil
        var amountIn: Double? = nil
        if let query = url.query, let components = URLComponents(string: "/?" + query), let queryItems = components.queryItems {
            for queryItem in queryItems {
                if let value = queryItem.value {
                    if queryItem.name == "amountIn", !value.isEmpty, let amountValue = Double(value) {
                        amountIn = amountValue
                    } else if queryItem.name == "in", !value.isEmpty {
                        from = LegacyTokenReference.resolve(value)
                    } else if queryItem.name == "out", !value.isEmpty {
                        to = LegacyTokenReference.resolve(value)
                    }
                }
            }
        }
        if url.host == "buy-with-crypto" {
            if to == nil, from != TONCOIN_TOKEN_ID {
                to = TONCOIN_TOKEN_ID
            }
            if from == nil {
                from = TRON_USDT_TOKEN_ID
            }
        }
        return .swap(from: from, to: to, amountIn: amountIn)

    case "transfer":
        if url.pathComponents.count <= 1 {
            return .transfer
        } else {
            return parseTonInvoiceUrl(url)
        }

    case "send":
        return parseSendUrl(url)

    case "buy-with-card":
        return .buyWithCard

    case "sell-on-card":
        return .sellOnCard

    case Deeplink.Sell.urlHost:
        return .sell(.init(url))

    case "stake":
        return .stake

    case "multisend":
        return .multisend

    case "portfolio":
        return .portfolio

    case "market":
        return .market

    case "nft-card", "mint":
        return .mintCard

    case "settings":
        let pathComponents = url.pathComponents.filter { $0 != "/" }
        if let section = pathComponents.first?.nilIfEmpty {
            guard let settingsSection = AppSettingsSection(rawValue: section) else { return nil }
            return .settings(section: settingsSection)
        }
        return .settings(section: nil)

    case "giveaway":
        let pathname = url.absoluteString
        let regex = try! NSRegularExpression(pattern: "giveaway/([^/]+)")
        var giveawayId: String? = nil
        
        if let match = regex.firstMatch(in: pathname, range: NSRange(pathname.startIndex..., in: pathname)) {
            let giveawayIdRange = match.range(at: 1)
            if let giveawayIdRange = Range(giveawayIdRange, in: pathname) {
                giveawayId = String(pathname[giveawayIdRange])
            }
        }
        let urlString = "https://giveaway.mytonwallet.io/\(giveawayId != nil ? "?giveawayId=\(giveawayId!)" : "")"
        let url = URL(string: urlString)!
        return .url(url: url, title: "Giveaway", injectDappConnect: true)
        
    case "r":
        let pathname = url.absoluteString
        let regex = try! NSRegularExpression(pattern: "r/([^/]+)")
        var r: String? = nil
        
        if let match = regex.firstMatch(in: pathname, range: NSRange(pathname.startIndex..., in: pathname)) {
            let rIdRange = match.range(at: 1)
            if let rRange = Range(rIdRange, in: pathname) {
                r = String(pathname[rRange])
            }
        }
        let urlString = "https://checkin.mytonwallet.org/\(r != nil ? "?r=\(r!)" : "")"
        let url = URL(string: urlString)!
        return .url(url: url, title: "Checkin", injectDappConnect: true)
        
    case "receive":
        return .receive
        
    case "explore":
        let pathComponents = url.pathComponents.filter { $0 != "/" }
        return .explore(siteHost: pathComponents.first?.nilIfEmpty)

    case "token":
        let pathComponents = url.pathComponents.filter { $0 != "/" }
        if pathComponents.count >= 2 {
            guard let chain = ApiChain(rawValue: pathComponents[0]) else { return nil }
            let tokenAddress = pathComponents[1]
            return .tokenAddress(chain: chain, tokenAddress: tokenAddress)
        } else if pathComponents.count == 1 {
            return .tokenId(tokenId: LegacyTokenReference.resolve(pathComponents[0]))
        } else {
            return nil
        }
    
    case "tx":
        let pathComponents = url.pathComponents.filter { $0 != "/" }
        guard pathComponents.count >= 2 else { return nil }
        let chainString = pathComponents[0]
        let rawTxId = pathComponents.dropFirst().joined(separator: "/")
        let txId = rawTxId.removingPercentEncoding ?? rawTxId
        guard let chain = ApiChain(rawValue: chainString), chain.isSupported else { return nil }
        return .transaction(chain: chain, txId: txId)

    case "nft":
        let pathComponents = url.pathComponents.filter { $0 != "/" }
        guard let nftAddress = pathComponents.first?.nilIfEmpty else { return nil }
        return .nftAddress(nftAddress: nftAddress)
        
    case "view":
        var addressOrDomainByChain: [String: String] = [:]
        let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let network: ApiNetwork = queryItems.contains { $0.name == "testnet" && $0.value?.lowercased() == "true" } ? .testnet : .mainnet
        for queryItem in queryItems {
            if let chain = ApiChain(rawValue: queryItem.name),
               chain.isSupported,
               let addressOrDomain = queryItem.value?.nilIfEmpty,
               chain.isValidAddressOrDomain(addressOrDomain) {
                addressOrDomainByChain[chain.rawValue] = addressOrDomain
            }
        }
        if let evmAddress = queryItems.first(where: { $0.name == ApiChain.viewAccountEvmParam })?.value?.nilIfEmpty,
           ApiChain.ethereum.isValidAddressOrDomain(evmAddress) {
            for chain in ApiChain.evmChains where addressOrDomainByChain[chain.rawValue] == nil {
                addressOrDomainByChain[chain.rawValue] = evmAddress
            }
        }
        return .view(network: network, addressOrDomainByChain: addressOrDomainByChain)

    default:
        return nil
    }
}

private func parseSendUrl(_ url: URL) -> Deeplink? {
    let pathComponents = url.pathComponents.filter { $0 != "/" }
    guard let target = pathComponents.first else { return nil }

    guard let colonIndex = target.firstIndex(of: ":") else { return nil }
    let chainString = String(target[target.startIndex..<colonIndex])
    let address = String(target[target.index(after: colonIndex)...])

    guard let chain = ApiChain(rawValue: chainString), chain.isSupported else { return nil }
    guard address.isEmpty || chain.isValidAddressOrDomain(address) else { return nil }

    let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    var amount: BigInt?
    var comment: String?
    var binaryPayload: String?
    var tokenId: String?
    var stateInit: String?

    for item in queryItems {
        guard let value = item.value, !value.isEmpty else { continue }
        switch item.name {
        case "amount":
            amount = BigInt(value)
        case "text":
            comment = value
        case "bin":
            binaryPayload = value
        case "token":
            tokenId = LegacyTokenReference.resolve(value)
        case "init", "stateInit":
            stateInit = value
        default:
            break
        }
    }

    return .send(
        chain: chain,
        address: address,
        amount: amount,
        comment: comment,
        binaryPayload: binaryPayload,
        tokenId: tokenId,
        stateInit: stateInit
    )
}

public extension Deeplink {
    struct Sell: Sendable {
        public static let urlHost = "offramp"
        
        public let transactionId: String?
        public let baseCurrencyCode: String?
        public let baseCurrencyAmount: String?
        public let depositWalletAddress: String?
        public let depositWalletAddressTag: String?

        public init(_ url: URL) {
            let queryItems = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            var transactionId: String?
            var baseCurrencyCode: String?
            var baseCurrencyAmount: String?
            var depositWalletAddress: String?
            var depositWalletAddressTag: String?

            for item in queryItems {
                guard let value = item.value, !value.isEmpty else { continue }
                switch item.name {
                case "transactionId": transactionId = value
                case "baseCurrencyCode": baseCurrencyCode = value
                case "baseCurrencyAmount": baseCurrencyAmount = value
                case "depositWalletAddress": depositWalletAddress = value
                case "depositWalletAddressTag": depositWalletAddressTag = value
                default: break
                }
            }
            
            self.transactionId = transactionId
            self.baseCurrencyCode = baseCurrencyCode
            self.baseCurrencyAmount = baseCurrencyAmount
            self.depositWalletAddress = depositWalletAddress
            self.depositWalletAddressTag = depositWalletAddressTag
        }
    }
}

struct InstallAttributionSnapshot: Codable, Equatable, Sendable {
    var channel: String
    var attributionKind: String
    var referrerDomain: String?
    var utmMedium: String?
    var utmCampaign: String?
    var utmContent: String?
}

struct AttributedDeeplink {
    var url: URL
    var snapshot: InstallAttributionSnapshot?
    var isGet: Bool = false
}

// Keep the original encoded business query: nested protocol URLs must not be re-encoded.
func splitAttributionDeeplink(_ url: URL) -> AttributedDeeplink {
    let scheme = url.scheme?.lowercased() ?? ""
    let isSelf = compatibleSelfProtocolSchemes.contains(scheme)
        || (["http", "https"].contains(scheme) && compatibleSelfUniversalHosts.contains(url.host?.lowercased() ?? ""))
    guard isSelf, let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
        return AttributedDeeplink(url: url)
    }
    let marketingKeys: Set<String> = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "attribution_referrer"]
    var parameters: [String: String] = [:]
    let parts = (components.percentEncodedQuery ?? "").split(separator: "&", omittingEmptySubsequences: false)
    let business = parts.filter { part in
        let pair = part.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
        guard let first = pair.first else { return true }
        let key = String(first).replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? ""
        guard marketingKeys.contains(key) else { return true }
        if parameters[key] == nil, pair.count == 2 {
            parameters[key] = String(pair[1]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding
        }
        return false
    }.joined(separator: "&")
    var snapshot: InstallAttributionSnapshot?
    let source = parameters["utm_source"]?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
    if source.range(of: "^[a-z0-9_]{1,30}$", options: .regularExpression) != nil {
        func detail(_ key: String) -> String? {
            guard let raw = parameters[key], !raw.unicodeScalars.contains(where: { $0.value < 32 || (127...159).contains($0.value) }) else { return nil }
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            return !text.isEmpty && text.utf8.count <= 128 ? text : nil
        }
        snapshot = InstallAttributionSnapshot(channel: source, attributionKind: "utm", utmMedium: detail("utm_medium"), utmCampaign: detail("utm_campaign"), utmContent: detail("utm_content"))
    } else if let rawDomain = parameters["attribution_referrer"] {
        let domain = rawDomain.lowercased().hasSuffix(".") ? String(rawDomain.lowercased().dropLast()) : rawDomain.lowercased()
        let owned = ["mywallet.io", "mytonwallet.io", "mytonwallet.org", "mytonwallet.app", "my.tt", "gramwallet.io", "gramwallet.app"]
        if domain.utf8.count <= 253,
           !domain.unicodeScalars.contains(where: { $0.value < 32 || (127...159).contains($0.value) }),
           domain.range(of: "^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", options: .regularExpression) == (domain.startIndex..<domain.endIndex),
           !owned.contains(where: { domain == $0 || domain.hasSuffix("." + $0) }) {
            snapshot = InstallAttributionSnapshot(channel: "", attributionKind: "referrer", referrerDomain: domain)
        }
    }
    var cleaned = components
    cleaned.percentEncodedQuery = business.isEmpty ? nil : business
    let path = compatibleSelfProtocolSchemes.contains(scheme) ? "/\(url.host ?? "")\(url.path)" : url.path
    return AttributedDeeplink(url: cleaned.url ?? url, snapshot: snapshot, isGet: path == "/get" || path.hasPrefix("/get/"))
}
