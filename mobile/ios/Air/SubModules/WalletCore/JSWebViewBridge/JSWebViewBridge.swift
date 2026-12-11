//
//  JSWebViewBridge.swift
//  WalletCore
//
//  Created by Sina on 3/19/24.
//

import Foundation
import NativeEnclave
import WebKit
import WalletContext

let NATIVE_CALL_OK = """
    if (result === null) {
        result = undefined
    }
    window.airBridge.nativeCallCallbacks[requestNumber]?.({
        ok: true, 
        result: result
    })
"""
let NATIVE_CALL_OK_VOID = """
    window.airBridge.nativeCallCallbacks[requestNumber]?.({
        ok: true 
    })
"""
let NATIVE_CALL_ERROR = """
    window.airBridge.nativeCallCallbacks[requestNumber]?.({
        ok: false,
        error: error
    })
"""
#if DEBUG
let logStringIfRequired = "console.log(`${methodName}`);"
//let logStringIfRequired = "console.log(`${methodName} ${argsString}`);"
#else
let logStringIfRequired = "console.log(`${methodName}`);"
//let logStringIfRequired = ""
#endif

let CALL_API = """
    try {
        if (!window.airBridge) {
            throw new Error('err! callApi not found!');
        }
        \(logStringIfRequired)
        const args = JSON.parse(argsString, window.airBridge.bigintReviver);
        args.forEach((v, i, a) => { if (v === null) a[i] = undefined });
        const result = await window.airBridge.callApi(methodName, ...args);
        return JSON.stringify(result);
    } catch (e) {
        if (e instanceof Error) {
            // For actual Error objects, include stack trace if available
            throw JSON.stringify({
                message: e.message,
                name: e.name,
                stack: e.stack,
                additionalData: Object.getOwnPropertyNames(e).reduce((acc, key) => {
                    acc[key] = e[key];
                    return acc;
                }, {})
            });
        } else {
            throw JSON.stringify(e);
        }
    }
"""

/// `isTransportEnabled`: the SDK makes its first requests through the source the app chose
private func makeInitApi(langCode: String, isTransportEnabled: Bool) -> String {
    let langCodeJSON = String(data: try! JSONEncoder().encode(langCode), encoding: .utf8)!
    let isTransportEnabledJSON = isTransportEnabled ? "true" : "false"
    return """
        window.airBridge.initApi(
            (data) => {
                window.webkit.messageHandlers.onUpdate.postMessage({ update: JSON.stringify(data) })
            },
            {
                isElectron: false,
                isIosApp: true,
                isAndroidApp: false,
                langCode: \(langCodeJSON),
                isTransportEnabled: \(isTransportEnabledJSON)
            }
        )
    """
}

private let log = Log("JSWebViewBridge")
/// How long a loaded SDK page may take to accept `initApi`. A cold start takes a few seconds.
private let bridgeReadyTimeoutSeconds = 30
private let console = Log("console")
private var sdkIndexFileURL: URL {
    Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "JS")!
}
private let sdkReadAccessURL = sdkIndexFileURL.deletingLastPathComponent()

// The bridge to use My Wallet JS logic in Swift applications.
public class JSWebViewBridge: UIViewController {
    
    private var webView: WKWebView?
    private var isApiReady = false
    private var bridgeReadyWaiters: [CheckedContinuation<Void, Never>] = []
    private var readinessWatchdog: Task<Void, Never>?

    // Token deltas must reach stores in delivery order, including JSON decoding
    private let updateQueue: DispatchQueue
    private let storage: JSBridgeStorage
    private let installations: AppInstallationStore

    public override init(nibName: String? = nil, bundle: Bundle? = nil) {
        updateQueue = DispatchQueue(label: "onUpdate", qos: .userInitiated)
        storage = JSBridgeStorage()
        installations = .shared
        super.init(nibName: nibName, bundle: bundle)
    }

    required public init?(coder: NSCoder) {
        updateQueue = DispatchQueue(label: "onUpdate", qos: .userInitiated)
        storage = JSBridgeStorage()
        installations = .shared
        super.init(coder: coder)
    }

    init(
        storage: JSBridgeStorage,
        updateQueue: DispatchQueue,
        webView: WKWebView? = nil,
        installations: AppInstallationStore = .shared
    ) {
        self.storage = storage
        self.updateQueue = updateQueue
        self.webView = webView
        self.installations = installations
        super.init(nibName: nil, bundle: nil)
    }

    func replaceWebView(_ webView: WKWebView?) {
        self.webView?.removeFromSuperview()
        self.webView = webView
    }

    /// The web view that sent a message, while it remains the bridge's current runtime.
    private func currentWebView(_ source: WKWebView?) -> WKWebView? {
        guard let source, source === webView else { return nil }
        return source
    }

