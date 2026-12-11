import UIComponents
import UIKit
import UIUniversalSearch
import UniversalSearchCore
import UniversalSearchWalletCore
import WalletContext
import WalletCore
import WalletCoreTypes

@MainActor
public struct UniversalSearchResultsPresenter {
    static let startAgentConversationItemID = "agent-chat:start"
    static let chatsSectionID = "chats"

    public typealias Resolver = @MainActor (
        SearchDocument,
        UniversalSearchContext
    ) -> UniversalSearchResolvedResult?
    public typealias TokenResolver = @MainActor (
        String,
        String
    ) -> ApiToken?
    public typealias TokenBalanceResolver = @MainActor (
        String,
        String
    ) -> MTokenBalance?

    private enum Metrics {
        static let maximumItemsPerSection = 9
        static let rowsPerPage = 3
    }

    private struct ResolvedHit {
        let hit: UniversalSearchHit
        let result: UniversalSearchResolvedResult
    }

    private let resolver: Resolver

    public init() {
        self.init(tokenResolver: { _, tokenId in
            TokenStore.getToken(tokenId: tokenId)
        })
    }

    public init(tokenResolver: @escaping TokenResolver) {
        self.init(
            tokenResolver: tokenResolver,
            tokenBalanceResolver: { accountID, tokenId in
                BalanceDataStore.walletTokensData(accountId: accountID)?
                    .allTokenBalances
                    .first { $0.tokenId == tokenId && !$0.isStaking }
            }
        )
    }

    public init(
        tokenResolver: @escaping TokenResolver,
        tokenBalanceResolver: @escaping TokenBalanceResolver
    ) {
        self.resolver = { document, context in
            Self.resolveLiveResult(
                document,
                context: context,
                tokenResolver: tokenResolver,
                tokenBalanceResolver: tokenBalanceResolver
            )
        }
    }

    public init(resolver: @escaping Resolver) {
        self.resolver = resolver
    }

