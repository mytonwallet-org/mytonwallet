import Foundation
import WalletContext

public func inAppBrowserTabMatchesUrl(_ currentUrl: URL, requestedUrl: URL, isKnownDapp: Bool) -> Bool {
    guard var current = URLComponents(url: currentUrl, resolvingAgainstBaseURL: true),
          var requested = URLComponents(url: requestedUrl, resolvingAgainstBaseURL: true) else {
        return false
    }
    current.fragment = nil
    requested.fragment = nil
    if current == requested {
        return true
    }
    guard isKnownDapp, isWebUrl(currentUrl), isWebUrl(requestedUrl),
          !ExplorerHelper.isExplorerUrl(requestedUrl) else {
        return false
    }
    return current.scheme?.lowercased() == requested.scheme?.lowercased()
        && current.host?.lowercased() == requested.host?.lowercased()
        && current.port == requested.port
}

public enum InAppBrowserUrlRouting: Equatable {
    case allow
    case consume
    case handleDeeplink(source: DeeplinkOpenSource)
    case openSystemUrl
    /// A page asks to leave for the system browser, as X does for WebKit views it does not serve
    case openSystemBrowser(URL)
    /// The same, when the page may not leave on its own: the user can open the page in Safari with a tap
    case offerSystemBrowser(URL)
    case openNewPage
    case ignore
}

/// - Parameter mayOpenSystemBrowser: whether an `x-safari-` link may switch the user to Safari. Only the first load of a
///   tab the app opened may, so a page cannot send the user there on its own; other loads offer Safari instead.
public func resolveInAppBrowserNavigationUrlRouting(
    _ url: URL,
    isMainFrame: Bool,
    shouldOpenInNewPage: Bool,
    mayOpenSystemBrowser: Bool
) -> InAppBrowserUrlRouting {
    if !isMainFrame {
        return (isWebUrl(url) || isAboutUrl(url)) && !shouldOpenInNewPage ? .allow : .consume
    }
    if isOfframpDeeplink(url) {
        return .consume
    }
    if Deeplink(url: url) != nil {
        return .handleDeeplink(source: .inAppBrowser)
    }
    if isExternalSystemUrl(url) {
        return .openSystemUrl
    }
    if let browserUrl = systemBrowserUrl(url) {
        return mayOpenSystemBrowser ? .openSystemBrowser(browserUrl) : .offerSystemBrowser(browserUrl)
    }
    if shouldOpenInNewPage, isWebUrl(url) {
        return .openNewPage
    }
    return isWebUrl(url) || isWebViewDocumentUrl(url) ? .allow : .ignore
}

/// Whether a failed main-frame load leaves the page without content worth an error state: a load the user or a
/// routing decision stopped is no failure
public func isInAppBrowserLoadFailureShown(_ error: any Error) -> Bool {
    let error = error as NSError
    switch (error.domain, error.code) {
    case (NSURLErrorDomain, NSURLErrorCancelled):
        return false
    // Frame load interrupted: a navigation policy cancelled the load, or another load replaced it
    case ("WebKitErrorDomain", 102):
        return false
    // Plug-in handled load: a media document went to the system player
    case ("WebKitErrorDomain", 204):
        return false
    default:
        return true
    }
}

/// A page's `window.open` carries no sign of a tap, so it never sends the user to Safari
public func resolveInAppBrowserWindowOpenUrlRouting(_ url: URL) -> InAppBrowserUrlRouting {
    if isOfframpDeeplink(url) {
        return .consume
    }
    if Deeplink(url: url) != nil {
        return .handleDeeplink(source: .inAppBrowser)
    }
    if isExternalSystemUrl(url) {
        return .openSystemUrl
    }
    if systemBrowserUrl(url) != nil {
        return .consume
    }
    if isWebUrl(url) {
        return .openNewPage
    }
    return .ignore
}

public func resolveInAppBrowserWebKitPopupUrlRouting(_ url: URL?) -> InAppBrowserUrlRouting {
    guard let url else {
        return .openNewPage
    }
    return resolveInAppBrowserWindowOpenUrlRouting(url)
}

public func resolveInAppBrowserMessageOrigin(scheme: String, host: String, port: Int) -> String? {
    let scheme = scheme.lowercased()
    guard scheme == "http" || scheme == "https", !host.isEmpty else {
        return nil
    }

    var components = URLComponents()
    components.scheme = scheme
    components.host = host.lowercased()
    let isDefaultPort = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
    if port != 0 && !isDefaultPort {
        components.port = port
    }
    return components.url?.origin
}

private let externalSystemUrlSchemes = Set(["itms-appss", "itms-apps", "tel", "sms", "mailto", "geo", "tg", SELF_PROTOCOL_SCHEME])

private func isOfframpDeeplink(_ url: URL) -> Bool {
    guard case .sell = Deeplink(url: url) else {
        return false
    }
    return true
}

private func isExternalSystemUrl(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased() else {
        return false
    }
    return externalSystemUrlSchemes.contains(scheme)
}

private let systemBrowserSchemePrefix = "x-safari-"

/// The web page of an `x-safari-https:` link, which asks to open that page in Safari
private func systemBrowserUrl(_ url: URL) -> URL? {
    let link = url.absoluteString
    guard link.lowercased().hasPrefix(systemBrowserSchemePrefix),
          let browserUrl = URL(string: String(link.dropFirst(systemBrowserSchemePrefix.count))),
          isWebUrl(browserUrl), browserUrl.host?.isEmpty == false else {
        return nil
    }
    return browserUrl
}

/// The documents a page may show without a server: its own data, blob and `about:` documents
private func isWebViewDocumentUrl(_ url: URL) -> Bool {
    let scheme = url.scheme?.lowercased()
    return scheme == "about" || scheme == "data" || scheme == "blob"
}

private func isWebUrl(_ url: URL) -> Bool {
    let scheme = url.scheme?.lowercased()
    return scheme == "http" || scheme == "https"
}

/// `about:blank` / `about:srcdoc` are the documents WebKit gives every scripted iframe (analytics,
/// fingerprinting and consent SDKs create them by the dozen). They cannot reach native routing, and
/// refusing them leaves such frames empty. Other `about:` pages stay refused.
private func isAboutUrl(_ url: URL) -> Bool {
    let string = url.absoluteString.lowercased()
    return string == "about:blank" || string == "about:srcdoc"
}
