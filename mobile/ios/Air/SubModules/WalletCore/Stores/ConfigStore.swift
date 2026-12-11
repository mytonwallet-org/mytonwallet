//
//  ConfigStore.swift
//  MyWalletAir
//
//  Created by Sina on 11/6/24.
//

import Foundation
import WalletContext

private let log = Log("ConfigStore")
private let configCacheKey = "cache.updateConfig"
private let isTransportEnabledOverrideKey = "debug_isTransportEnabled"

public class ConfigStore: @unchecked Sendable { // todo: use UnfairLock intead of queue for thread safety

    public static let shared = ConfigStore()
    public static let futuresAvailabilityDidChange = Notification.Name("ConfigStore.futuresAvailabilityDidChange")
    public static let addonFlagsDidChange = Notification.Name("ConfigStore.addonFlagsDidChange")

    private init() {
        _config = Self.loadCachedConfig()
        _isTransportEnabledOverride = UserDefaults.standard.object(forKey: isTransportEnabledOverrideKey) as? Bool
    }

    private let queue = DispatchQueue(label: "io.mywallet.app.config_store", attributes: .concurrent)

    private var _config: ApiUpdate.UpdateConfig? = nil
    private var _isLimitedOverride: Bool?
    private var _seasonalThemeOverride: ApiUpdate.UpdateConfig.SeasonalTheme?
    private var _perpsRegionAccessOverride: PerpsRegionAccess?
    private var _isTransportEnabledOverride: Bool?

    private func applyOverrides(on config: ApiUpdate.UpdateConfig?) -> ApiUpdate.UpdateConfig? {
        guard var config else { return nil }
        if let isLimitedOverride = _isLimitedOverride {
            config.isLimited = isLimitedOverride
            config.isSwapAndOnRampLimited = isLimitedOverride
            config.restrictedFeatures = isLimitedOverride ? RestrictedFeature.allCases.map(\.rawValue) : []
        }
        if let seasonalThemeOverride = _seasonalThemeOverride {
            config.seasonalTheme = seasonalThemeOverride
        }
        if let perpsRegionAccessOverride = _perpsRegionAccessOverride {
            config.perpsRegionAccess = perpsRegionAccessOverride
        }
        return config
    }

    public internal(set) var config: ApiUpdate.UpdateConfig? {
        get {
            return queue.sync { applyOverrides(on: _config) }
        }
        set {
            queue.async(flags: .barrier) {
                self.setConfig(newValue)
                if let newValue {
                    Self.saveCachedConfig(newValue)
                    self.handleConfig(newValue)
                } else {
                    Self.removeCachedConfig()
                    WalletCoreData.notify(event: .configChanged)
                }
            }
        }
    }

    public var seasonalThemeOverride: ApiUpdate.UpdateConfig.SeasonalTheme? {
        get {
            queue.sync { _seasonalThemeOverride }
        }
        set {
            queue.async(flags: .barrier) {
                self._seasonalThemeOverride = newValue
                WalletCoreData.notify(event: .configChanged)
            }
        }
    }

    /// Shows a region's Futures limits anywhere. The backend still answers by the real region.
    public var perpsRegionAccessOverride: PerpsRegionAccess? {
        get {
            queue.sync { _perpsRegionAccessOverride }
        }
        set {
            queue.async(flags: .barrier) {
                self._perpsRegionAccessOverride = newValue
                WalletCoreData.notify(event: .configChanged)
            }
        }
    }

    public var perpsRegionAccess: PerpsRegionAccess {
        config?.perpsRegionAccess ?? .available
    }

    /// What the developer chose for the source of the account data. It is kept across launches, and the backend
    /// config no longer decides once it is set.
    public var isTransportEnabledOverride: Bool? {
        get {
            queue.sync { _isTransportEnabledOverride }
        }
        set {
            queue.async(flags: .barrier) {
                self._isTransportEnabledOverride = newValue
                if let newValue {
                    UserDefaults.standard.set(newValue, forKey: isTransportEnabledOverrideKey)
                } else {
                    UserDefaults.standard.removeObject(forKey: isTransportEnabledOverrideKey)
                }
                WalletCoreData.notify(event: .configChanged)
            }
        }
    }

    /// Whether the account data comes through the backend transport rather than the direct requests of the wallet:
    /// what the developer chose, else what the backend config said last, which is off until a config turns it on. A
    /// config without the field (a backend that predates it, or one rolled back to such) turns it off, and is kept as
    /// any other. The app tells the SDK when it starts and with every config, so the SDK starts with what the config
    /// said the last time.
    public var isTransportEnabled: Bool {
        queue.sync { resolveIsTransportEnabled(config: _config) }
    }

