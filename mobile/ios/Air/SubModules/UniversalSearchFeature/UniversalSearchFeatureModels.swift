import Foundation
import UIUniversalSearch
import WalletContext
import WalletCore
import WalletCoreTypes

public enum UniversalSearchFeatureRoute: Sendable {
    case walletAction(UniversalSearchWalletAction)
    case settings(AppSettingsSection)
    case token(accountID: String, token: ApiToken)
    case collectible(accountID: String, nft: ApiNft)
    case collection(accountID: String, collection: NftCollection)
    case application(url: URL, title: String, opensExternally: Bool)
    case futuresMarket(accountID: String, assetID: String)
    /// An add-on's action, which `AddonActions` performs
    case addon(any Sendable)
    case tabSearch(tabID: AppTabId, query: String)
    case wallet(MAccount)
    case externalWallet(
        network: ApiNetwork,
        addressOrDomainByChain: [String: String]
    )
    case agentThread(ApiAgentV2ThreadSummary)
    case agent(query: String?, entryPoint: ApiAgentV2EntryPoint = .agentTab)
    case agentSupport
    case website(url: URL, title: String?)
    case google(query: String)
}

extension UniversalSearchFeatureRoute {
    /// The text that opening the route sends to a website
    var sentText: String? {
        switch self {
        case .google(let query): query
        case .website(let url, _), .application(let url, _, _): url.absoluteString
        default: nil
        }
    }
}

public enum UniversalSearchWalletAction: String, CaseIterable, Sendable {
    case fund
    case send
    case swap
    case earn
    case buyWithCard = "buy-with-card"
    case sell
    case scan
}

@MainActor
public struct UniversalSearchResolvedResult {
    public let item: UniversalSearchItem
    public let route: UniversalSearchFeatureRoute

    public init(item: UniversalSearchItem, route: UniversalSearchFeatureRoute) {
        self.item = item
        self.route = route
    }
}

@MainActor
public struct UniversalSearchPresentation {
    public let sections: [UniversalSearchSection]
    public let preselectedItemID: String?
    public let routesByItemID: [String: UniversalSearchFeatureRoute]

    public init(
        sections: [UniversalSearchSection],
        preselectedItemID: String?,
        routesByItemID: [String: UniversalSearchFeatureRoute]
    ) {
        self.sections = sections
        self.preselectedItemID = preselectedItemID
        self.routesByItemID = routesByItemID
    }

    public static let empty = UniversalSearchPresentation(
        sections: [],
        preselectedItemID: nil,
        routesByItemID: [:]
    )
}
