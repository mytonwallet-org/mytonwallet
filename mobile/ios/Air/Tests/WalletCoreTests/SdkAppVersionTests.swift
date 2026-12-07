import Foundation
import Testing
import WalletCoreTypes

@Suite("SDK app version")
struct SdkAppVersionTests {
    @Test
    func `extensions report the stored SDK version and never a placeholder`() throws {
        let suite = "SdkAppVersionTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        #expect(SdkAppVersion.current(defaults: defaults) == nil)
        SdkAppVersion.save("undefined", defaults: defaults)
        SdkAppVersion.save("", defaults: defaults)
        #expect(SdkAppVersion.current(defaults: defaults) == nil)
        SdkAppVersion.save("26.12.0", defaults: defaults)
        #expect(SdkAppVersion.current(defaults: defaults) == "26.12.0")
    }

    @Test
    func `extensions always declare at least the token ID API version`() throws {
        let suite = "SdkAppVersionTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        // Nothing stored yet, or a version stored by the app before an update
        #expect(SdkAppVersion.forTokenIdApi(defaults: defaults) == SdkAppVersion.tokenIdApiMinimum)
        SdkAppVersion.save("26.9.4", defaults: defaults)
        #expect(SdkAppVersion.forTokenIdApi(defaults: defaults) == SdkAppVersion.tokenIdApiMinimum)
        SdkAppVersion.save("26.13.10", defaults: defaults)
        #expect(SdkAppVersion.forTokenIdApi(defaults: defaults) == "26.13.10")
    }
}
