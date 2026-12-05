//
//  MAssetsAndActivityData.swift
//  WalletCore
//
//  Created by Sina on 7/5/24.
//

import OrderedCollections
import WalletContext

public enum MChainDisplayMode: String, Equatable, Hashable, Codable, Sendable {
    case value
    case manual
}

public struct MChainDisplayConfiguration: Equatable, Hashable, Codable, Sendable {
    public private(set) var displayMode: MChainDisplayMode
    public private(set) var hiddenChains: [ApiChain]
    public private(set) var shownChains: [ApiChain]
    public private(set) var manualOrder: [ApiChain]

    public init(
        displayMode: MChainDisplayMode = .value,
        hiddenChains: [ApiChain] = [],
        shownChains: [ApiChain] = [],
        manualOrder: [ApiChain] = []
    ) {
        self.displayMode = displayMode
        self.hiddenChains = Self.unique(hiddenChains)
        let hiddenChains = Set(self.hiddenChains)
        self.shownChains = Self.unique(shownChains).filter { !hiddenChains.contains($0) }
        self.manualOrder = Self.unique(manualOrder)
    }

    public var isDefault: Bool {
        displayMode == .value && hiddenChains.isEmpty && shownChains.isEmpty && manualOrder.isEmpty
    }

    public mutating func setDisplayMode(_ displayMode: MChainDisplayMode, capturing order: [ApiChain]? = nil) {
        self.displayMode = displayMode
        if displayMode == .manual, let order {
            manualOrder = Self.unique(order)
        }
    }

    public func isVisible(_ chain: ApiChain, automaticallyVisibleChains: Set<ApiChain>) -> Bool {
        if hiddenChains.contains(chain) {
            return false
        } else if shownChains.contains(chain) {
            return true
        } else {
            return automaticallyVisibleChains.contains(chain)
        }
    }

    public mutating func setVisible(
        _ chain: ApiChain,
        isVisible: Bool,
        automaticallyVisible: Bool
    ) {
        hiddenChains.removeAll { $0 == chain }
        shownChains.removeAll { $0 == chain }
        if !isVisible {
            manualOrder.removeAll { $0 == chain }
        }

        guard isVisible != automaticallyVisible else { return }
        if isVisible {
            shownChains.append(chain)
        } else {
            hiddenChains.append(chain)
        }
    }

    public mutating func setManualOrder(
        _ manualOrder: [ApiChain],
        automaticallyVisibleChains: Set<ApiChain>
    ) {
        self.manualOrder = Self.unique(manualOrder).filter { chain in
            isVisible(chain, automaticallyVisibleChains: automaticallyVisibleChains)
        }
    }

    public func orderedChains(
        defaultOrder: [ApiChain],
        valueOrder: [ApiChain],
        automaticallyVisibleChains: Set<ApiChain>
    ) -> [ApiChain] {
        let defaultOrder = Self.unique(defaultOrder)
        let availableChains = Set(defaultOrder)

        if displayMode == .value {
            let availableValueOrder = Self.unique(valueOrder).filter { availableChains.contains($0) }
            let valueOrderedChains = Set(availableValueOrder)
            let orderedChains = availableValueOrder + defaultOrder.filter { !valueOrderedChains.contains($0) }
            return Self.groupingVisibleFirst(
                orderedChains,
                isVisible: automaticallyVisibleChains.contains
            )
        }

        let visibleChains = normalizedManualOrder(
            defaultOrder: defaultOrder,
            automaticallyVisibleChains: automaticallyVisibleChains
        )
        let visibleChainSet = Set(visibleChains)
        let availableValueOrder = Self.unique(valueOrder).filter { availableChains.contains($0) }
        let valueOrderedChains = Set(availableValueOrder)
        let completeValueOrder = availableValueOrder + defaultOrder.filter { !valueOrderedChains.contains($0) }
        return visibleChains + completeValueOrder.filter { !visibleChainSet.contains($0) }
    }