    /// A query that `hasSecret` gets no row that sends it out of the app, and a note tells why
    public func presentation(
        for snapshot: UniversalSearchResultSnapshot,
        context: UniversalSearchContext,
        hasSecret: Bool = false
    ) -> UniversalSearchPresentation {
        guard !snapshot.query.isEmpty else { return .empty }

        let resolvingHit = snapshot.hits.first {
            $0.document.kind == .wallet
                && $0.document.attributeValue(for: WalletCoreSearchAttributeKey.isResolvingDomain) == "true"
        }
        var resolvedHits: [ResolvedHit] = snapshot.hits.compactMap { hit -> ResolvedHit? in
            guard hit.document.kind != .agentAction,
                  hit.document.attributeValue(for: WalletCoreSearchAttributeKey.isResolvingDomain) != "true" else { return nil }
            return resolver(hit.document, context).map { ResolvedHit(hit: hit, result: $0) }
        }
        if resolvingHit == nil, !hasSecret,
           case .some(.openWebsite(let requestedURL, _)) = UniversalSearchWebIntent(snapshot.query.text) {
            resolvedHits = resolvedHits.filter { hit in
                let destination: URL
                switch hit.result.route {
                case .application(let url, _, _), .website(let url, _):
                    destination = url
                default:
                    return false
                }
                return UniversalSearchWebIntent.isSameDestination(requestedURL, destination)
            }
        }
        guard resolvingHit != nil || !resolvedHits.isEmpty else {
            return fallbackPresentation(for: snapshot.query, hasSecret: hasSecret)
        }

        let topHit: ResolvedHit?
        // An add-on's item may answer later than the rest, so it never takes the top hit or Return from under the user
        let topHitCandidates = resolvedHits.filter { $0.hit.document.kind != .addonItem }
        if resolvingHit != nil {
            topHit = nil
        } else if snapshot.query.isMultiword {
            topHit = Self.preferringTokenOverFutures(topHitCandidates.filter {
                $0.hit.rank.relevanceBand >= .term
                    && $0.hit.match.matchedTermCount == $0.hit.match.totalTermCount
            })
        } else {
            topHit = Self.preferringTokenOverFutures(topHitCandidates)
        }
        let remainingHits = resolvedHits.filter { $0.hit.id != topHit?.hit.id }
        var sections: [UniversalSearchSection] = []
        var routesByItemID = Dictionary(
            uniqueKeysWithValues: resolvedHits.map {
                ($0.result.item.id, $0.result.route)
            }
        )
        if let resolvingHit {
            sections.append(UniversalSearchSection(
                id: "top-hit",
                title: lang("View Wallet"),
                showsLeadingSeparator: false,
                items: [UniversalSearchItem(
                    id: "\(resolvingHit.id.rawValue):resolving",
                    content: .resolvingDomain(snapshot.query.text)
                )]
            ))
        } else if let topHit {
            sections.append(UniversalSearchSection(
                id: "top-hit",
                title: topHitTitle(for: topHit.hit.document),
                showsLeadingSeparator: false,
                items: [topHit.result.item]
            ))
        } else if !hasSecret {
            appendAgentAction(
                query: snapshot.query.text,
                to: &sections,
                routesByItemID: &routesByItemID
            )
        }

        typealias Group = (id: String, title: String, kinds: Set<SearchEntityKind>, addon: UniversalSearchPresentationAddon?)
        let addonGroups: [Group] = UniversalSearchPresentationAddons.hooks.all.map {
            (UniversalSearchPresentationAddons.sectionID($0), $0.sectionTitle(), [.addonItem], $0)
        }
        let groups: [Group] = [
            (Self.tokensSectionID, lang("Tokens and Stocks"), [.token, .stock], nil),
            ("collectibles", lang("Collectibles"), [.collectible, .collection], nil),
            ("apps", lang("Apps"), [.application], nil),
            ("futures", lang("Futures"), [.futuresMarket], nil),
        ] + addonGroups + [
            ("wallets", lang("Wallets"), [.wallet], nil),
            ("actions", lang("Actions"), [.walletAction], nil),
            ("settings", lang("Settings"), [.setting], nil),
            ("recent-chats", lang("Recent Chats"), [.agentChat], nil),
            ("recent-searches", lang("Recent Searches"), [.webSearchHistory], nil),
            ("sites", lang("Sites"), [.site], nil),
        ]

        var isFirstResultSection = true
        for group in groups {
            var groupHits = remainingHits.filter { group.kinds.contains($0.hit.document.kind) }
            if group.id == Self.tokensSectionID {
                // The section pages three rows at a time, so the user's own token, such as USDT0 for `usdt`, leads
                // the tokens that match the query more exactly but sit on no balance
                let held = groupHits.filter(Self.isHeldWordMatch)
                groupHits = held + groupHits.filter { !Self.isHeldWordMatch($0) }
            }
            if let addon = group.addon {
                groupHits = groupHits.filter { UniversalSearchPresentationAddons.addon(for: $0.hit.document)?.addonID == addon.addonID }
                let leading = groupHits.filter { addon.leadsSection($0.hit.document) }
                groupHits = leading + groupHits.filter { !addon.leadsSection($0.hit.document) }
            }
            let hits = groupHits.prefix(Metrics.maximumItemsPerSection)
            guard !hits.isEmpty else { continue }
            var items = hits.map(\.result.item)
            if !hasSecret, let footer = group.addon?.makeSectionFooter(snapshot.query.text) {
                items.append(footer.item)
                routesByItemID[footer.item.id] = footer.route
            }

            sections.append(UniversalSearchSection(
                id: group.id,
                title: group.title,
                layout: items.count > Metrics.rowsPerPage
                    ? .paged(rowsPerPage: Metrics.rowsPerPage)
                    : .list,
                rowHeight: group.id == "actions" ? 52 : 56,
                showsLeadingSeparator: !isFirstResultSection,
                items: items
            ))
            isFirstResultSection = false
        }

        appendFallbackActions(
            query: snapshot.query.text,
            hasSecret: hasSecret,
            to: &sections,
            routesByItemID: &routesByItemID
        )

        return UniversalSearchPresentation(
            sections: sections,
            preselectedItemID: resolvingHit == nil
                ? topHit?.result.item.id ?? (hasSecret ? nil : agentActionID(for: snapshot.query.text))
                : nil,
            routesByItemID: routesByItemID
        )
    }

