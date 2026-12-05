import Foundation
import GRDB
import Testing
@testable import WalletCore

struct AccountStoreNotificationTests {
    @Test func settingsAreReadyOnlyAfterSuccessfulLoad() throws {
        let db = try DatabaseQueue()
        let settings = SettingsStore()
        settings.use(db: db)
        #expect(!settings.hasLoadedSettings)

        try makeMigrator().migrate(db)
        settings.use(db: db)
        #expect(settings.hasLoadedSettings)
        #expect(settings.pushNotifications == nil)
    }

    @Test func emptyReplacementAndSingleWalletRequestsEncodeTheirMode() throws {
        let empty = ApiSubscribeNotificationsProps(userToken: "token", platform: .ios, langCode: "en", addresses: [], replaceAll: true)
        let wallet = ApiNotificationAddress(address: "wallet", chain: .ton)
        let single = ApiSubscribeNotificationsProps(userToken: "token", platform: .ios, langCode: "en", addresses: [wallet])

        for request in [empty, single] {
            let data = try JSONEncoder().encode(request)
            let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
            #expect(body["replaceAll"] as? Bool == request.addresses.isEmpty)
            #expect((body["addresses"] as? [[String: Any]])?.count == request.addresses.count)
        }
    }
}
