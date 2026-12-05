import Dependencies
import Foundation
import Perception
import UIKit
import WalletContext

private let SYSTEM_UPDATE_NOTICE_ID = "system-security-update-v1"
private let SYSTEM_UPDATE_DISMISSED_KEY = "systemUpdate.dismissedNoticeId"
// Security baselines and Apple advisories are documented in `docs/technical/platforms/ios.md`
private let SYSTEM_SECURITY_BASELINES: [SystemUpdateNotice.Platform: [Int: (Int, Int, Int)]] = [
    .ios: [16: (16, 7, 15), 17: (18, 7, 7), 18: (18, 7, 7)],
    .ipados: [16: (16, 7, 15), 17: (17, 7, 10), 18: (18, 7, 7)],
    .macos: [13: (13, 7, 8), 14: (14, 7, 8), 15: (15, 6, 1)],
]

@MainActor @Perceptible
public final class SystemUpdateNotice: Sendable {
    public enum Platform: String, Sendable {
        case ios = "iOS"
        case ipados = "iPadOS"
        case macos = "macOS"

        @MainActor public static var current: Self {
            let process = ProcessInfo.processInfo
            if process.isiOSAppOnMac || process.isMacCatalystApp { return .macos }
            return UIDevice.current.userInterfaceIdiom == .pad ? .ipados : .ios
        }
    }

    // UserDefaults is thread-safe; construction can occur outside the main actor
    nonisolated(unsafe) private let defaults: UserDefaults
    private let version: OperatingSystemVersion
    private var isDismissed: Bool
    private let platformOverride: Platform?

    private var platform: Platform { platformOverride ?? .current }

    public nonisolated init(version: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion, platform: Platform? = nil, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        self.version = version
        platformOverride = platform
        _isDismissed = defaults.string(forKey: SYSTEM_UPDATE_DISMISSED_KEY) == SYSTEM_UPDATE_NOTICE_ID
    }

    public var promotion: ApiPromotion? {
        let platform = self.platform
        guard !isDismissed,
              let baseline = SYSTEM_SECURITY_BASELINES[platform]?[version.majorVersion],
              (version.majorVersion, version.minorVersion, version.patchVersion) < baseline else { return nil }
        return ApiPromotion(id: SYSTEM_UPDATE_NOTICE_ID, infoBanner: .init(
            title: L10n.systemUpdateBannerTitle(os: platform.rawValue),
            description: lang("$system_update_banner_description"),
            actionButton: .init(title: "Learn more", onClickAction: .openSystemUpdate)
        ))
    }

    func dismiss() {
        isDismissed = true
        defaults.set(SYSTEM_UPDATE_NOTICE_ID, forKey: SYSTEM_UPDATE_DISMISSED_KEY)
    }
}

extension SystemUpdateNotice: DependencyKey {
    public nonisolated static let liveValue = SystemUpdateNotice()
    public nonisolated static let testValue = SystemUpdateNotice(version: .init(majorVersion: 18, minorVersion: 7, patchVersion: 7), platform: .ios)
}

public extension DependencyValues {
    var systemUpdateNotice: SystemUpdateNotice {
        get { self[SystemUpdateNotice.self] }
        set { self[SystemUpdateNotice.self] = newValue }
    }
}