    public func browsePresentation(
        for snapshot: UniversalSearchBrowseSnapshot,
        trendingFutures: [SearchDocument] = [],
        selectedModes: [String: UniversalSearchBrowseMode] = [:],
        context: UniversalSearchContext
    ) -> UniversalSearchPresentation {
        let recentConversations = resolvedBrowseDocuments(
            snapshot.recentDocuments
                .filter { $0.kind == .agentChat }
                .sorted(by: Self.agentChatPrecedes),
            kinds: [.agentChat],
            context: context
        )
        let agentSuggestions = resolvedBrowseDocuments(
            snapshot.trendingDocuments,
            kinds: [.agentAction],
            context: context,
            limit: UniversalSearchAgentSuggestionSource.maximumSuggestions
        )

        let groups: [(id: String, title: String, kinds: Set<SearchEntityKind>)] = [
            (Self.tokensSectionID, lang("Tokens and Stocks"), [.token, .stock]),
            ("apps", lang("Apps"), [.application]),
            ("futures", lang("Futures"), [.futuresMarket]),
        ]
        var routesByItemID: [String: UniversalSearchFeatureRoute] = [:]
        var sections = [makeChatsSection(
            recentConversations: recentConversations,
            suggestions: agentSuggestions,
            preferredMode: selectedModes[Self.chatsSectionID],
            routesByItemID: &routesByItemID
        )]

        for group in groups {
            let recent = resolvedBrowseDocuments(
                snapshot.recentDocuments,
                kinds: group.kinds,
                context: context
            )
            let trending = resolvedBrowseDocuments(
                group.id == "futures" ? trendingFutures : snapshot.trendingDocuments,
                kinds: group.kinds,
                context: context
            )
            guard !recent.isEmpty || !trending.isEmpty else { continue }

            let preferredMode = selectedModes[group.id] ?? .recent
            let selectedMode: UniversalSearchBrowseMode = switch preferredMode {
            case .recent where !recent.isEmpty:
                .recent
            case .trending where !trending.isEmpty:
                .trending
            case .recent:
                .trending
            case .trending:
                .recent
            }
            let selectedResults = selectedMode == .recent ? recent : trending
            let selectedItems = selectedResults.map(\.item)
            for result in selectedResults {
                routesByItemID[result.item.id] = result.route
            }
            let headerAccessory: UniversalSearchSection.HeaderAccessory = if recent.isEmpty {
                .text(lang("Trending"))
            } else if trending.isEmpty {
                .text(lang("$universal_search_recent"))
            } else {
                .toggle(
                    primary: lang("$universal_search_recent"),
                    secondary: lang("Trending"),
                    selected: selectedMode == .recent ? .primary : .secondary
                )
            }
            sections.append(UniversalSearchSection(
                id: group.id,
                title: group.title,
                headerAccessory: headerAccessory,
                layout: selectedItems.count > Metrics.rowsPerPage
                    ? .paged(rowsPerPage: Metrics.rowsPerPage)
                    : .list,
                showsLeadingSeparator: !sections.isEmpty,
                items: selectedItems
            ))
        }

        return UniversalSearchPresentation(
            sections: sections,
            preselectedItemID: nil,
            routesByItemID: routesByItemID
        )
    }

    static func rankTrendingFutures(in market: ApiPerpsMarketSnapshot?) -> [SearchDocument] {
        var seenAssetIDs = Set<String>()
        let volumes = (market?.assets ?? []).compactMap { asset -> (id: String, volume: Double)? in
            guard seenAssetIDs.insert(asset.id).inserted,
                  let volume = asset.context.dayNtlVlm.flatMap(Double.init),
                  volume.isFinite, volume > 0 else { return nil }
            return (asset.id, volume)
        }
        return volumes
            .sorted { lhs, rhs in
                lhs.volume == rhs.volume ? lhs.id < rhs.id : lhs.volume > rhs.volume
            }
            .prefix(Metrics.maximumItemsPerSection)
            .map { asset in
                SearchDocument(
                    id: WalletCoreFuturesSearchSource.entityID(assetID: asset.id),
                    kind: .futuresMarket,
                    fields: [],
                    attributes: [SearchAttribute(key: WalletCoreSearchAttributeKey.futuresAssetID, value: asset.id)]
                )
            }
    }

    /// Orders browse chats like the Agent thread list: pinned first, then by latest activity.
    private static func agentChatPrecedes(_ lhs: SearchDocument, _ rhs: SearchDocument) -> Bool {
        let lhsPinned = lhs.attributeValue(for: UniversalSearchFeatureAttributeKey.isPinned) == "true"
        let rhsPinned = rhs.attributeValue(for: UniversalSearchFeatureAttributeKey.isPinned) == "true"
        if lhsPinned != rhsPinned {
            return lhsPinned
        }
        let lhsUpdatedAt = lhs.attributeValue(for: UniversalSearchFeatureAttributeKey.updatedAt) ?? ""
        let rhsUpdatedAt = rhs.attributeValue(for: UniversalSearchFeatureAttributeKey.updatedAt) ?? ""
        if lhsUpdatedAt != rhsUpdatedAt {
            return lhsUpdatedAt > rhsUpdatedAt
        }
        return lhs.id < rhs.id
    }

    /// Agent chats and suggestions share one section whose header switches between them. Without chats,
    /// Recent offers to start one and Suggest is shown until a mode is chosen.
    private func makeChatsSection(
        recentConversations: [UniversalSearchResolvedResult],
        suggestions: [UniversalSearchResolvedResult],
        preferredMode: UniversalSearchBrowseMode?,
        routesByItemID: inout [String: UniversalSearchFeatureRoute]
    ) -> UniversalSearchSection {
        let conversations = recentConversations.isEmpty
            ? [startAgentConversationResult()]
            : recentConversations
        let selectedMode: UniversalSearchBrowseMode = if suggestions.isEmpty {
            .recent
        } else {
            preferredMode ?? (recentConversations.isEmpty ? .trending : .recent)
        }
        let selectedResults = selectedMode == .recent ? conversations : suggestions
        for result in selectedResults {
            routesByItemID[result.item.id] = result.route
        }
        let headerAccessory: UniversalSearchSection.HeaderAccessory? = if !suggestions.isEmpty {
            .toggle(
                primary: lang("$universal_search_recent"),
                secondary: lang("Suggest"),
                selected: selectedMode == .recent ? .primary : .secondary
            )
        } else if !recentConversations.isEmpty {
            .text(lang("$universal_search_recent"))
        } else {
            nil
        }
        let layout: UniversalSearchSection.Layout = if selectedMode == .trending {
            .promptPages(rowsPerPage: Metrics.rowsPerPage)
        } else if conversations.count > Metrics.rowsPerPage {
            .paged(rowsPerPage: Metrics.rowsPerPage)
        } else {
            .list
        }
        return UniversalSearchSection(
            id: Self.chatsSectionID,
            title: lang("Chats"),
            headerAccessory: headerAccessory,
            layout: layout,
            showsLeadingSeparator: false,
            items: selectedResults.map(\.item)
        )
    }

