import Foundation

public struct InAppBrowserPageConfig {
    public var url: URL
    public var title: String?
    public let injectDappConnect: Bool
    public let historyTag: String?
    /// Trace ID of the TON transaction the explorer page shows, which lets the title menu switch it to any explorer
    public let traceId: String?
    /// A tab a page opened (`window.open`, a `target=_blank` link) rather than the app
    public let isOpenedByPage: Bool

    public init(
        url: URL,
        title: String? = nil,
        injectDappConnect: Bool,
        historyTag: String? = nil,
        traceId: String? = nil,
        isOpenedByPage: Bool = false
    ) {
        self.url = url
        self.title = title
        self.injectDappConnect = injectDappConnect
        self.historyTag = historyTag
        self.traceId = traceId
        self.isOpenedByPage = isOpenedByPage
    }
}