    func waitForPendingUpdates() async {
        await withCheckedContinuation { continuation in
            updateQueue.async {
                DispatchQueue.main.async {
                    continuation.resume()
                }
            }
        }
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        StartupTrace.beginInterval("bridge.startup")
        StartupTrace.markOnce("bridge.viewDidLoad")
        
        recreateWebView()
        view.isUserInteractionEnabled = false
        // This hidden SDK host has no account-colored UI.
        view.tintColor = .black
        view.alpha = 0.1

        Timer.scheduledTimer(withTimeInterval: 5.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let webView = self?.webView else { return }
                _ = try? await webView.evaluateJavaScript(";")
            }
        }
    }

    private var onBridgeReady: (() -> Void)? = nil
    /// `MyWallet/26.9.9 (66330)` - the marketing version a person reads and the build number
    /// that identifies one archive, in the shape the native requests already use.
    static let clientUserAgentToken: String = {
        let info = Bundle.main.infoDictionary
        let name = (info?["CFBundleName"] as? String ?? "App").replacingOccurrences(of: " ", with: "")
        let version = info?["CFBundleShortVersionString"] as? String ?? "0"
        let build = info?["CFBundleVersion"] as? String ?? "0"
        return name + "/" + version + " (" + build + ")"
    }()

    func recreateWebView(onCompletion: (() -> Void)? = nil) {
        StartupTrace.markOnce("bridge.recreateWebView")
        onBridgeReady = onCompletion
        isApiReady = false
        replaceWebView(nil)

        let webViewConfiguration = WKWebViewConfiguration()
        
        // make logging possible to get results from js promise
        let userContentController = WKUserContentController()
        userContentController.add(self, name: "onUpdate")
        // Save storage db data in keychain (swift side)
        userContentController.add(self, name: "nativeCall")
        
        // At document start: the SDK is a classic script in the document's own head, so a capture
        // injected at document end arrives after it has already run and misses the bundle's first
        // line, which is the one naming which bundle this is. Request logging is the SDK's own job
        // (src/util/fetchLogging.ts) and reaches this capture like any other console line.
        let logSource = "function captureLog(...msg) { window.webkit.messageHandlers.log.postMessage(msg); } window.console.log = captureLog;"
        let logScript = WKUserScript(source: logSource, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        userContentController.addUserScript(logScript)
        userContentController.add(self, name: "log")

        #if DEBUG
        userContentController.addUserScript(TonConnectTrace.sdkPageUserScript)

        // End-to-end tests substitute wallet data in the SDK's network responses, as Playwright's
        // addInitScript does for the web app; the script runs before the SDK loads.
        if let initScript = ProcessInfo.processInfo.environment["E2E_SDK_INIT_SCRIPT"], !initScript.isEmpty {
            userContentController.addUserScript(
                WKUserScript(source: initScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
        }
        #endif

        webViewConfiguration.userContentController = userContentController
        // Every request the SDK makes says which app made it. The web view's default agent
        // string names WebKit and the OS and nothing else, so a request arriving at our own
        // logs could not be told from any other iPhone's, and answering "which build is this
        // device running" took a device log export. The native side already identifies itself
        // this way through URLSession; this puts the web view on the same footing.
        webViewConfiguration.applicationNameForUserAgent = Self.clientUserAgentToken
        // create web view
        replaceWebView(WKWebView(
            frame: CGRect(x: 0, y: 0, width: 1, height: 1),
            configuration: webViewConfiguration
        ))
        webView?.navigationDelegate = self
        webView?.uiDelegate = self
        #if DEBUG
        if #available(iOS 16.4, *) {
            webView?.isInspectable = true
        }
        #endif

        view.addSubview(webView!)
        TonConnectTrace.record("SDK web view created")
        if isViewAppeared {
            loadHtml()
        }
    }
    
    public func moveToViewController(_ parentViewController: UIViewController) {
        guard self.parent !== parentViewController else { return }
        willMove(toParent: nil)
        view.removeFromSuperview()
        removeFromParent()
        parentViewController.addChild(self)
        parentViewController.view.addSubview(view)
        didMove(toParent: parentViewController)
    }
    
    var isViewAppeared = false
    
    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if !isViewAppeared {
            StartupTrace.markOnce("bridge.viewWillAppear.first")
            loadHtml()
            isViewAppeared = true
        }
    }
    
    private func loadHtml() {
        StartupTrace.markOnce("bridge.loadHtml")
        webView?.loadFileURL(sdkIndexFileURL, allowingReadAccessTo: sdkReadAccessURL)
        watchReadiness()
    }

    /// Replaces a web view whose page never becomes ready. A hung content process, or one lost while it starts,
    /// reports neither a finished navigation nor a termination, and every SDK call waits for the bridge.
    private func watchReadiness() {
        readinessWatchdog?.cancel()
        guard let loadedWebView = webView else { return }
        readinessWatchdog = Task { [weak self] in
            try? await Task.sleep(for: .seconds(bridgeReadyTimeoutSeconds))
            guard !Task.isCancelled, let self, !self.isApiReady, self.webView === loadedWebView else { return }
            log.fault("SDK page is not ready after \(bridgeReadyTimeoutSeconds)s, recreating the web view")
            TonConnectTrace.record("SDK page not ready after \(bridgeReadyTimeoutSeconds)s, recreating the web view")
            self.recreateWebView(onCompletion: self.onBridgeReady)
        }
    }
    
    private nonisolated(nonsending) func _callApiImpl(
        methodName: String,
        args: [AnyEncodable?],
        waitForBridge: Bool = true
    ) async throws -> String? {
        try Task.checkCancellation()
        let jsonData = try JSONEncoder().encode(args)
        let argsString = String(decoding: jsonData, as: UTF8.self)
        return try await _invokeApi(methodName: methodName, argsString: argsString, waitForBridge: waitForBridge)
    }

    @MainActor private func _invokeApi(
        methodName: String,
        argsString: String,
        waitForBridge: Bool = true
    ) async throws -> String? {
        try Task.checkCancellation()
        if self.webView == nil { // app switched to legacy mode
            throw SdkError.sdkNotReady(methodName: methodName, reason: "Switched to legacy app")
        }
        if !isApiReady {
            guard waitForBridge else {
                throw SdkError.sdkNotReady(methodName: methodName, reason: "SDK bridge is not ready")
            }
            await waitUntilBridgeIsReady()
        }
        guard self.webView != nil else {
            throw SdkError.sdkNotReady(methodName: methodName, reason: "Switched to legacy app")
        }
        try Task.checkCancellation()
        
        let webView = self.webView!
        let rawResult: Any?
        do {
            rawResult = try await webView.callAsyncJavaScript(CALL_API, arguments: ["methodName": methodName, "argsString": argsString], contentWorld: .page)
        } catch {
            try _parseError(error, methodName: methodName)
        }
        guard let rawResult else {
            return nil
        }
        guard let responseString = rawResult as? String else {
            throw SdkError.invalidResponse(
                methodName: methodName,
                reason: "SDK returned unsupported response type \(type(of: rawResult))",
                data: String(describing: rawResult)
            )
        }
        return responseString
    }
    
    private func _parseError(_ error: any Error, methodName: String) throws -> Never {
        if error is CancellationError || Task.isCancelled {
            throw CancellationError()
        }
        if let error = error as? SdkError {
            throw error
        }
        if let error = error as? WKError {
            switch error.code {
            case .javaScriptExceptionOccurred:
                if let message = error.errorUserInfo["WKJavaScriptExceptionMessage"] as? String {
                    let exception = SdkJavaScriptException(methodName: methodName, exceptionMessage: message)
                    if exception.message == "err! callApi not found!" {
                        throw SdkError.sdkNotReady(methodName: methodName, reason: exception.message)
                    }
                    log.fault("callAsyncJavaScript JavaScript exception method=\(methodName, .public)")
                    throw SdkError.javaScriptException(exception)
                }
            case .javaScriptResultTypeIsUnsupported:
                log.fault("callAsyncJavaScript returned unsupported result type method=\(methodName, .public)")
                throw SdkError.invalidResponse(
                    methodName: methodName,
                    reason: error.localizedDescription,
                    data: nil
                )
            default:
                break
            }
        }
        log.fault(
            "callAsyncJavaScript unexpected failure method=\(methodName, .public) type=\(String(reflecting: type(of: error)), .public)"
        )
        throw SdkError.unexpected(
            message: error.localizedDescription,
            context: String(describing: error)
        )
    }
    
    private nonisolated(nonsending) func _callApiRawImpl(
        methodName: String,
        args: [AnyEncodable?],
        waitForBridge: Bool
    ) async throws -> sending Any? {
        if let responseString = try await _callApiImpl(
            methodName: methodName,
            args: args,
            waitForBridge: waitForBridge
        ) {
            do {
                return try JSONSerialization.jsonObject(withString: responseString)
            } catch {
                try SdkError.tryToParseStringAsErrorAndThrow(dataString: responseString)
                throw SdkError.decoding(SdkDecodingError(
                    methodName: methodName,
                    responseType: "Any",
                    underlyingError: error,
                    data: responseString
                ))
            }
        } else {
            return nil
        }
    }

    nonisolated(nonsending) func callApiRaw<each E: Encodable>(_ methodName: String, _ args: repeat each E) async throws -> sending Any? {
        try await _callApiRawImpl(
            methodName: methodName,
            args: asAnyEncodables(repeat each args),
            waitForBridge: true
        )
    }

    nonisolated(nonsending) func callApiRawIfReady(_ methodName: String) async throws -> sending Any? {
        try await _callApiRawImpl(methodName: methodName, args: [], waitForBridge: false)
    }
    
    nonisolated(nonsending) func callApi<each E: Encodable & Sendable, T: Decodable & Sendable>(_ methodName: String, _ args: repeat each E, decoding: T.Type) async throws -> T {
        let responseString = try await _callApiImpl(methodName: methodName, args: asAnyEncodables(repeat each args))
        guard let responseString else {
            throw SdkError.invalidResponse(
                methodName: methodName,
                reason: "SDK returned no response for \(T.self)",
                data: nil
            )
        }
        do {
            return try JSONDecoder().decode(T.self, fromString: responseString)
        } catch {
            try SdkError.tryToParseStringAsErrorAndThrow(dataString: responseString)
            throw SdkError.decoding(SdkDecodingError(
                methodName: methodName,
                responseType: String(describing: T.self),
                underlyingError: error,
                data: responseString
            ))
        }
    }

    nonisolated(nonsending) func callApiOptional<each E: Encodable, T: Decodable>(_ methodName: String, _ args: repeat each E, decodingOptional: T.Type) async throws -> T? {
        let responseString = try await _callApiImpl(methodName: methodName, args: asAnyEncodables(repeat each args))
        if let responseString {
            do {
                return try JSONDecoder().decode(T.self, fromString: responseString)
            } catch {
                try SdkError.tryToParseStringAsErrorAndThrow(dataString: responseString)
                throw SdkError.decoding(SdkDecodingError(
                    methodName: methodName,
                    responseType: "\(T.self)?",
                    underlyingError: error,
                    data: responseString
                ))
            }
        } else {
            return nil
        }
    }
    
    nonisolated(nonsending) func callApiVoid<each E: Encodable>(_ methodName: String, _ args: repeat each E, tryToParseError: Bool = true, assertIsNil: Bool = true) async throws {
        let responseString = try await _callApiImpl(methodName: methodName, args: asAnyEncodables(repeat each args))
        if tryToParseError, let responseString {
            try SdkError.tryToParseStringAsErrorAndThrow(dataString: responseString)
        }
        if assertIsNil, let responseString {
            throw SdkError.invalidResponse(
                methodName: methodName,
                reason: "SDK returned a response for a void API call",
                data: responseString
            )
        }
    }
    
    private func injectIfNeeded(attempt: Int = 0) {
        // inject the js codes for My Wallet logic here
        let initApi = makeInitApi(
            langCode: LocalizationSupport.shared.langCode,
            isTransportEnabled: ConfigStore.shared.isTransportEnabled
        )
        webView?.evaluateJavaScript(initApi) { [weak self] (result, error) in
            if let error = error {
                TonConnectTrace.record("SDK initApi injection failed attempt=\(attempt + 1): \(error.localizedDescription)")
                if attempt == 3 {
                    log.fault("JavaScript injection repeatedly failed: \(error.localizedDescription)")
                } else {
                    log.error("Error injecting JavaScript attempt=\(attempt + 1): \(error.localizedDescription)")
                }
                // retry after a second!
                DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: {
                    self?.injectIfNeeded(attempt: attempt + 1)
                })
            } else {
                //log.debug("JavaScript injected successfully")
                TonConnectTrace.record("SDK bridge ready (initApi injected)")
                self?.readinessWatchdog?.cancel()
                self?.readinessWatchdog = nil
                self?.isApiReady = true
                let waiters = self?.bridgeReadyWaiters ?? []
                self?.bridgeReadyWaiters.removeAll()
                waiters.forEach { $0.resume() }
                StartupTrace.markOnce("bridge.injected")
                StartupTrace.endInterval("bridge.startup", details: "result=ready")
                WalletContextManager.delegate?.bridgeIsReady()
                Task { @MainActor in PerpsStore.shared.bridgeDidBecomeReady() }
                self?.onBridgeReady?()
                self?.onBridgeReady = nil
            }
        }
    }

    private func waitUntilBridgeIsReady() async {
        guard !isApiReady else { return }
        await withCheckedContinuation { continuation in
            bridgeReadyWaiters.append(continuation)
        }
    }
    
    func stop() {
        TonConnectTrace.record("SDK bridge stopped")
        readinessWatchdog?.cancel()
        readinessWatchdog = nil
        isApiReady = false
        let waiters = bridgeReadyWaiters
        bridgeReadyWaiters.removeAll()
        waiters.forEach { $0.resume() }
        replaceWebView(nil)
    }
}