    private func startAgentConversationResult() -> UniversalSearchResolvedResult {
        UniversalSearchResolvedResult(
            item: UniversalSearchItem(
                id: Self.startAgentConversationItemID,
                content: .chat(UniversalSearchChatResult(
                    title: lang("Ask Agent"),
                    subtitle: lang("$universal_search_start_conversation")
                ))
            ),
            route: .agent(query: nil)
        )
    }

    private func resolvedBrowseDocuments(
        _ documents: [SearchDocument],
        kinds: Set<SearchEntityKind>,
        context: UniversalSearchContext,
        limit: Int = Metrics.maximumItemsPerSection
    ) -> [UniversalSearchResolvedResult] {
        var results: [UniversalSearchResolvedResult] = []
        for document in documents where kinds.contains(document.kind) {
            guard let result = resolver(document, context) else { continue }
            results.append(result)
            if results.count == limit {
                break
            }
        }
        return results
    }

    /// A futures market gives the top hit to a token or stock matching the query as a word or better, even one
    /// that matches it less exactly, such as Wrapped BTC for `btc` beside the BTC market
    private static func preferringTokenOverFutures(_ candidates: [ResolvedHit]) -> ResolvedHit? {
        guard let first = candidates.first, first.hit.document.kind == .futuresMarket else {
            return candidates.first
        }
        return candidates.first {
            ($0.hit.document.kind == .token || $0.hit.document.kind == .stock)
                && $0.hit.rank.relevanceBand >= .term
        } ?? first
    }

    /// A held token with a market price that matches every word of the query as a word or better. One that only
    /// resembles the query, as USDC does `usdt`, is not one, and neither is an airdrop without a price.
    private static func isHeldWordMatch(_ candidate: ResolvedHit) -> Bool {
        let traits = candidate.hit.document.signals.traits
        return traits.contains(.held)
            && traits.contains(.hasMarketData)
            && candidate.hit.rank.relevanceBand >= .term
            && candidate.hit.match.wordMatchCount == candidate.hit.match.totalTermCount
    }

    private func topHitTitle(for document: SearchDocument) -> String {
        switch document.kind {
        case .token:
            lang("Token")
        case .stock:
            lang("Stock")
        case .collectible:
            lang("Collectible")
        case .collection:
            lang("Collection")
        case .application:
            lang("App")
        case .futuresMarket:
            lang("Futures")
        case .addonItem:
            UniversalSearchPresentationAddons.addon(for: document)?.sectionTitle() ?? ""
        case .wallet where document.signals.traits.contains(.external):
            lang("View Wallet")
        case .wallet:
            lang("Wallet")
        case .agentChat:
            lang("Recent Chat")
        case .walletAction:
            lang("Action")
        case .setting:
            lang("Settings")
        case .site, .webSearchHistory:
            lang("Recent Search")
        default:
            ""
        }
    }

    private func fallbackPresentation(
        for query: UniversalSearchQuery,
        hasSecret: Bool
    ) -> UniversalSearchPresentation {
        var sections: [UniversalSearchSection] = []
        var routesByItemID: [String: UniversalSearchFeatureRoute] = [:]
        var preselectedItemID: String?

        if !hasSecret, case .some(.openWebsite(let url, let displayText)) = UniversalSearchWebIntent(query.text) {
            let itemID = "web-action:open:\(url.absoluteString.lowercased())"
            let item = UniversalSearchItem(
                id: itemID,
                content: .openWebsite(UniversalSearchSiteResult(
                    title: displayText,
                    subtitle: lang("Open Website")
                ))
            )
            sections.append(UniversalSearchSection(
                id: "open-website",
                title: lang("Open Website"),
                showsLeadingSeparator: false,
                items: [item]
            ))
            routesByItemID[itemID] = .website(url: url, title: nil)
            preselectedItemID = itemID
        }

        appendFallbackActions(
            query: query.text,
            hasSecret: hasSecret,
            to: &sections,
            routesByItemID: &routesByItemID
        )
        if preselectedItemID == nil, !hasSecret, query.isMultiword {
            preselectedItemID = agentActionID(for: query.text)
        }
        return UniversalSearchPresentation(
            sections: sections,
            preselectedItemID: preselectedItemID,
            routesByItemID: routesByItemID
        )
    }

