import UIKit
import WebKit
import UIDapp
import UIComponents
import WalletCore
import WalletContext

private let log = Log("InAppBrowserPageVC")

private struct InAppBrowserBridgeEvent<Event: Encodable>: Encodable {
    let type = DappConnectMessageType.event
    let event: Event
}

private struct DappDisconnectBridgeEvent: Encodable {
    let event = "disconnect"
    let id: Int
    let payload = DappDisconnectBridgeEventPayload()
}

private struct DappDisconnectBridgeEventPayload: Encodable {}

private func normalizedOrigin(_ origin: String?) -> String? {
    guard let origin,
          let components = URLComponents(string: origin),
          let scheme = components.scheme?.lowercased(),
          let host = components.host?.lowercased() else {
        return nil
    }
    var normalized = "\(scheme)://\(host)"
    if let port = components.port {
        normalized += ":\(port)"
    }
    return normalized
}

protocol InAppBrowserPageDelegate: AnyObject {
    func inAppBrowserPageStateChanged(_ browserPageVC: InAppBrowserPageVC)
    func inAppBrowserPage(_ browserPageVC: InAppBrowserPageVC, wantsOpenNewPageWith config: InAppBrowserPageConfig)
    func inAppBrowserPage(_ browserPageVC: InAppBrowserPageVC, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction) -> WKWebView?
    func inAppBrowserPageWantsClose(_ browserPageVC: InAppBrowserPageVC)
}

struct InAppBrowserPageState {
    let id: UUID
    var url: URL
    var title: String?
    var canGoBack: Bool
    var previewImage: UIImage?
}

final class InAppBrowserPageVC: WViewController {

    var id: UUID { state.id }
    var traceId: String? { config.traceId }
    private(set) var state: InAppBrowserPageState
    private var config: InAppBrowserPageConfig {
        didSet {
            messageHandler.config = config
        }
    }
    weak var delegate: (any InAppBrowserPageDelegate)?

    private let messageHandler: InAppBrowserMessageHandler
    private let initialWebViewConfiguration: WKWebViewConfiguration?
    private let loadsInitialRequest: Bool

    /// Use WalletCoreData.notify(.openInBrowser(...)) to open a browser window
    init(
        config: InAppBrowserPageConfig,
        webViewConfiguration: WKWebViewConfiguration? = nil,
        loadsInitialRequest: Bool = true
    ) {
        self.config = config
        self.state = InAppBrowserPageState(
            id: UUID(),
            url: config.url,
            title: config.title,
            canGoBack: false,
            previewImage: nil
        )
        self.messageHandler = InAppBrowserMessageHandler(config: config)
        self.initialWebViewConfiguration = webViewConfiguration
        self.loadsInitialRequest = loadsInitialRequest
        super.init(nibName: nil, bundle: nil)
        self.messageHandler.onOpenWindow = { [weak self] url in
            self?.openNewPage(url: url)
        }
        self.messageHandler.onCloseWindow = { [weak self] in
            guard let self else { return }
            self.delegate?.inAppBrowserPageWantsClose(self)
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - View Model and UI Components
    private var webView: WKWebView? {
        didSet {
            messageHandler.webView = webView
        }
    }
    private var urlObserver: NSKeyValueObservation?
    private var titleObserver: NSKeyValueObservation?
    private var backObserver: NSKeyValueObservation?
    private lazy var downloadManager = DownloadManager(presentingViewController: self)
    private var loadFailureView: UIView?
    private var canDismissLoadFailure = false
    /// The page a failed load was opening, which Reload and Open in Safari open again
    private var failedUrl: URL?
    /// The failed URL is a page the web view cannot show, only Safari: a reload retries the page beneath the error
    private var isFailedUrlSafariOnly = false

    isolated deinit {
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "inAppBrowserHandler")
    }

    // MARK: - Load and SetupView Functions
    override func loadView() {
        super.loadView()
        setupViews()
        setupObservers()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        if loadsInitialRequest {
            webView?.load(URLRequest(url: config.url))
        }
    }

    private func setupViews() {
        view.backgroundColor = .air.background
        view.translatesAutoresizingMaskIntoConstraints = false

        let webViewConfiguration = initialWebViewConfiguration ?? WKWebViewConfiguration()
        configure(webViewConfiguration)
        webViewConfiguration.allowsInlineMediaPlayback = true
        applyUserAgentMarker(webViewConfiguration)

        // create web view
        let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 100, height: 100),
                            configuration: webViewConfiguration)