    public func normalizedManualOrder(
        defaultOrder: [ApiChain],
        automaticallyVisibleChains: Set<ApiChain>
    ) -> [ApiChain] {
        let defaultOrder = Self.unique(defaultOrder)
        let availableChains = Set(defaultOrder)
        let availableManualOrder = manualOrder.filter {
            availableChains.contains($0)
                && isVisible($0, automaticallyVisibleChains: automaticallyVisibleChains)
        }
        let manuallyOrderedChains = Set(availableManualOrder)
        return availableManualOrder + defaultOrder.filter { chain in
            !manuallyOrderedChains.contains(chain)
                && isVisible(chain, automaticallyVisibleChains: automaticallyVisibleChains)
        }
    }

    public func visibleChains(
        defaultOrder: [ApiChain],
        valueOrder: [ApiChain],
        automaticallyVisibleChains: Set<ApiChain>,
        including requiredChain: ApiChain? = nil
    ) -> [ApiChain] {
        let orderedChains = orderedChains(
            defaultOrder: defaultOrder,
            valueOrder: valueOrder,
            automaticallyVisibleChains: automaticallyVisibleChains
        )
        let visibleChains = orderedChains.filter { chain in
            chain == requiredChain
                || (displayMode == .value
                    ? automaticallyVisibleChains.contains(chain)
                    : isVisible(chain, automaticallyVisibleChains: automaticallyVisibleChains))
        }
        guard visibleChains.isEmpty else { return visibleChains }
        let fallbackChain = displayMode == .value
            ? orderedChains.first
            : defaultOrder.first { !hiddenChains.contains($0) } ?? defaultOrder.first
        return fallbackChain.map { [$0] } ?? []
    }

    static func automaticallyVisibleChains(
        defaultOrder: [ApiChain],
        visibleTokenBalances: [MTokenBalance],
        isGramWallet: Bool
    ) -> Set<ApiChain> {
        let tokensByTokenId = TokenStore.tokens
        let chainsWithBalance = visibleTokenBalances.reduce(into: Set<ApiChain>()) { chains, token in
            guard token.balance > 0, let chain = tokensByTokenId[token.tokenId]?.chain else { return }
            chains.insert(chain)
        }.intersection(defaultOrder)

        return automaticallyVisibleChains(
            defaultOrder: defaultOrder,
            chainsWithBalance: chainsWithBalance,
            hasTokenBalance: !chainsWithBalance.isEmpty,
            isGramWallet: isGramWallet
        )
    }

    public static func automaticallyVisibleChains(
        defaultOrder: [ApiChain],
        chainsWithBalance: Set<ApiChain>,
        hasTokenBalance: Bool,
        isGramWallet: Bool
    ) -> Set<ApiChain> {
        let defaultOrder = Self.unique(defaultOrder)
        if !hasTokenBalance {
            return isGramWallet ? Set(defaultOrder.filter { $0 == .ton }) : Set(defaultOrder)
        }

        let availableChainsWithBalance = chainsWithBalance.intersection(defaultOrder)
        return availableChainsWithBalance.isEmpty
            ? Set(defaultOrder.prefix(1))
            : availableChainsWithBalance
    }

    private static func unique(_ chains: [ApiChain]) -> [ApiChain] {
        Array(OrderedSet(chains))
    }

    private static func groupingVisibleFirst(
        _ chains: [ApiChain],
        isVisible: (ApiChain) -> Bool
    ) -> [ApiChain] {
        chains.filter(isVisible) + chains.filter { !isVisible($0) }
    }

    private enum CodingKeys: String, CodingKey {
        case displayMode
        case hiddenChains
        case shownChains
        case manualOrder
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let hiddenChains = try container.decodeIfPresent([ApiChain].self, forKey: .hiddenChains) ?? []
        let shownChains = try container.decodeIfPresent([ApiChain].self, forKey: .shownChains) ?? []
        let manualOrder = try container.decodeIfPresent([ApiChain].self, forKey: .manualOrder) ?? []
        let displayMode = try container.decodeIfPresent(MChainDisplayMode.self, forKey: .displayMode)
            ?? ((hiddenChains.isEmpty && shownChains.isEmpty && manualOrder.isEmpty) ? .value : .manual)
        self.init(
            displayMode: displayMode,
            hiddenChains: hiddenChains,
            shownChains: shownChains,
            manualOrder: manualOrder
        )
    }
}

