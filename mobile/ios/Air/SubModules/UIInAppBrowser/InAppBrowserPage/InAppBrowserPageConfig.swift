import Foundation

public struct InAppBrowserPageConfig {
    public var url: URL
    public var title: String?
    public let injectDappConnect: Bool
    public let historyTag: String?
    /// A tab a page opened (`window.open`, a `target=_blank` link) rather than the app
    public let isOpenedByPage: Bool

    public init(
        url: URL,
        title: String? = nil,
        injectDappConnect: Bool,
        historyTag: String? = nil,
        isOpenedByPage: Bool = false
    ) {
        self.url = url
        self.title = title
        self.injectDappConnect = injectDappConnect
        self.historyTag = historyTag
        self.isOpenedByPage = isOpenedByPage
    }
}
