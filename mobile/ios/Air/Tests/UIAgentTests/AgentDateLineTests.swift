import ContextMenuKit
import XCTest
import UIKit
@testable import UIAgent
import WalletContext
import WalletCore
import WalletResources

/// The date lines of chats
@MainActor
final class AgentDateLineTests: XCTestCase {
    override class func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    /// A date line's menu is centred under the line, as Telegram's date menu is, while a message's keeps to its side
    func testDateLineMenuIsCentredUnderTheLine() async throws {
        let chat = AgentTestChat(messages: [
            AgentMessage(role: .user, text: "A question", isStreaming: false),
            AgentMessage(role: .assistant, text: "An answer", isStreaming: false),
        ])
        defer { chat.close() }
        try await chat.waitForStableLayout()
        let cells = chat.collectionView.visibleCells.sorted { $0.frame.minY < $1.frame.minY }
        let dateLine = try XCTUnwrap(cells.compactMap { $0 as? AgentSystemMessageCell }.first)
        XCTAssertEqual(try XCTUnwrap(dateLine.contextMenuConfigurationProvider?()).style.horizontalAlignment, .center)
        let messages = cells.compactMap { $0 as? AgentMessageCell }
        XCTAssertEqual(messages.count, 2)
        XCTAssertEqual(try XCTUnwrap(messages[0].contextMenuConfigurationProvider?()).style.horizontalAlignment, .trailing)
        XCTAssertEqual(try XCTUnwrap(messages[1].contextMenuConfigurationProvider?()).style.horizontalAlignment, .leading)
    }
}