public struct MAssetsAndActivityData: Equatable, Sendable {
    public static var empty: Self { MAssetsAndActivityData(dictionary: nil) }

    /// These tokens will be visible even if they are no cost tokens! Because user checked them manually!
    // public private(set) var alwaysShownItemIds: Set<String>

    /// Hidden tokens won't be shown in Home-Page wallet tokens
    private var alwaysHiddenItemIds: Set<String>

    /// AddedTokens show tokens will be shown even if user don't have them!
    public private(set) var importedTokenIds: Set<String>

    /// Pinned tokens are shown at the top of  screen. Most recently pinned token is in the end of this Set.
    private var pinnedItemIds: OrderedSet<String> { _pinnedItemIds ?? [] }
    private var _pinnedItemIds: OrderedSet<String>?

    public private(set) var chainDisplayConfiguration: MChainDisplayConfiguration?

    init(dictionary: [String: Any]?) {
        if let dictionary {
            // alwaysShownItemIds = Set(dictionary["alwaysShownItemIds"] as? [String] ?? [])
            alwaysHiddenItemIds = Set((dictionary["alwaysHiddenItemIds"] ?? dictionary["alwaysHiddenSlugs"]) as? [String] ?? [])
            importedTokenIds = Set((dictionary["importedTokenIds"] ?? dictionary["importedSlugs"]) as? [String] ?? [])
            _pinnedItemIds = ((dictionary["pinnedItemIds"] ?? dictionary["pinnedSlugs"]) as? [String]).map { OrderedSet($0) }
            chainDisplayConfiguration = dictionary["chainDisplayConfiguration"] as? MChainDisplayConfiguration
        } else {
            // alwaysShownItemIds = []
            alwaysHiddenItemIds = []
            importedTokenIds = []
            _pinnedItemIds = nil
            chainDisplayConfiguration = nil
        }
    }

    var toDictionary: [String: Any] {
        var dict: [String: Any] = [
            // "alwaysShownItemIds": Array(alwaysShownItemIds),
            "alwaysHiddenItemIds": Array(alwaysHiddenItemIds),
            "importedTokenIds": Array(importedTokenIds),
        ]

        if let _pinnedItemIds {
            dict["pinnedItemIds"] = Array(_pinnedItemIds)
        }
        if let chainDisplayConfiguration {
            dict["chainDisplayConfiguration"] = chainDisplayConfiguration
        }

        return dict
    }

    var legacyTokenIds: Set<String> {
        let items = alwaysHiddenItemIds.union(importedTokenIds).union(pinnedItemIds)
        return Set(items.compactMap { item in
            let id = item.hasPrefix("staking-") ? String(item.dropFirst("staking-".count)) : item
            return id.hasPrefix("legacy-address/") ? id : nil
        })
    }

    mutating func resolveLegacyTokenIds(using resolve: (String) -> String?) {
        func resolveItem(_ item: String) -> String { mapTokenPreference(item, using: resolve) }
        alwaysHiddenItemIds = Set(alwaysHiddenItemIds.map(resolveItem))
        importedTokenIds = Set(importedTokenIds.map(resolveItem))
        _pinnedItemIds = _pinnedItemIds.map { OrderedSet($0.map(resolveItem)) }
    }

    // MARK: Hide

    public mutating func saveTokenHidden(tokenId: String, isStaking: Bool, isHidden: Bool) {
        let tokenIdentity = makeTokenIdentity(tokenId: tokenId, isStaked: isStaking)

        if isHidden {
            alwaysHiddenItemIds.insert(tokenIdentity)
            // alwaysShownItemIds.remove(tokenIdentity)
        } else {
            alwaysHiddenItemIds.remove(tokenIdentity)
            // alwaysShownItemIds.insert(tokenIdentity)
        }
    }