extension JSWebViewBridge {
    private func wakeInstallationDelivery() {
        guard let webView else { return }
        Task {
            do {
                _ = try await webView.callAsyncJavaScript(
                    "window.airBridge?.handleInstallationStateChange?.()", arguments: [:], contentWorld: .page
                )
            } catch {
                log.error("installation delivery was not woken: \(error, .public)")
            }
        }
    }
}

extension JSWebViewBridge: WKScriptMessageHandler { // todo: move to a separate class
    public func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        assert(Thread.isMainThread)
        nonisolated(unsafe) let body = message.body
        let messageName = message.name
        let sourceWebView = message.webView
        // A replaced web view keeps running while it has pending calls, so only the current one reaches native handlers.
        guard messageName == "log" || currentWebView(sourceWebView) != nil else { return }
        if messageName == "nativeCall",
           let data = body as? [String: Any],
           let requestNumber = data["requestNumber"] as? Int,
           let methodName = data["methodName"] as? String,
           let method = JSBridgeStorage.Method(rawValue: methodName) {
            let key = data["arg0"] as? String
            // Enqueue synchronously so storage stays ordered without waiting for update decoding.
            storage.enqueue(method, key: key, value: data["arg1"] as? String) { [weak self] result in
                Task { @MainActor in
                    guard let sourceWebView = self?.currentWebView(sourceWebView) else { return }
                    do {
                        switch result {
                        case .success(.value(let value)):
                            try await sourceWebView.nativeCallOk(requestNumber: requestNumber, result: value)
                        case .success(.keys(let keys)):
                            try await sourceWebView.nativeCallOk(requestNumber: requestNumber, result: keys)
                        case .success(.void):
                            try await sourceWebView.nativeCallOkVoid(requestNumber: requestNumber)
                        case .failure(let error):
                            log.fault("native storage failed method=\(methodName, .public) key=\(key ?? "missing", .public) error=\(error.localizedDescription, .public)")
                            try await sourceWebView.nativeCallError(requestNumber: requestNumber, error: error.localizedDescription)
                        }
                    } catch {
                        log.fault("Error injecting \(methodName) response to JavaScript: \(error)")
                    }
                }
            }
            return
        }
        updateQueue.async {
            assert(!Thread.isMainThread)
            nonisolated(unsafe) let data = body as? [String: Any]
            switch messageName {
            case "log":
                var body = body
                if let arr = body as? [Any] {
                    body = arr.map { String(describing: $0) }.joined(separator: " ")
                }
                let string = "\(body)"
                console.info("\(string, .public)", fileOnly: string.contains("POST") || string.contains("GET") || string.contains("toncenter: "))
                TonConnectTrace.recordConsoleLine(string)

            case "nativeCall":
                guard let requestNumber = data?["requestNumber"] as? Int,
                      let methodName = data?["methodName"] as? String else {
                    return
                }
                Task { @MainActor in
                    // The runtime may have been replaced while this call waited behind earlier updates.
                    guard self.currentWebView(sourceWebView) != nil else { return }

                    func completeNativeCallOk(result: sending Any?) async {
                        do {
                            _ = try await self.currentWebView(sourceWebView)?.nativeCallOk(requestNumber: requestNumber, result: result)
                        } catch {
                            log.fault("Error injecting \(methodName) response to JavaScript: \(error)")
                        }
                    }

                    switch methodName {
                    case "openWalletConnectUrl":
                        guard let value = data?["arg0"] as? String,
                              let url = URL(string: value),
                              url.scheme?.lowercased() == "https" else {
                            await completeNativeCallOk(result: false)
                            return
                        }
                        let didOpen = await UIApplication.shared.open(url)
                        await completeNativeCallOk(result: didOpen)

                    case "exportSecret":
                        guard let id = data?["arg0"] as? String, !id.isEmpty else {
                            Task {
                                do {
                                    _ = try await self.currentWebView(sourceWebView)?.nativeCallError(
                                        requestNumber: requestNumber,
                                        error: "exportSecret failed: Missing id"
                                    )
                                } catch {
                                    log.fault("Error injecting exportSecret error to JavaScript: \(error)")
                                }
                            }
                            return
                        }
                        guard let token = data?["arg1"] as? String, !token.isEmpty else {
                            Task {
                                do {
                                    _ = try await self.currentWebView(sourceWebView)?.nativeCallError(
                                        requestNumber: requestNumber,
                                        error: "exportSecret failed: Missing token"
                                    )
                                } catch {
                                    log.fault("Error injecting exportSecret error to JavaScript: \(error)")
                                }
                            }
                            return
                        }

                        Task {
                            do {
                                let secret = try await EnclaveManager.shared.exportSecret(id: id, token: EnclaveToken(token))
                                _ = try await self.currentWebView(sourceWebView)?.nativeCallOk(requestNumber: requestNumber, result: secret)
                            } catch {
                                log.error("exportSecret failed: \(error, .public)")
                                do {
                                    _ = try await self.currentWebView(sourceWebView)?.nativeCallError(
                                        requestNumber: requestNumber,
                                        error: "exportSecret failed: \(error.localizedDescription)"
                                    )
                                } catch {
                                    log.fault("Error injecting exportSecret error to JavaScript: \(error)")
                                }
                            }
                        }
                        
                    case "exchangeWithLedger":
                        guard let apdu = data?["arg0"] as? String else {
                            assertionFailure()
                            return
                        }
                        WalletCoreData.notify(event: .exchangeWithLedger(apdu: apdu, callback: { response in
                            do {
                                if response == nil {
                                    log.error("exchangeWithLedger error!")
                                }
                                _ = try await self.currentWebView(sourceWebView)?.nativeCallOk(requestNumber: requestNumber, result: response)
                            } catch {
                                log.fault("Error injecting exchangeWithLedger response to JavaScript: \(error)")
                            }
                        }))
                        
                    case "isLedgerJettonIdSupported":
                        WalletCoreData.notify(event: .isLedgerJettonIdSupported(callback: { response in
                            do {
                                if response == nil {
                                    log.error("isLedgerJettonIdSupported error!")
                                }
                                _ = try await self.currentWebView(sourceWebView)?.nativeCallOk(requestNumber: requestNumber, result: response)
                            } catch {
                                log.fault("Error injecting isLedgerJettonIdSupported response to JavaScript: \(error)")
                            }
                        }))
                        
                    case "isLedgerUnsafeSupported":
                        WalletCoreData.notify(event: .isLedgerUnsafeSupported(callback: { response in
                            do {
                                if response == nil {
                                    log.error("isLedgerUnsafeSupported error!")
                                }
                                _ = try await self.currentWebView(sourceWebView)?.callAsyncJavaScript(NATIVE_CALL_OK, arguments: [
                                    "requestNumber": requestNumber,
                                    "result": response as Any
                                ], contentWorld: .page)
                            } catch {
                                log.fault("Error injecting isLedgerJettonIdSupported response to JavaScript: \(error)")
                            }
                        }))
                        
                    case "getLedgerDeviceModel":
                        WalletCoreData.notify(event: .getLedgerDeviceModel(callback: { response in
                            do {
                                if response == nil {
                                    log.error("getLedgerDeviceModel error!")
                                }
                                let json = try? response?.json()
                                _ = try await self.currentWebView(sourceWebView)?.callAsyncJavaScript(NATIVE_CALL_OK, arguments: [
                                    "requestNumber": requestNumber,
                                    "result": json as Any,
                                ], contentWorld: .page)
                            } catch {
                                log.fault("Error injecting isLedgerJettonIdSupported response to JavaScript: \(error)")
                            }
                        }))
                        
                    case "airInstallationGetPending":
                        let installations = self.installations
                        Task { @MainActor [weak self] in
                            if await installations.collectIfNeeded() { self?.wakeInstallationDelivery() }
                        }
                        await completeNativeCallOk(result: installations.pendingDeliveries())

                    case "airInstallationAcknowledge":
                        let isAcknowledged = self.installations.acknowledge(
                            slot: data?["arg0"] as? String ?? "",
                            acknowledgementJSON: data?["arg1"] as? String ?? ""
                        )
                        await completeNativeCallOk(result: isAcknowledged)

                    default:
                        fatalError("nativeCall (\(methodName)) not defined.")
                    }
                }
                
            case "onUpdate":
                
                guard let data = (data?["update"] as? String)?.toDictionary,
                      let updateType = data["type"] as? String
                else {
                    return
                }
                TonConnectTrace.recordUpdate(type: updateType, data: data)
//                log.info("\(updateType, .public)", fileOnly: updateType == "updatingStatus")
                #if DEBUG
//                if updateType != "updatingStatus" {
//                    log.debug("onUpdate: \(updateType)")
//                    //                log.debug("\(data)")
//                }
                #endif
                switch updateType {
                case ApiAgentV2UpdateType.client.rawValue:
                    do {
                        let envelope = try JSONSerialization.decode(ApiAgentV2ClientUpdateEnvelope.self, from: data)
                        guard envelope.type == .client else { return }
                        if case .unknown = envelope.update { return }
                        WalletCoreData.notify(event: .agentV2(envelope.update))
                    } catch {
                        log.error("failed to decode Agent V2 update")
                    }

                case ApiAgentV2UpdateType.portfolioHistory.rawValue:
                    do {
                        let update = try JSONSerialization.decode(ApiAgentV2PortfolioHistoryUpdate.self, from: data)
                        guard update.type == .portfolioHistory else { return }
                    } catch {
                        log.error("failed to decode Agent V2 portfolio history update")
                    }

                case "updateAccount":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateAccount.self, from: data)
                        WalletCoreData.notify(event: .updateAccount(update))
                    } catch {
                        log.fault("failed to decode updateAccount \(error, .public)")
                    }

                case "updateAccountConfig":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateAccountConfig.self, from: data)
                        WalletCoreData.notify(event: .updateAccountConfig(update))
                    } catch {
                        log.fault("failed to decode updateAccountConfig \(error, .public)")
                    }
                    break

                case "updateAccountBanners":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateAccountBanners.self, from: data)
                        WalletCoreData.notify(event: .updateAccountBanners(update))
                    } catch {
                        log.fault("failed to decode updateAccountBanners \(error, .public)")
                    }
                    break

                case "initialActivities":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.InitialActivities.self, from: data)
                        log.info("initialActivities - \(update.accountId, .public)")
                        WalletCoreData.notify(event: .initialActivities(update))
                    } catch {
                        log.fault("failed to decode initialActivities \(error, .public)")
                    }
                    break

                case "initialAccountActivities":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.InitialAccountActivities.self, from: data)
                        log.info("initialAccountActivities - \(update.accountId, .public)")
                        WalletCoreData.notify(event: .initialAccountActivities(update))
                    } catch {
                        log.fault("failed to decode initialAccountActivities \(error, .public)")
                    }
                    
                case "updateBalances":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateBalances.self, from: data)
                        WalletCoreData.notify(event: .updateBalances(update))
                    } catch {
                        log.fault("failed to decode updateBalances \(error, .public)")
                    }
                
                case "updateCurrencyRates":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateCurrencyRates.self, from: data)
                        WalletCoreData.notify(event: .updateCurrencyRates(update))
                    } catch {
                        log.fault("failed to decode updateCurrencyRates \(error, .public)")
                    }
                
                case "updateTokens":
                    WalletCoreData.notify(event: .updateTokens(data))

                case "updateWalletVersions":
                    guard let accountId = data["accountId"] as? String else {
                        return
                    }
                    let walletVersionsData = MWalletVersionsData(dictionary: data)
                    if AccountStore.accountId != accountId {
                        return
                    }
                    AccountStore.walletVersionsData = walletVersionsData
                    WalletCoreData.notify(event: .walletVersionsDataReceived)
                    break
                case "updateSwapTokens":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateSwapTokens.self, from: data)
                        WalletCoreData.notify(event: .updateSwapTokens(update))
                    } catch {
                        log.fault("failed to decode updateSwapTokens \(error, .public)")
                    }
                    
                case "updateVesting":
                    break
                    
                case "newLocalActivities":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.NewLocalActivities.self, from: data)
                        WalletCoreData.notify(event: .newLocalActivity(update))
                    } catch {
                        log.fault("failed to decode newLocalActivities \(error, .public)")
                    }
                    
                case "newActivities":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.NewActivities.self, from: data)
                        WalletCoreData.notify(event: .newActivities(update))
                    } catch {
                        log.fault("failed to decode newActivities \(error, .public)")
                    }

                case "updateNfts":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateNfts.self, from: data)
                        WalletCoreData.notify(event: .updateNfts(update))
                    } catch {
                        log.error("failed to decode updateNfts: \(error, .public)")
                    }
                
                case "nftReceived":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.NftReceived.self, from: data)
                        WalletCoreData.notify(event: .nftReceived(update))
                    } catch {
                        log.error("failed to decode nftReceived: \(error, .public)")
                    }

                case "nftChanged":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.NftChanged.self, from: data)
                        WalletCoreData.notify(event: .nftChanged(update))
                    } catch {
                        log.error("failed to decode nftChanged: \(error, .public)")
                    }

                case "nftSent":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.NftSent.self, from: data)
                        WalletCoreData.notify(event: .nftSent(update))
                    } catch {
                        log.error("failed to decode nftSent: \(error, .public)")
                    }

                case "nftPutUpForSale":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.NftPutUpForSale.self, from: data)
                        WalletCoreData.notify(event: .nftPutUpForSale(update))
                    } catch {
                        log.error("failed to decode nftPutUpForSale: \(error, .public)")
                    }
                    
                case "updateRegion":
                    break

                case "updateStaking":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateStaking.self, from: data)
                        WalletCoreData.notify(event: .updateStaking(update))
                    } catch {
                        log.error("failed to decode updateStaking: \(error, .public)")
//                        assertionFailure()
                    }

                case "updatingStatus":
                    guard let isUpdating = data["isUpdating"] as? Bool else { return }
                    let accountId = data["accountId"] as? String ?? AccountStore.currentAccountId
                    switch data["kind"] as? String {
                    case "activities":
                        AccountStore.setUpdatingActivities(accountId: accountId, isUpdating: isUpdating)
                    case "balance":
                        AccountStore.setUpdatingBalance(accountId: accountId, isUpdating: isUpdating)
                    default:
                        return
                    }
                    log.info("updatingStatus \(data["kind"] ?? "?", .public)=\(isUpdating) account=\(accountId, .public)", fileOnly: true)
                    WalletCoreData.notify(event: .updatingStatusChanged)
                    break
                case "updateConfig":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateConfig.self, from: data)