    private func appendFallbackActions(
        query: String,
        hasSecret: Bool,
        to sections: inout [UniversalSearchSection],
        routesByItemID: inout [String: UniversalSearchFeatureRoute]
    ) {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return }

        if hasSecret {
            sections.append(UniversalSearchSection(
                id: "secret-note",
                title: "",
                showsHeader: false,
                items: [UniversalSearchItem(
                    id: "secret-note",
                    content: .note(lang("$search_request_blocked_by_security_policy"))
                )]
            ))
            return
        }

        if routesByItemID[agentActionID(for: query)] == nil {
            appendAgentAction(query: query, to: &sections, routesByItemID: &routesByItemID)
        }

        let googleID = "web-action:google:\(query.lowercased())"
        sections.append(UniversalSearchSection(
            id: "search-google",
            title: lang("Search in Google"),
            rowHeight: 52,
            showsLeadingSeparator: true,
            items: [UniversalSearchItem(id: googleID, content: .google(query: query))]
        ))
        routesByItemID[googleID] = .google(query: query)
    }

    private func appendAgentAction(
        query: String,
        to sections: inout [UniversalSearchSection],
        routesByItemID: inout [String: UniversalSearchFeatureRoute]
    ) {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let agentID = agentActionID(for: query)
        sections.append(UniversalSearchSection(
            id: "ask-agent",
            title: lang("Ask Agent"),
            // A lone top hit (or Open Website) stays joined to the remaining results.
            showsLeadingSeparator: sections.count > 1,
            items: [UniversalSearchItem(id: agentID, content: .askAgent(query: query))]
        ))
        routesByItemID[agentID] = .agent(query: query)
    }

    private func agentActionID(for query: String) -> String {
        "agent-action:\(query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())"
    }

    private static func resolveLiveResult(
        _ document: SearchDocument,
        context: UniversalSearchContext,
        tokenResolver: TokenResolver,
        tokenBalanceResolver: TokenBalanceResolver
    ) -> UniversalSearchResolvedResult? {
        switch document.kind {
        case .walletAction, .setting:
            resolveAppEntry(document, context: context)
        case .token, .stock:
            resolveToken(
                document,
                context: context,
                tokenResolver: tokenResolver,
                tokenBalanceResolver: tokenBalanceResolver
            )
        case .collectible:
            resolveCollectible(document, context: context)
        case .collection:
            resolveCollection(document, context: context)
        case .application:
            resolveApplication(document)
        case .futuresMarket:
            resolveFuturesMarket(document, context: context)
        case .addonItem:
            UniversalSearchPresentationAddons.addon(for: document)?.resolve(document, context)
        case .wallet:
            if document.signals.traits.contains(.external),
               document.attributeValue(for: WalletCoreSearchAttributeKey.accountID) == nil {
                resolveExternalWallet(document)
            } else {
                resolveWallet(document)
            }
        case .agentChat:
            resolveAgentChat(document)
        case .agentAction:
            resolveAgentSuggestion(document)
        case .site:
            resolveSite(document)
        case .webSearchHistory:
            resolveWebSearchHistory(document)
        default:
            nil
        }
    }

    private static func resolveAgentChat(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        guard let title = document.attributeValue(for: UniversalSearchFeatureAttributeKey.title),
              let subtitle = document.attributeValue(for: UniversalSearchFeatureAttributeKey.subtitle),
              let threadJSON = document.attributeValue(for: UniversalSearchFeatureAttributeKey.agentThread),
              let thread = try? JSONDecoder().decode(
                  ApiAgentV2ThreadSummary.self,
                  from: Data(threadJSON.utf8)
              ),
              document.id == UniversalSearchAgentConversationSource.entityID(threadID: thread.id) else {
            return nil
        }
        return UniversalSearchResolvedResult(
            item: UniversalSearchItem(
                id: document.id.rawValue,
                content: .chat(UniversalSearchChatResult(
                    title: title,
                    subtitle: subtitle,
                    icon: thread.icon?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
                ))
            ),
            route: .agentThread(thread)
        )
    }

    private static func resolveAppEntry(
        _ document: SearchDocument,
        context: UniversalSearchContext
    ) -> UniversalSearchResolvedResult? {
        guard let accountID = context.scopeID,
              accountID == AccountStore.accountId,
              let account = AccountStore.accountsById[accountID],
              let entry = UniversalSearchAppEntries.available(in: .current(account: account))
                .first(where: { $0.id == document.id.rawValue }),
              let image = UniversalSearchAppEntryIcon.image(for: entry) else { return nil }
        return UniversalSearchResolvedResult(
            item: UniversalSearchItem(
                id: entry.id,
                content: .shortcut(UniversalSearchShortcutResult(
                    icon: UniversalSearchIcon(.init(image: image, shape: .square)),
                    title: lang(entry.titleKey),
                    subtitle: entry.subtitleKey.map { lang($0) }
                ))
            ),
            route: entry.route
        )
    }

    private static func resolveAgentSuggestion(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        if document.id == UniversalSearchAgentSuggestionSource.supportID {
            return UniversalSearchResolvedResult(
                item: UniversalSearchItem(
                    id: document.id.rawValue,
                    content: .prompt(.init(text: lang("$agent_support_contact")))
                ),
                route: .agentSupport
            )
        }
        guard let title = document.attributeValue(for: UniversalSearchFeatureAttributeKey.title),
              let prompt = document.attributeValue(for: UniversalSearchFeatureAttributeKey.query),
              let hintID = document.attributeValue(for: UniversalSearchFeatureAttributeKey.agentHintID),
              let catalogVersion = document.attributeValue(for: UniversalSearchFeatureAttributeKey.agentHintCatalogVersion) else {
            return nil
        }
        return UniversalSearchResolvedResult(
            item: UniversalSearchItem(
                id: document.id.rawValue,
                content: .prompt(UniversalSearchPrompt(text: title))
            ),
            route: .agent(query: prompt, entryPoint: .emptyState(hintId: hintID, catalogVersion: catalogVersion))
        )
    }

    private static func resolveSite(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        guard let title = document.attributeValue(for: UniversalSearchFeatureAttributeKey.title),
              let urlString = document.attributeValue(for: WalletCoreSearchAttributeKey.url),
              let url = URL(string: urlString) else {
            return nil
        }
        let host = url.host(percentEncoded: false) ?? url.host ?? urlString
        let subtitle = historySubtitle(
            prefix: host,
            dateString: document.attributeValue(for: UniversalSearchFeatureAttributeKey.updatedAt)
        )
        return UniversalSearchResolvedResult(
            item: UniversalSearchItem(
                id: document.id.rawValue,
                content: .site(UniversalSearchSiteResult(title: title, subtitle: subtitle))
            ),
            route: .website(url: url, title: title)
        )
    }

    private static func resolveWebSearchHistory(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        guard let query = document.attributeValue(for: UniversalSearchFeatureAttributeKey.query) else {
            return nil
        }
        return UniversalSearchResolvedResult(
            item: UniversalSearchItem(
                id: document.id.rawValue,
                content: .recentSearch(UniversalSearchHistoryResult(
                    title: query,
                    subtitle: historySubtitle(
                        prefix: lang("Google"),
                        dateString: document.attributeValue(
                            for: UniversalSearchFeatureAttributeKey.updatedAt
                        )
                    )
                ))
            ),
            route: .google(query: query)
        )
    }

    private static func historySubtitle(prefix: String, dateString: String?) -> String {
        guard let dateString,
              let date = ISO8601DateFormatter().date(from: dateString) else {
            return prefix
        }
        let formatter = RelativeDateTimeFormatter()
        formatter.dateTimeStyle = .named
        formatter.unitsStyle = .full
        return "\(prefix) · \(formatter.localizedString(for: date, relativeTo: Date()))"
    }

    private static func resolveToken(
        _ document: SearchDocument,
        context: UniversalSearchContext,
        tokenResolver: TokenResolver,
        tokenBalanceResolver: TokenBalanceResolver
    ) -> UniversalSearchResolvedResult? {
        guard let accountID = context.scopeID,
              let tokenId = document.attributeValue(for: WalletCoreSearchAttributeKey.tokenId),
              let token = tokenResolver(accountID, tokenId) else {
            return nil
        }

        let balance = tokenBalanceResolver(accountID, tokenId)
        let price = token.price.map {
            BaseCurrencyAmount.fromDouble($0, TokenStore.baseCurrency)
                .formatted(.baseCurrencyEquivalent, roundHalfUp: true)
        } ?? " "
        let amount = balance.map {
            TokenAmount($0.balance, token).formatted(.defaultAdaptive, roundHalfUp: false)
        } ?? token.symbol
        let balanceValue = balance?.toBaseCurrency.map {
            BaseCurrencyAmount.fromDouble($0, TokenStore.baseCurrency)
                .formatted(.baseCurrencyEquivalent, roundHalfUp: true)
        }
        let icon = UniversalSearchIcon { iconView in
            iconView.config(
                with: token,
                isStaking: false,
                isWalletView: false,
                stakingAccessory: nil,
                shouldShowChain: !token.isNative
            )
        }
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .token(UniversalSearchTokenResult(
                icon: icon,
                title: token.displayName(strippingLabelWhenShown: true),
                badge: token.label?.nilIfEmpty,
                badgeStyle: token.isRwaStock ? .stock : .regular,
                price: price,
                amount: amount,
                isAmountSensitive: balance != nil,
                balanceValue: balanceValue
            ))
        )
        return UniversalSearchResolvedResult(
            item: item,
            route: .token(accountID: accountID, token: token)
        )
    }

    private static let tokensSectionID = "tokens"

    private static func resolveFuturesMarket(
        _ document: SearchDocument,
        context: UniversalSearchContext
    ) -> UniversalSearchResolvedResult? {
        guard let accountID = context.scopeID,
              let account = AccountStore.accountsById[accountID],
              PerpsAvailability.canRead(account),
              let assetID = document.attributeValue(for: WalletCoreSearchAttributeKey.futuresAssetID),
              let asset = PerpsStore.shared.asset(id: assetID) else {
            return nil
        }

        let token = PerpsFormatting.token(asset)
        let position = PerpsStore.shared.snapshots[accountID]?.positions.first { $0.assetId == assetID }
        let icon = UniversalSearchIcon { iconView in
            iconView.config(
                with: token,
                isStaking: false,
                isWalletView: false,
                stakingAccessory: nil,
                shouldShowChain: false
            )
        }
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .token(UniversalSearchTokenResult(
                icon: icon,
                title: token.displayName(strippingLabelWhenShown: true),
                badge: token.isRwaStock ? token.label : nil,
                price: PerpsFormatting.money(asset.context.markPx),
                amount: position.map {
                    "\(lang($0.side == .long ? "Long" : "Short")) \($0.raw.leverage.value)x"
                } ?? asset.symbol,
                balanceValue: position.map { PerpsFormatting.roundedMoney($0.equity) }
            ))
        )
        return UniversalSearchResolvedResult(
            item: item,
            route: .futuresMarket(accountID: accountID, assetID: assetID)
        )
    }

    private static func resolveCollectible(
        _ document: SearchDocument,
        context: UniversalSearchContext
    ) -> UniversalSearchResolvedResult? {
        guard let accountID = document.attributeValue(
            for: WalletCoreSearchAttributeKey.accountID
        ) ?? context.scopeID,
              document.id.rawValue.hasPrefix("collectible:"),
              let displayNft = NftStore.getNft(
                  accountId: accountID,
                  nftId: String(document.id.rawValue.dropFirst("collectible:".count))
              ),
              !displayNft.shouldHide,
              let chainValue = document.attributeValue(for: WalletCoreSearchAttributeKey.chain),
              let chain = ApiChain(rawValue: chainValue),
              let address = document.attributeValue(for: WalletCoreSearchAttributeKey.address),
              displayNft.nft.chain == chain,
              displayNft.nft.address == address else {
            return nil
        }
        let nft = displayNft.nft

        let title = nft.name?.nilIfEmpty ?? lang("NFT")
        let imageURL = document.attributeValue(for: WalletCoreSearchAttributeKey.iconURL)
            .flatMap(URL.init(string:))
        let icon = remoteIcon(url: imageURL, title: title, shape: .roundedSquare)
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .collectible(UniversalSearchCollectibleResult(
                icon: icon,
                title: title,
                subtitle: lang("NFT")
            ))
        )
        return UniversalSearchResolvedResult(
            item: item,
            route: .collectible(accountID: accountID, nft: nft)
        )
    }

    private static func resolveCollection(
        _ document: SearchDocument,
        context: UniversalSearchContext
    ) -> UniversalSearchResolvedResult? {
        guard let accountID = document.attributeValue(
            for: WalletCoreSearchAttributeKey.accountID
        ) ?? context.scopeID,
              let chainValue = document.attributeValue(for: WalletCoreSearchAttributeKey.chain),
              let chain = ApiChain(rawValue: chainValue),
              let address = document.attributeValue(for: WalletCoreSearchAttributeKey.address),
              let title = document.fieldValue(for: .title) else {
            return nil
        }

        let collection = NftCollection(chain: chain, address: address, name: title)
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .collection(UniversalSearchCollectionResult(
                title: title,
                subtitle: lang("Collection")
            ))
        )
        return UniversalSearchResolvedResult(
            item: item,
            route: .collection(accountID: accountID, collection: collection)
        )
    }

    private static func resolveApplication(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        guard let title = document.fieldValue(for: .title),
              let urlString = document.attributeValue(for: WalletCoreSearchAttributeKey.url),
              let url = URL(string: urlString) else {
            return nil
        }

        let imageURL = document.attributeValue(for: WalletCoreSearchAttributeKey.iconURL)
        let host = url.host(percentEncoded: false) ?? url.host ?? urlString
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .app(UniversalSearchAppResult(
                icon: UniversalSearchIcon { iconView in
                    iconView.config(withDappIconURL: imageURL)
                },
                title: title,
                subtitle: host,
                showsTelegramBadge: host.hasSuffix(".t.me") || host == "t.me",
                actionTitle: lang("Open")
            ))
        )
        return UniversalSearchResolvedResult(
            item: item,
            route: .application(
                url: url,
                title: title,
                opensExternally: document.attributeValue(
                    for: WalletCoreSearchAttributeKey.opensExternally
                ) == "true"
            )
        )
    }

    private static func resolveWallet(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        guard let accountID = document.attributeValue(for: WalletCoreSearchAttributeKey.accountID),
              let account = AccountStore.accountsById[accountID] else {
            return nil
        }

        let balance = BalanceDataStore.balanceTotals(accountId: accountID)?
            .totalBalance
            .formatted(.baseCurrencyEquivalent, roundHalfUp: true)
        let subtitle = balance
            ?? account.orderedChains.first?.1.domain?.nilIfEmpty
            ?? formatStartEndAddress(account.firstAddress)
        let icon = UniversalSearchIcon { iconView in
            iconView.config(with: account)
        }
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .wallet(UniversalSearchWalletResult(
                icon: icon,
                title: account.displayName,
                subtitle: subtitle,
                isSubtitleSensitive: balance != nil
            ))
        )
        let route: UniversalSearchFeatureRoute
        if account.isTemporaryView {
            route = .externalWallet(
                network: account.network,
                addressOrDomainByChain: Dictionary(
                    uniqueKeysWithValues: account.orderedChains.map { chain, info in
                        (chain.rawValue, info.preferredCopyString(for: chain))
                    }
                )
            )
        } else {
            route = .wallet(account)
        }
        return UniversalSearchResolvedResult(item: item, route: route)
    }

    private static func resolveExternalWallet(
        _ document: SearchDocument
    ) -> UniversalSearchResolvedResult? {
        guard let networkValue = document.attributeValue(
                  for: WalletCoreSearchAttributeKey.network
              ),
              let network = ApiNetwork(rawValue: networkValue),
              let chainValue = document.attributeValue(
                  for: WalletCoreSearchAttributeKey.chain
              ),
              let chain = ApiChain(rawValue: chainValue),
              let input = document.attributeValue(
                  for: WalletCoreSearchAttributeKey.inputAddressOrDomain
              ),
              let address = document.attributeValue(
                  for: WalletCoreSearchAttributeKey.address
              ) else {
            return nil
        }

        let addressName = document.attributeValue(
            for: WalletCoreSearchAttributeKey.addressName
        )?.nilIfEmpty
        let domain = document.attributeValue(
            for: WalletCoreSearchAttributeKey.domain
        )?.nilIfEmpty
        let title = addressName ?? domain ?? formatStartEndAddress(address)
        let subtitle: String
        if addressName != nil, let domain {
            subtitle = "\(domain) • \(formatStartEndAddress(address))"
        } else if addressName != nil || domain != nil {
            subtitle = formatStartEndAddress(address)
        } else {
            subtitle = chain.title
        }

        let icon: UniversalSearchIcon
        if let addressName {
            let placeholder = MAccount(
                id: document.id.rawValue,
                title: addressName,
                type: .view,
                byChain: [chain: AccountChain(address: address)],
                isTemporary: true
            )
            icon = UniversalSearchIcon { iconView in
                iconView.config(with: placeholder)
            }
        } else {
            icon = UniversalSearchIcon(UniversalSearchIconConfiguration(
                image: chain.image,
                shape: .roundedSquare
            ))
        }
        let item = UniversalSearchItem(
            id: document.id.rawValue,
            content: .wallet(UniversalSearchWalletResult(
                icon: icon,
                title: title,
                subtitle: subtitle
            ))
        )
        return UniversalSearchResolvedResult(
            item: item,
            route: .externalWallet(
                network: network,
                addressOrDomainByChain: externalWalletInputs(
                    input: input,
                    displayChain: chain
                )
            )
        )
    }

    private static func externalWalletInputs(
        input: String,
        displayChain: ApiChain
    ) -> [String: String] {
        let chains = displayChain.isEvm && displayChain.isValidAddress(input)
            ? ApiChain.evmChains.filter { $0.isValidAddress(input) }
            : [displayChain]
        return Dictionary(uniqueKeysWithValues: chains.map { ($0.rawValue, input) })
    }

    private static func remoteIcon(
        url: URL?,
        title: String,
        shape: UniversalSearchIconConfiguration.Shape
    ) -> UniversalSearchIcon {
        let initials = title.trimmingCharacters(in: .whitespacesAndNewlines)
            .prefix(1)
            .uppercased()
        return UniversalSearchIcon { iconView in
            iconView.config(
                withRemoteImageURL: url,
                placeholder: UniversalSearchIconConfiguration(
                    initials: initials,
                    backgroundColor: AirTintColor.withAlphaComponent(0.65),
                    shape: shape,
                    initialsFont: UIFont.roundedNative(ofSize: 10, weight: .bold)
                )
            )
        }
    }
}

private extension SearchDocument {
    func fieldValue(for kind: SearchFieldKind) -> String? {
        fields.first { $0.kind == kind }?.value
    }
}