    public func isTokenHidden(tokenId: String, isStaking: Bool) -> Bool {
        let tokenIdentity = makeTokenIdentity(tokenId: tokenId, isStaked: isStaking)
        return alwaysHiddenItemIds.contains(tokenIdentity)
    }

    // MARK: Chains

    public var chainDisplayMode: MChainDisplayMode {
        chainDisplayConfiguration?.displayMode ?? .value
    }

    public var hiddenChains: [ApiChain] {
        chainDisplayConfiguration?.hiddenChains ?? []
    }

    public var shownChains: [ApiChain] {
        chainDisplayConfiguration?.shownChains ?? []
    }

    public mutating func saveChainDisplayMode(
        _ displayMode: MChainDisplayMode,
        capturing order: [ApiChain]? = nil
    ) {
        var configuration = chainDisplayConfiguration ?? MChainDisplayConfiguration()
        configuration.setDisplayMode(displayMode, capturing: order)
        chainDisplayConfiguration = configuration.isDefault ? nil : configuration
    }

    public mutating func saveChainVisible(
        _ chain: ApiChain,
        isVisible: Bool,
        automaticallyVisible: Bool
    ) {
        var configuration = chainDisplayConfiguration ?? MChainDisplayConfiguration(displayMode: .manual)
        configuration.setDisplayMode(.manual)
        configuration.setVisible(
            chain,
            isVisible: isVisible,
            automaticallyVisible: automaticallyVisible
        )
        chainDisplayConfiguration = configuration.isDefault ? nil : configuration
    }

    public mutating func saveChainOrder(
        _ manualOrder: [ApiChain],
        automaticallyVisibleChains: Set<ApiChain>
    ) {
        var configuration = chainDisplayConfiguration ?? MChainDisplayConfiguration(displayMode: .manual)
        configuration.setDisplayMode(.manual)
        configuration.setManualOrder(
            manualOrder,
            automaticallyVisibleChains: automaticallyVisibleChains
        )
        chainDisplayConfiguration = configuration.isDefault ? nil : configuration
    }

    public func visibleChains(
        defaultOrder: [ApiChain],
        valueOrder: [ApiChain],
        automaticallyVisibleChains: Set<ApiChain>,
        including requiredChain: ApiChain? = nil
    ) -> [ApiChain] {
        (chainDisplayConfiguration ?? MChainDisplayConfiguration())
            .visibleChains(
                defaultOrder: defaultOrder,
                valueOrder: valueOrder,
                automaticallyVisibleChains: automaticallyVisibleChains,
                including: requiredChain
            )
    }

    // MARK: Pinning

    public mutating func saveTokenPinning(tokenId: String, isStaking: Bool, isPinned: Bool) {
        if _pinnedItemIds == nil { _pinnedItemIds = [] }

        let tokenIdentity = makeTokenIdentity(tokenId: tokenId, isStaked: isStaking)
        if isPinned {
            _pinnedItemIds?.append(tokenIdentity)
        } else {
            _pinnedItemIds?.remove(tokenIdentity)
        }
    }

    public enum PinningInfo {
        case pinned(index: Int)
        case notPinned
    }

    public var hasPinnedTokens: Bool {
        !pinnedItemIds.isEmpty
    }

    public func isTokenPinned(tokenId: String, isStaked: Bool) -> PinningInfo {
        let tokenIdentity = makeTokenIdentity(tokenId: tokenId, isStaked: isStaked)

        return if let index = pinnedItemIds.firstIndex(of: tokenIdentity) {
            .pinned(index: index)
        } else {
            .notPinned
        }
    }

    private func makeTokenIdentity(tokenId: String, isStaked: Bool) -> String {
        isStaked ? "staking-" + tokenId : tokenId
    }

    // MARK: Imported tokens

    public mutating func saveImportedToken(tokenId: String) {
        importedTokenIds.insert(tokenId)
    }

    public mutating func removeImportedToken(tokenId: String) {
        importedTokenIds.remove(tokenId)
    }
}
