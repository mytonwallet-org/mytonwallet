import Testing
@testable import AirAsFramework

@Suite
struct OperationLiveActivityAmountTests {
    @Test func aHiddenAmountStaysOffTheLockScreen() {
        guard #available(iOS 16.2, *) else { return }
        #expect(OperationLiveActivities.makeAmount("5", isSensitiveDataHidden: true) == "***")
        #expect(OperationLiveActivities.makeAmount("5", isSensitiveDataHidden: false).contains("5"))
    }
}
