import Foundation
import Testing
@testable import AirAsFramework

struct PreviewDowngradeTests {
    @Test func resumeAfterLaunchingPreviousVersion() throws {
        let suite = UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        #expect(!PreviewDowngrade.shouldLaunchMaintenance(defaults: defaults))
        defaults.set("26.11.12", forKey: "lastLaunchVersion")
        for phase in [PreviewDowngrade.Phase.requested, .moving, .prepared] {
            defaults.set(phase.rawValue, forKey: PreviewDowngrade.preference)
            #expect(PreviewDowngrade.shouldLaunchMaintenance(defaults: defaults))
        }
        defaults.set("26.11.11", forKey: "lastLaunchVersion")
        defaults.set(PreviewDowngrade.Phase.moving.rawValue, forKey: PreviewDowngrade.preference)
        #expect(PreviewDowngrade.shouldLaunchMaintenance(defaults: defaults))
        defaults.set(PreviewDowngrade.Phase.prepared.rawValue, forKey: PreviewDowngrade.preference)
        #expect(!PreviewDowngrade.shouldLaunchMaintenance(defaults: defaults))
        #expect(defaults.object(forKey: PreviewDowngrade.preference) == nil)
    }
}
