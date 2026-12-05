import XCTest
@testable import UIAgent
import WalletResources

@MainActor
final class AgentSupportSafetyNoticeTests: XCTestCase {
    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    /// A history the backend loads again keeps the notice after the message it follows
    func testSafetyNoticeStaysWhenTheHistoryLoadsAgain() {
        let backend = AgentTestChat.Backend()
        let model = AgentModel(backend: backend)
        let history = [
            AgentMessage(role: .user, text: "Help", isStreaming: false),
            AgentMessage(role: .assistant, text: "Support is on its way", isStreaming: false),
        ].map(AgentTimelineItem.message)
        backend.context?.replaceTimeline(with: history, animated: false)
        model.placeSupportSafetyNotice(text: "Never share your secret words")

        backend.context?.replaceTimeline(with: history, animated: false)

        XCTAssertTrue(model.hasSupportSafetyNotice)
        XCTAssertEqual(texts(of: model), ["Help", "Support is on its way", "Never share your secret words"])
    }

    /// A check of a message to support that fails tells nothing found, as the key it may have missed would go unwarned
    func testSecretCheckThatFailsCannotTellTheMessageIsClear() async {
        let found = await AgentVC.findSecrets(
            in: "My key is 5a7c",
            hasSecretPhrase: { _ in false },
            hasPrivateKey: { _ in throw URLError(.notConnectedToInternet) }
        )
        XCTAssertNil(found)

        let clear = await AgentVC.findSecrets(in: "Hello", hasSecretPhrase: { _ in false }, hasPrivateKey: { _ in false })
        XCTAssertEqual(clear?.hasSecretPhrase, false)
        XCTAssertEqual(clear?.hasPrivateKey, false)
    }

    private func texts(of model: AgentModel) -> [String] {
        model.itemIDs.compactMap { id in
            guard case .message(let message)? = model.item(for: id), !message.isDateTimeSystemMessage else { return nil }
            return message.text
        }
    }
}