//                        update.isLimited = true
                        ConfigStore.shared.config = update
                    } catch {
                        log.error("failed to decode updateConfig: \(error, .public)")
                    }
                    break
                case "dappLoading":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.DappLoading.self, from: data)
                        WalletCoreData.notify(event: .dappLoading(update))
                    } catch {
                        log.error("dappLoading: \(error, .public)")
                    }
                    break
                case "dappAlreadyConnected":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.DappAlreadyConnected.self, from: data)
                        WalletCoreData.notify(event: .dappAlreadyConnected(update))
                    } catch {
                        log.error("dappAlreadyConnected: \(error, .public)")
                    }
                    break
                case "dappDisconnected":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.DappDisconnected.self, from: data)
                        WalletCoreData.notify(event: .dappDisconnected(update))
                    } catch {
                        log.error("dappDisconnected: \(error, .public)")
                    }
                    break
                case "dappConnect":
                    do {
                        let dappConnect = try JSONSerialization.decode(ApiUpdate.DappConnect.self, from: data)
                        WalletCoreData.notify(event: .dappConnect(request: dappConnect))
                    } catch {
                        log.error("dappConnect: \(error, .public)")
                    }
                case "dappConnectComplete":
                    DappsStore.updateDappCount()
                case "dappSendTransactions":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.DappSendTransactions.self, from: data)
                        WalletCoreData.notify(event: .dappSendTransactions(value))
                    } catch {
                        log.fault("dappSendTransactions decode failed: \(error, .public)")
                        assertionFailure("dappSendTransactions decode failed: \(error)")
                    }
                case "dappSignData":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.DappSignData.self, from: data)
                        WalletCoreData.notify(event: .dappSignData(value))
                    } catch {
                        log.fault("dappSignData decode failed: \(error, .public)")
                        assertionFailure("dappSignData decode failed: \(error)")
                    }

                case "walletConnectPayLoading":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayLoading.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayLoading(value))
                    } catch {
                        log.fault("walletConnectPayLoading decode failed: \(error, .public)")
                    }
                case "walletConnectPayCloseLoading":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayCloseLoading.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayCloseLoading(value))
                    } catch {
                        log.fault("walletConnectPayCloseLoading decode failed: \(error, .public)")
                    }
                case "walletConnectPaySignTransaction":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPaySignTransaction.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPaySignTransaction(value))
                    } catch {
                        log.fault("walletConnectPaySignTransaction decode failed: \(error, .public)")
                        assertionFailure("walletConnectPaySignTransaction decode failed: \(error)")
                    }
                case "walletConnectPaySignTransactionComplete":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPaySignTransactionComplete.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPaySignTransactionComplete(value))
                    } catch {
                        log.fault("walletConnectPaySignTransactionComplete decode failed: \(error, .public)")
                    }
                case "walletConnectPaySignData":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPaySignData.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPaySignData(value))
                    } catch {
                        log.fault("walletConnectPaySignData decode failed: \(error, .public)")
                        assertionFailure("walletConnectPaySignData decode failed: \(error)")
                    }
                case "walletConnectPaySignDataComplete":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPaySignDataComplete.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPaySignDataComplete(value))
                    } catch {
                        log.fault("walletConnectPaySignDataComplete decode failed: \(error, .public)")
                    }
                case "walletConnectPayDataCollection":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayDataCollection.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayDataCollection(value))
                    } catch {
                        log.fault("walletConnectPayDataCollection decode failed: \(error, .public)")
                        assertionFailure("walletConnectPayDataCollection decode failed: \(error)")
                    }
                case "walletConnectPayDataCollectionComplete":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayDataCollectionComplete.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayDataCollectionComplete(value))
                    } catch {
                        log.fault("walletConnectPayDataCollectionComplete decode failed: \(error, .public)")
                    }
                case "walletConnectPayOptionSelection":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayOptionSelection.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayOptionSelection(value))
                    } catch {
                        log.fault("walletConnectPayOptionSelection decode failed: \(error, .public)")
                        assertionFailure("walletConnectPayOptionSelection decode failed: \(error)")
                    }
                case "walletConnectPayOptionSelectionComplete":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayOptionSelectionComplete.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayOptionSelectionComplete(value))
                    } catch {
                        log.fault("walletConnectPayOptionSelectionComplete decode failed: \(error, .public)")
                    }
                case "walletConnectPayProcessing":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayProcessing.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayProcessing(value))
                    } catch {
                        log.fault("walletConnectPayProcessing decode failed: \(error, .public)")
                        assertionFailure("walletConnectPayProcessing decode failed: \(error)")
                    }
                case "walletConnectPayPaymentComplete":
                    do {
                        let value = try JSONSerialization.decode(ApiUpdate.WalletConnectPayPaymentComplete.self, from: data)
                        WalletCoreData.notify(event: .walletConnectPayPaymentComplete(value))
                    } catch {
                        log.fault("walletConnectPayPaymentComplete decode failed: \(error, .public)")
                        assertionFailure("walletConnectPayPaymentComplete decode failed: \(error)")
                    }

                case "dappDisconnect":
                    if let accountId = data["accountId"] as? String, let origin = data["url"] as? String {
                        WalletCoreData.notify(event: .dappDisconnect(accountId: accountId, origin: origin))
                    }
                case "updateDapps":
                    WalletCoreData.notify(event: .updateDapps)

                case "dappTransferComplete":
                    break

                case "dappSignDataComplete":
                    break

                case "dappCloseLoading":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.DappCloseLoading.self, from: data)
                        WalletCoreData.notify(event: .dappCloseLoading(update))
                    } catch {
                        log.error("dappCloseLoading: \(error, .public)")
                    }

                case "dappRequestSettled":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.DappRequestSettled.self, from: data)
                        WalletCoreData.notify(event: .dappRequestSettled(update))
                    } catch {
                        log.error("dappRequestSettled: \(error, .public)")
                    }
                    
                case "updateAccountDomainData":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateAccountDomainData.self, from: data)
                        WalletCoreData.notify(event: .updateAccountDomainData(update))
                    } catch {
                        log.fault("failed to decode updateAccountDomainData \(error, .public)")
                    }

                case "showError":
                    if let error = data["error"] as? String {
                        let error = SdkError.apiReturnedError(error: error, context: nil)
                        Task { @MainActor in
                            AppActions.showError(error: error)
                        }
                    }

                case "tonConnectOnline":
                    break

                case "updatePerpsPositions":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdatePerpsPositions.self, from: data)
                        WalletCoreData.notify(event: .updatePerpsPositions(update))
                    } catch {
                        log.error("updatePerpsPositions: \(error, .public)")
                    }

                case "updatePerpsPositionsUnavailable":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdatePerpsPositionsUnavailable.self, from: data)
                        WalletCoreData.notify(event: .updatePerpsPositionsUnavailable(update))
                    } catch {
                        log.error("updatePerpsPositionsUnavailable: \(error, .public)")
                    }

                case "updateOperations":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdateOperations.self, from: data)
                        WalletCoreData.notify(event: .updateOperations(update))
                    } catch {
                        log.error("updateOperations: \(error, .public)")
                    }

                case "updatePerpsAssets":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdatePerpsAssets.self, from: data)
                        WalletCoreData.notify(event: .updatePerpsAssets(update))
                    } catch {
                        log.error("updatePerpsAssets: \(error, .public)")
                    }

                case "updatePerpsPrices":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.UpdatePerpsPrices.self, from: data)
                        WalletCoreData.notify(event: .updatePerpsPrices(update))
                    } catch {
                        log.error("updatePerpsPrices: \(error, .public)")
                    }

                case "perpsOperationUpdated":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.PerpsOperationUpdated.self, from: data)
                        WalletCoreData.notify(event: .perpsOperationUpdated(update))
                    } catch {
                        log.error("perpsOperationUpdated: \(error, .public)")
                    }

                case "perpsPositionBuildComplete", "perpsDepositSubmitted", "perpsExecuteComplete", "perpsExecuteFailed",
                     "positionClosed", "walletWithdraw":
                    // Shared with the web flow. Native orders track their operation ID
                    // through PerpsStore; these legacy events have no operation ID.
                    break
                    
                case "incorrectTime":
                    break
                    
                case "openUrl":
                    do {
                        let update = try JSONSerialization.decode(ApiUpdate.OpenUrl.self, from: data)
                        if update.isExternal == true && update.url == "tg://resolve" {
                            DispatchQueue.main.async {
                                UIApplication.shared.open(URL(string: "tg://resolve")!)
                            }
                        }
                        break
                    } catch {
                        log.error("openUrl: \(error, .public)")
                    }
                    
                case let updateType where WalletCoreAddons.handleUpdate(type: updateType, object: data):
                    break

                default:
                    log.error("UNKNOWN UPDATE DATA TYPE: \(updateType, .public)")
                    assertionFailure()
                    break
                }
                break
            default:
                fatalError()
                break
            }
        }
    }
}