    private func resolveIsTransportEnabled(config: ApiUpdate.UpdateConfig?) -> Bool {
        _isTransportEnabledOverride ?? config?.isTransportEnabled ?? false
    }

    public var isLimitedOverride: Bool? {
        get {
            queue.sync { _isLimitedOverride }
        }
        set {
            queue.async(flags: .barrier) {
                self._isLimitedOverride = newValue
                WalletCoreData.notify(event: .configChanged)
            }
        }
    }

    public func isRestricted(_ feature: RestrictedFeature) -> Bool {
        Self.isRestricted(feature, in: config)
    }

    /// The swap entry stays while any kind of swap is open: the backend refuses the closed kinds per route.
    public var shouldRestrictSwaps: Bool {
        let config = config
        return [.dexSwap, .crossChainSwap, .cexSwap].allSatisfy { Self.isRestricted($0, in: config) }
    }
    public var shouldRestrictOnRamp: Bool {
        let config = config
        return [.cardOnRamp, .rubOnRamp].allSatisfy { Self.isRestricted($0, in: config) }
    }
    public var shouldRestrictBuyNfts: Bool { isRestricted(.nftPurchase) }
    public var shouldRestrictSites: Bool { isRestricted(.exploreSites) }
    public var shouldRestrictSell: Bool { isRestricted(.offRamp) }

    private static func isRestricted(_ feature: RestrictedFeature, in config: ApiUpdate.UpdateConfig?) -> Bool {
        guard let config else { return false }
        if let restrictedFeatures = config.restrictedFeatures {
            return restrictedFeatures.contains(feature.rawValue)
        }
        // A backend that sends no list is described by its two older flags.
        switch feature {
        case .dexSwap, .crossChainSwap, .cexSwap, .cardOnRamp, .rubOnRamp:
            return (config.isSwapAndOnRampLimited ?? config.isLimited) == true
        case .offRamp, .nftPurchase, .exploreSites:
            return config.isLimited == true
        }
    }

    private func setConfig(_ value: ApiUpdate.UpdateConfig?) {
        let wasEnabled = _config?.isFuturesEnabled == true
        let oldAddonFlags = _config?.addonFlags ?? [:]
        _config = value
        if wasEnabled != (value?.isFuturesEnabled == true) {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: Self.futuresAvailabilityDidChange, object: nil)
            }
        }
        // Unknown and off differ too: an add-on shows cached data until a config turns it off
        if oldAddonFlags != value?.addonFlags ?? [:] {
            DispatchQueue.main.async {
                NotificationCenter.default.post(name: Self.addonFlagsDidChange, object: nil)
            }
            // An add-on names activity rows only while it's on
            WalletCoreData.notify(event: .activityTitlesChanged)
        }
    }

    private func handleConfig(_ config: ApiUpdate.UpdateConfig) {
        WalletCoreData.notify(event: .configChanged)

        // Sent with every config and not only when it changes: an SDK that restarted since holds the value it was
        // started with, and the call does nothing in an SDK that holds this one
        let isTransportEnabled = resolveIsTransportEnabled(config: config)
        Task {
            try? await Api.setIsTransportEnabled(isTransportEnabled)
        }
    }

    public func clean() {
        queue.async(flags: .barrier) {
            self.setConfig(nil)
            self._isLimitedOverride = nil
            self._seasonalThemeOverride = nil
            self._perpsRegionAccessOverride = nil
            Self.removeCachedConfig()
        }
    }

    private static func loadCachedConfig() -> ApiUpdate.UpdateConfig? {
        guard let data = UserDefaults.standard.data(forKey: configCacheKey) else {
            return nil
        }
        do {
            return try JSONDecoder().decode(ApiUpdate.UpdateConfig.self, from: data)
        } catch {
            log.error("Failed to decode cached updateConfig: \(error, .public)")
            removeCachedConfig()
            return nil
        }
    }

    /// Server-controlled allowlists, region limits and protocol routing stay live-only so cached config cannot restore
    /// withdrawn behavior
    static func cacheableConfig(_ config: ApiUpdate.UpdateConfig) -> ApiUpdate.UpdateConfig {
        var cacheable = config
        cacheable.isFuturesEnabled = nil
        cacheable.addonFlags = [:]
        cacheable.allowedOnOffRampCurrencies = nil
        cacheable.perpsRegionAccess = nil
        return cacheable
    }

    private static func saveCachedConfig(_ config: ApiUpdate.UpdateConfig) {
        do {
            let data = try JSONEncoder().encode(cacheableConfig(config))
            UserDefaults.standard.set(data, forKey: configCacheKey)
        } catch {
            log.error("Failed to encode updateConfig cache: \(error, .public)")
        }
    }

    private static func removeCachedConfig() {
        UserDefaults.standard.removeObject(forKey: configCacheKey)
    }
}