        // A top content inset caused jittering when dismissing fragment.com; keep the web view below the header instead.

        self.webView = webView
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.allowsLinkPreview = false
#if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
#endif
        webView.isOpaque = false // prevents flashing white during load

        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: WNavigationBar.defaultHeight),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -30)
        ])
        webView.clipsToBounds = false
        webView.scrollView.clipsToBounds = false // see comment above

        delegate?.inAppBrowserPageStateChanged(self)

        updateTheme()
    }

    private func configure(_ webViewConfiguration: WKWebViewConfiguration) {
        webViewConfiguration.userContentController = WKUserContentController()
        let userContentController = webViewConfiguration.userContentController

        guard config.injectDappConnect else { return }

        // WebKit owns scripted popups, including calls made after an async wallet request.
        webViewConfiguration.preferences.javaScriptCanOpenWindowsAutomatically = true
        userContentController.add(messageHandler, name: "inAppBrowserHandler")

        let bridgeScript = WKUserScript(
            source: BridgeInjectionScript.source,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        userContentController.addUserScript(bridgeScript)

        let tonConnectScript = WKUserScript(
            source: TonConnectInjectionScript.source,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        userContentController.addUserScript(tonConnectScript)

        let evmConnectScript = WKUserScript(
            source: EvmConnectInjectionScript.source,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        userContentController.addUserScript(evmConnectScript)

        let walletConnectScript = WKUserScript(
            source: WalletConnectInjectionScript.source,
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        )
        userContentController.addUserScript(walletConnectScript)
    }

    /// Appends an app marker to the WebView user agent so the backend can attribute in-app
    /// browsing to the iOS binary. Appending, not replacing: the default WebKit tokens must stay
    /// intact for sites that sniff the browser engine. The guard covers WebKit-supplied popup
    /// configurations that already inherited the marker from the opener page.
    private func applyUserAgentMarker(_ configuration: WKWebViewConfiguration) {
        let marker = "MyTonWalletAirIOS"
        let applicationName = configuration.applicationNameForUserAgent ?? ""
        guard !applicationName.contains(marker) else { return }
        configuration.applicationNameForUserAgent = applicationName.isEmpty ? marker : "\(applicationName) \(marker)"
    }

    private func setupObservers() {
        self.urlObserver = webView?.observe(\.url) { [weak self] webView, _ in
            Task { @MainActor in
                if let self, let url = webView.url {
                    self.config.url = url
                    self.state.url = url
                    self.delegate?.inAppBrowserPageStateChanged(self)
                }
            }
        }
        self.titleObserver = webView?.observe(\.title) { [weak self] webView, _ in
            Task { @MainActor in
                if let self {
                    self.config.title = webView.title
                    self.state.title = webView.title
                    self.delegate?.inAppBrowserPageStateChanged(self)
                }
            }
        }
        self.backObserver = webView?.observe(\.canGoBack) { [weak self] _, _ in
            Task { @MainActor in self?.updateBackState() }
        }
    }

    private func updateBackState() {
        // A swipe goes back in WebKit's history and would skip the page beneath the error
        webView?.allowsBackForwardNavigationGestures = !canDismissLoadFailure
        let canGoBack = canDismissLoadFailure || webView?.canGoBack == true
        guard state.canGoBack != canGoBack else { return }
        state.canGoBack = canGoBack
        delegate?.inAppBrowserPageStateChanged(self)
    }

    private func updateTheme() {
        view.backgroundColor = .air.background
        webView?.backgroundColor = .air.background
        webView?.scrollView.backgroundColor = .air.background
    }

    func reload() {
        if isFailedUrlSafariOnly {
            // Without a page beneath, the error and its Safari button are all the tab has
            guard webView?.backForwardList.currentItem != nil else { return }
            hideLoadFailure()
            webView?.reload()
        } else if let failedUrl {
            hideLoadFailure()
            navigate(to: failedUrl)
        } else {
            webView?.reload()
        }
    }

    func navigate(to url: URL) {
        webView?.load(URLRequest(url: url))
    }

    func goBackInHistory() {
        if canDismissLoadFailure {
            hideLoadFailure()
        } else {
            webView?.goBack()
        }
    }

    func hasOrigin(_ origin: String) -> Bool {
        guard let pageOrigin = normalizedOrigin(state.url.origin),
              let targetOrigin = normalizedOrigin(origin) else {
            return false
        }
        return pageOrigin == targetOrigin
    }

    func emitDappDisconnectEvent() {
        Task { @MainActor [weak self] in
            await self?.emitBridgeEvent(
                DappDisconnectBridgeEvent(id: Int(Date().timeIntervalSince1970 * 1000))
            )
        }
    }

    private func emitBridgeEvent<Event: Encodable>(_ event: Event) async {
        guard let webView else { return }
        do {
            let message = InAppBrowserBridgeEvent(event: event)
            let jsonData = try JSONEncoder().encode(message)
            guard let resultInJSON = String(data: jsonData, encoding: .utf8) else { return }
            _ = try await webView.callAsyncJavaScript(
                """
                window.dispatchEvent(new MessageEvent('message', {
                  data: resultInJSON
                }));
                """,
                arguments: [
                    "resultInJSON": resultInJSON,
                ],
                contentWorld: .page
            )
        } catch {
            log.error("failed to emit dapp bridge event: \(error, .public)")
        }
    }

    func childConfig(url: URL) -> InAppBrowserPageConfig {
        InAppBrowserPageConfig(
            url: url,
            injectDappConnect: config.injectDappConnect,
            historyTag: config.historyTag,
            isOpenedByPage: true
        )
    }

    func webViewForWebKitPopup() -> WKWebView? {
        webView
    }

    func capturePreview(completion: (() -> Void)? = nil) {
        guard let webView, webView.bounds.width > 0, webView.bounds.height > 0 else {
            completion?()
            return
        }
        let snapshotConfiguration = WKSnapshotConfiguration()
        snapshotConfiguration.rect = webView.bounds
        snapshotConfiguration.snapshotWidth = NSNumber(value: Double(min(webView.bounds.width, 640)))
        webView.takeSnapshot(with: snapshotConfiguration) { [weak self] image, _ in
            Task { @MainActor in
                guard let self else {
                    completion?()
                    return
                }
                self.state.previewImage = image
                self.delegate?.inAppBrowserPageStateChanged(self)
                completion?()
            }
        }
    }

    private var safariUrl: URL? {
        let url = failedUrl ?? state.url
        return ["http", "https"].contains(url.scheme?.lowercased()) ? url : nil
    }

    func openInSafari() {
        guard let url = safariUrl, UIApplication.shared.canOpenURL(url) else { return }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    func copyUrl() {
        UIPasteboard.general.string = state.url.absoluteString
    }

    func share() {
        let activityViewController = UIActivityViewController(activityItems: [state.url], applicationActivities: nil)
        activityViewController.excludedActivityTypes = [.assignToContact, .print]
        presentActivityViewController(activityViewController, sourceView: webView)
    }

    private func openNewPage(url: URL) {
        delegate?.inAppBrowserPage(self, wantsOpenNewPageWith: childConfig(url: url))
    }
}

@MainActor
extension InAppBrowserPageVC: WKNavigationDelegate, WKUIDelegate {

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame
                 frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        switch type {
        case .microphone, .cameraAndMicrophone:
            decisionHandler(.deny)
        case .camera:
            decisionHandler(.prompt)
        @unknown default:
            decisionHandler(.deny)
        }
    }

    // Fetches the first declared favicon href from the page, falling back to /favicon.ico.
    private static let fetchFaviconScript = """
        (function() {
            var link = document.querySelector('link[rel~="icon"]') ||
                    document.querySelector('link[rel="shortcut icon"]');
            return link ? link.href : (window.location.origin + '/favicon.ico');
        })()
    """

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let tag = config.historyTag,
              let url = webView.url,
              url.scheme == "https" || url.scheme == "http" else { return }
        let title = webView.title?.nilIfEmpty ?? url.host ?? url.absoluteString
        webView.evaluateJavaScript(Self.fetchFaviconScript) { result, _ in
            let favicon = (result as? String) ?? ""
            Task { @MainActor in
                guard let accountId = AccountStore.accountId else { return }
                BrowserHistoryStore.shared.saveVisit(
                    accountId: accountId,
                    url: url.absoluteString,
                    title: title,
                    favicon: favicon,
                    tag: tag
                )
            }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        hideLoadFailure()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        showLoadFailure(error)
    }

    func webView(_ webView: WKWebView,
                        didFailProvisionalNavigation navigation: WKNavigation!,
                        withError error: any Error) {
        showLoadFailure(error, isProvisional: true)
    }

    /// WebKit shows nothing for a page it fails to load, so the page says so and offers to retry
    private func showLoadFailure(_ error: any Error, isProvisional: Bool = false, isSafariOnly: Bool = false) {
        guard isInAppBrowserLoadFailureShown(error), let webView else { return }
        let error = error as NSError
        log.error("in-app browser load failed: \(error.domain, .public) (\(error.code))")
        canDismissLoadFailure = isProvisional && webView.backForwardList.currentItem != nil
        let failingUrl = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL
        failedUrl = failingUrl.flatMap { ["http", "https"].contains($0.scheme?.lowercased()) ? $0 : nil }
            ?? webView.url ?? config.url
        isFailedUrlSafariOnly = isSafariOnly
        loadFailureView?.removeFromSuperview()

        let messageLabel = UILabel()
        // An error the app makes itself has no localized description, only "NSURLErrorDomain error -1002"
        messageLabel.text = error.userInfo[NSLocalizedDescriptionKey] as? String ?? lang("Cannot open this page in the app")
        messageLabel.textAlignment = .center
        messageLabel.textColor = .air.secondaryLabel
        messageLabel.applyTextStyle(.body)
        messageLabel.numberOfLines = 0

        let reloadButton = UIButton(configuration: .plain())
        reloadButton.configuration?.title = lang("Reload Page")
        reloadButton.accessibilityIdentifier = "browser_load_error_reload"
        reloadButton.isHidden = isSafariOnly
        reloadButton.addAction(UIAction { [weak self] _ in self?.reload() }, for: .primaryActionTriggered)

        let openInSafariButton = UIButton(configuration: .plain())
        openInSafariButton.configuration?.title = lang("Open in Safari")
        openInSafariButton.isHidden = safariUrl == nil
        openInSafariButton.accessibilityIdentifier = "browser_load_error_open_in_safari"
        openInSafariButton.addAction(UIAction { [weak self] _ in self?.openInSafari() }, for: .primaryActionTriggered)

        let stack = UIStackView(arrangedSubviews: [messageLabel, reloadButton, openInSafariButton])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 8
        stack.setCustomSpacing(16, after: messageLabel)
        stack.translatesAutoresizingMaskIntoConstraints = false

        let failureView = UIView()
        failureView.backgroundColor = .air.background
        failureView.accessibilityIdentifier = "browser_load_error"
        failureView.translatesAutoresizingMaskIntoConstraints = false
        failureView.addSubview(stack)
        view.addSubview(failureView)
        NSLayoutConstraint.activate([
            failureView.topAnchor.constraint(equalTo: webView.topAnchor),
            failureView.leadingAnchor.constraint(equalTo: webView.leadingAnchor),
            failureView.trailingAnchor.constraint(equalTo: webView.trailingAnchor),
            failureView.bottomAnchor.constraint(equalTo: webView.bottomAnchor),
            stack.centerYAnchor.constraint(equalTo: failureView.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: failureView.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: failureView.layoutMarginsGuide.trailingAnchor),
        ])
        loadFailureView = failureView
        updateBackState()
    }

    private func hideLoadFailure() {
        loadFailureView?.removeFromSuperview()
        loadFailureView = nil
        failedUrl = nil
        isFailedUrlSafariOnly = false
        canDismissLoadFailure = false
        updateBackState()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if downloadManager.handleNavigationResponse(navigationResponse, webView: webView) {
            return .cancel
        }
        return .allow
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {

        guard let url = navigationAction.request.url else {
            return .cancel
        }

        let routing = resolveInAppBrowserNavigationUrlRouting(
            url,
            isMainFrame: navigationAction.sourceFrame.isMainFrame,
            shouldOpenInNewPage: navigationAction.targetFrame == nil,
            // WebKit reports no tap (a scripted `a.click()` is `.linkActivated` too), so only the first load of a tab
            // the app opened may leave for Safari, as an Agent link to X does
            mayOpenSystemBrowser: !config.isOpenedByPage && webView.backForwardList.currentItem == nil
        )
        if navigationAction.targetFrame?.isMainFrame == false {
            return routing == .allow ? .allow : .cancel
        }

        switch routing {
        // Returning `.cancel` is the whole mechanism: the navigation never starts. Never call
        // `webView.stopLoading()` here - it aborts every in-flight load of the page (lazy JS
        // chunks, fetches), not just the navigation being refused. A sub-frame `about:blank`
        // refused that way killed 1inch's swap-route chunk mid-load: its router fell back to `/`
        // and its chunk guard reloaded that, landing the user on the marketing homepage.
        case .consume:
            return .cancel
        case .handleDeeplink(let source):
            if WalletContextManager.delegate?.handleDeeplink(url: url, source: source) ?? false {
                dismissAfterHandledDeeplink()
            }
            return .cancel
        case .openSystemUrl:
            await openOutsideBrowser(url, from: webView)
            return .cancel
        case .openSystemBrowser(let browserUrl):
            await openOutsideBrowser(browserUrl, from: webView)
            return .cancel
        case .offerSystemBrowser(let browserUrl):
            // Another window's script can navigate this tab: it may not put its link under this tab's address
            if navigationAction.targetFrame != nil, navigationAction.sourceFrame.webView === webView {
                showLoadFailure(
                    URLError(.unsupportedURL, userInfo: [NSURLErrorFailingURLErrorKey: browserUrl]),
                    isProvisional: true,
                    isSafariOnly: true
                )
            }
            return .cancel
        case .openNewPage:
            openNewPage(url: url)
            return .cancel
        case .allow:
            return .allow
        case .ignore:
            if navigationAction.targetFrame != nil, webView.backForwardList.currentItem == nil {
                showLoadFailure(URLError(.unsupportedURL))
            }
            return .cancel
        }
    }

    private func openOutsideBrowser(_ url: URL, from webView: WKWebView) async {
        var opened = false
        if UIApplication.shared.canOpenURL(url) {
            opened = await UIApplication.shared.open(url)
        }
        guard webView.backForwardList.currentItem == nil else { return }
        if opened {
            delegate?.inAppBrowserPageWantsClose(self)
        } else {
            showLoadFailure(URLError(.unsupportedURL, userInfo: [NSURLErrorFailingURLErrorKey: url]))
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard navigationAction.sourceFrame.isMainFrame else { return nil }

        switch resolveInAppBrowserWebKitPopupUrlRouting(navigationAction.request.url) {
        case .consume, .allow, .ignore, .openSystemBrowser, .offerSystemBrowser:
            return nil
        case .handleDeeplink(let source):
            if let url = navigationAction.request.url {
                if WalletContextManager.delegate?.handleDeeplink(url: url, source: source) ?? false {
                    dismissAfterHandledDeeplink()
                }
            }
            return nil
        case .openSystemUrl:
            if let url = navigationAction.request.url, UIApplication.shared.canOpenURL(url) {
                UIApplication.shared.open(url)
            }
            return nil
        case .openNewPage:
            return delegate?.inAppBrowserPage(self, createWebViewWith: configuration, for: navigationAction)
        }
    }

    private func dismissAfterHandledDeeplink() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.01) {
            self.presentingViewController?.dismiss(animated: true)
        }
    }

    func webViewDidClose(_ webView: WKWebView) {
        delegate?.inAppBrowserPageWantsClose(self)
    }
}
