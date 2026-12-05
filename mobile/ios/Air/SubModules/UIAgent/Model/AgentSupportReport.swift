import UIKit
import WalletCore

/// A screen the chat with support of a problem report opens as: it keeps the report's screenshot for that chat alone,
/// which puts it in its field once support takes files there
@MainActor
protocol AgentSupportReportReceiving: AnyObject {
    var supportReportScreenshot: UIImage? { get set }
}

/// The problem report a shake of the phone starts. Its screenshot goes with the report's request to the chat that
/// request opens, so a request that ends without one takes it nowhere.
@MainActor
public enum AgentSupportReport {
    private static let shownSupportChats = NSHashTable<AgentVC>.weakObjects()

    /// A shake reports a problem, and Security and the debug menu offer it, only while in-app support opens from one
    /// entry point at least
    public static var isAvailable: Bool {
        ConfigStore.shared.config?.isAgentSupportAvailable == true && AgentV2HostContextProvider.supportsSupportHandoff
    }

    /// Whether a chat with support shows, where a shake reports nothing
    public static var isSupportChatShown: Bool {
        shownSupportChats.count > 0
    }

    static func setSupportChatShown(_ chat: AgentVC, isShown: Bool) {
        if isShown {
            shownSupportChats.add(chat)
        } else {
            shownSupportChats.remove(chat)
        }
    }
}