extension JSWebViewBridge: WKNavigationDelegate, WKUIDelegate {
    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        TonConnectTrace.record("SDK page loaded")
        WalletCoreData.setLockdownModeEnabled(webView.configuration.defaultWebpagePreferences.isLockdownModeEnabled)
        injectIfNeeded()
    }
    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        log.error("SDK page navigation failed: \(error, .public)")
        TonConnectTrace.record("SDK page navigation failed: \(error.localizedDescription)")
    }
    public func webView(_ webView: WKWebView,
                        didFailProvisionalNavigation navigation: WKNavigation!,
                        withError error: any Error) {
        log.error("SDK page failed to load: \(error, .public)")
        TonConnectTrace.record("SDK page failed to load: \(error.localizedDescription)")
    }
    
    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        return .allow
    }
    
    public func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        return .allow
    }
    
    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log.error("WebView terminated, reloading...")
        TonConnectTrace.record("SDK web content process terminated, recreating the web view")
        recreateWebView {
            Task {
                try? await AccountStore.reactivateCurrentAccount()
            }
        }
    }
}

fileprivate extension WKWebView {
    func nativeCallOk(requestNumber: Int, result: sending Any?) async throws {
        _ = try await callAsyncJavaScript(NATIVE_CALL_OK, arguments: [
            "requestNumber": requestNumber,
            "result": result as Any
        ], contentWorld: .page)
    }
    
    func nativeCallOkVoid(requestNumber: Int) async throws {
        _ = try await callAsyncJavaScript(NATIVE_CALL_OK_VOID, arguments: [
            "requestNumber": requestNumber
        ], contentWorld: .page)
    }

    func nativeCallError(requestNumber: Int, error: String) async throws {
        _ = try await callAsyncJavaScript(NATIVE_CALL_ERROR, arguments: [
            "requestNumber": requestNumber,
            "error": error,
        ], contentWorld: .page)
    }
}
