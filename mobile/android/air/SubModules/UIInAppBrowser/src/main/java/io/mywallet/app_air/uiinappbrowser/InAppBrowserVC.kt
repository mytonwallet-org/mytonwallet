package io.mywallet.app_air.uiinappbrowser

import android.Manifest
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Message
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.animation.AccelerateDecelerateInterpolator
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.animation.doOnEnd
import androidx.core.content.ContextCompat.checkSelfPermission
import androidx.core.graphics.toColorInt
import androidx.core.graphics.withTranslation
import androidx.core.net.toUri
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.extensions.asImage
import io.mywallet.app_air.uicomponents.extensions.captureHardwareImage
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.startActivityCatching
import io.mywallet.app_air.uicomponents.helpers.CubicBezierInterpolator
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uiinappbrowser.helpers.IABDarkModeStyleHelpers
import io.mywallet.app_air.uiinappbrowser.views.InAppBrowserTopBarView
import io.mywallet.app_air.uiinappbrowser.views.TitleSnapshot
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.isBrightColor
import io.mywallet.app_air.walletbasecontext.utils.toUriOrNull
import io.mywallet.app_air.walletcontext.DeeplinkOpenSource
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.InAppBrowserDeeplinkHelpers
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.EvmConnectHelper
import io.mywallet.app_air.walletcore.helpers.TonConnectHelper
import io.mywallet.app_air.walletcore.helpers.TonConnectInjectedInterface
import io.mywallet.app_air.walletcore.helpers.WalletConnectHelper
import io.mywallet.app_air.walletcore.models.IInAppBrowser
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.MExploreHistory
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ExploreHistoryStore
import java.net.URL
import java.net.URLEncoder
import java.util.Locale
import java.util.regex.Pattern
import kotlin.math.max

const val FETCH_FAV_ICON_URL_JS = """
(function() {
    function absoluteUrl(url) {
        try { return new URL(url, document.baseURI).href; }
        catch (e) { return url; }
    }

    var links = Array.from(document.querySelectorAll(
        'link[rel*="icon"], link[rel="mask-icon"], link[rel="apple-touch-icon"]'
    ));
    if (links.length === 0) {
        return absoluteUrl('/favicon.ico');
    }

    var best = links.map(link => {
        let sizes = link.getAttribute('sizes');
        let size = 0;
        if (sizes && /\d+x\d+/.test(sizes)) {
            size = parseInt(sizes.split('x')[0]);
        } else if (link.rel.includes('apple-touch-icon')) {
            size = 180;
        } else {
            size = 16;
        }
        return { href: absoluteUrl(link.href), size };
    }).sort((a, b) => b.size - a.size)[0];
    return best ? best.href : null;
})();
"""

private const val FETCH_HEADER_COLOR_JS = """
(function () {
  function rgbToHex(color) {
    if (!color) return null;

    if (color.startsWith('#')) {
      return color.toLowerCase();
    }

    const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
    if (!match) return null;

    if (match[4] !== undefined && parseFloat(match[4]) === 0) return null;

    const r = parseInt(match[1]).toString(16).padStart(2, '0');
    const g = parseInt(match[2]).toString(16).padStart(2, '0');
    const b = parseInt(match[3]).toString(16).padStart(2, '0');

    return '#' + r + g + b;
  }

  var themeMetas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < themeMetas.length; i++) {
    var meta = themeMetas[i];
    var media = meta.getAttribute('media');
    if (media && !window.matchMedia(media).matches) continue;
    var hex = rgbToHex(meta.content);
    if (hex) return hex;
  }

  var els = Array.from(document.querySelectorAll('html, body, header, nav, .navbar')).reverse();
  for (var i = 0; i < els.length; i++) {
    var hex = rgbToHex(getComputedStyle(els[i]).backgroundColor);
    if (hex) return hex;
  }

  return null;
})();
"""

private const val OBSERVE_THEME_COLOR_JS = """
(function() {
  if (window._mtwThemeObserver) return;
  window._mtwThemeObserver = true;

  var pending = null;
  function notify() {
    if (pending) return;
    pending = setTimeout(function() {
      pending = null;
      _mtwThemeBridge.onThemeColorChanged();
    }, 100);
  }

  var headObserver = new MutationObserver(notify);
  if (document.head) {
    headObserver.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ['content'] });
  }

  var rootObserver = new MutationObserver(notify);
  rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode'] });
  if (document.body) {
    rootObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-mode'] });
  }

  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', notify);
  }
})();
"""

// WebChromeClient cannot identify the frame that opened a popup. Keep main-frame app links
// on the normal WebView navigation path, where Android supplies the frame and gesture.
private const val APP_LINK_TARGET_JS = """
(function() {
  if (window._mtwAppLinkTargetInstalled) return;
  window._mtwAppLinkTargetInstalled = true;
  document.addEventListener('click', function(event) {
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    const target = (link.getAttribute('target') || '').toLowerCase();
    if (!target || target === '_self' || target === '_top' || target === '_parent') return;
    let protocol;
    try {
      protocol = new URL(link.getAttribute('href'), document.baseURI).protocol;
    } catch (e) {
      return;
    }
    if (!/^(https?|about|blob|data|file|javascript):$/i.test(protocol)) {
      link.setAttribute('target', '_self');
    }
  }, true);
})();
"""

// A tapped navigation that ends in a 204 response never commits or fails, so its tap must stop
// counting for the page's later navigations; a slow network still gets its redirects in
private const val USER_NAVIGATION_TIMEOUT_MS = 30_000L

/** The same page however it is written: scheme and host in any case, and an empty path as `/` */
private fun Uri.normalized(): Uri = if (!isHierarchical) {
    this
} else {
    buildUpon()
        .scheme(scheme?.lowercase(Locale.US))
        .encodedAuthority(encodedAuthority?.lowercase(Locale.US))
        .encodedPath(encodedPath?.ifEmpty { "/" } ?: "/")
        .build()
}

private const val ORIGIN_PERMISSION_CAMERA = "camera"
private const val ORIGIN_PERMISSION_MICROPHONE = "microphone"
private const val ORIGIN_PERMISSION_GEOLOCATION = "geolocation"

@SuppressLint("ViewConstructor")
class InAppBrowserVC(context: Context, val config: InAppBrowserConfig) :
    WViewController(context),
    IInAppBrowser,
    WalletCore.EventObserver {

    @Suppress("PropertyName")
    override val TAG = "InAppBrowser"

    private var lastTitle: String = config.title ?: URL(config.url).host

    override val isSwipeBackAllowed = false

    var tabPreview: Bitmap? = null
        private set

    var tabHeader: Bitmap? = null
        private set
    var tabHeaderActions: Bitmap? = null
        private set
    var tabTitleSnapshot: TitleSnapshot? = null
        private set
    val tabTitle: String get() = topBar.displayTitle ?: lastTitle
    val tabIcon: Bitmap? get() = topBar.iconSnapshot()
    val tabBarColor: Int get() = topBackgroundColor ?: WColor.SecondaryBackground.color
    val tabBarIsDark: Boolean? get() = topBar.overrideThemeIsDark
    val tabBarHeight: Int
        get() = (
            if (config.options.isNullOrEmpty()) {
                WNavigationBar.DEFAULT_HEIGHT_TINY
            } else {
                WNavigationBar.DEFAULT_HEIGHT
            }
            ).dp

    override val coversMinimizedBrowser = true

    override val topBarConfiguration = super.topBarConfiguration.copy(blurRootView = null)
    override val topBlurViewGuideline: View
        get() = topBar
    override val ignoreSideGuttering = true

    private var savedInExploreVisitedHistory = false
    private var hasPageIcon = false
    private var shouldClearHistoryOnLoad = false

    /** The https page the user tapped through to: a server redirect of it to an app counts as that tap */
    private var userNavigationUrl: String? = null
    private var userNavigationTime = 0L

    /** The `intent:` fallback page last loaded without a tap: loading it again would loop */
    private var lastIntentFallbackUrl: String? = null

    private fun setUserNavigation(url: String?) {
        userNavigationUrl = url
        userNavigationTime = SystemClock.uptimeMillis()
        if (url != null) lastIntentFallbackUrl = null
    }

    private val isUserNavigationRedirect: Boolean
        get() = userNavigationUrl != null &&
            SystemClock.uptimeMillis() - userNavigationTime < USER_NAVIGATION_TIMEOUT_MS
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private val grantedPermissionsByOrigin = mutableMapOf<String, MutableSet<String>>()

    private val themeColorBridge = object {
        @JavascriptInterface
        fun onThemeColorChanged() {
            webView.post { setBarColorBasedOnContent() }
        }
    }

    private val topBar: InAppBrowserTopBarView by lazy {
        InAppBrowserTopBarView(
            this,
            options = config.options,
            selectedOption = config.selectedOption,
            optionsOnTitle = config.optionsOnTitle,
            minimizeStarted = { onReady ->
                barBackgroundAnimator?.end()
                barBackgroundAnimator = null
                updateSystemBarColors()
                pendingWebViewReveal = null
                topBar.withTitleHidden {
                    tabHeader = topBar.withActionsHidden { captureTopBar() }
                    tabHeaderActions = captureTopBar()
                }
                tabTitleSnapshot = topBar.titleSnapshot()?.let {
                    it.copy(top = it.top - topBarCaptureInset)
                }
                webViewContainer.captureHardwareImage { bitmap ->
                    tabPreview = bitmap
                    webViewScreenShot.setImageBitmap(bitmap ?: webViewContainer.asImage())
                    showWebViewScreenShot()
                    webView.visibility = View.GONE
                    onReady()
                }
            },
            minimizeFinished = {
                topReversedCornerView?.setBlurOverlayColor(null)
                bottomReversedCornerView?.setBlurOverlayColor(null)
            },
            maximizeStarted = {
                topReversedCornerView?.setBlurOverlayColor(topBackgroundColor)
                bottomReversedCornerView?.setBlurOverlayColor(topBackgroundColor)
            },
            maximizeFinished = {
                pendingBarColor?.let {
                    pendingBarColor = null
                    animateBarBackground(it.color)
                }
                updateSystemBarColors()
                view.post { revealWebView() }
            }
        ).apply {
            updateTitle(lastTitle, animated = false)
            config.thumbnail?.let {
                setIconUrl(it)
            }
        }
    }

    override val shouldDisplayBottomBar = true
    override val forceBlurBottomView = true

    private val webViewScreenShot: AppCompatImageView by lazy {
        ScreenshotImageView(context).apply {
            id = View.generateViewId()
        }
    }

    val webView: WebView by lazy {
        val wv = WebView(context)
        wv.id = View.generateViewId()
        wv.settings.javaScriptEnabled = true
        wv.settings.domStorageEnabled = true
        wv.settings.setSupportMultipleWindows(true)
        wv.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            setUserNavigation(null)
            try {
                val request = DownloadManager.Request(url.toUri()).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)

                    val cookie = CookieManager.getInstance().getCookie(url)
                    if (!cookie.isNullOrEmpty()) addRequestHeader("Cookie", cookie)

                    setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
                    )

                    val filename = URLUtil.guessFileName(url, contentDisposition, mimetype)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename)
                }

                val dm =
                    webView.context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
            } catch (_: Throwable) {
            }
        }
        wv.setWebViewClient(object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                val hasGesture = request.hasGesture()
                // A frame the user did not tap, such as an ad, may open neither an app nor a wallet deeplink.
                // A tapped one may, but never moves the whole tab to an `intent:` link's fallback page
                if (!request.isForMainFrame) {
                    return shouldOverride(
                        url,
                        mayOpenApp = hasGesture,
                        mayHandleDeeplink = hasGesture,
                        mayLoadFallback = false
                    )
                }
                val fromGesture =
                    hasGesture || (request.isRedirect && isUserNavigationRedirect)
                if (!fromGesture && request.url.scheme.equals("intent", ignoreCase = true)) {
                    // As in Chrome: without a tap no app opens, but the link's web page still loads
                    setUserNavigation(null)
                    if (!loadIntentBrowserFallback(url, isTapless = true)) showUnopenedFirstLoad()
                    return true
                }
                val outcome = route(url, mayOpenApp = fromGesture)
                if (outcome == RouteOutcome.REFUSED) showUnopenedFirstLoad()
                val handled = outcome != RouteOutcome.WEB_VIEW
                setUserNavigation(
                    url.takeIf { fromGesture && !handled && request.url.scheme == "https" }
                )
                return handled
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) setUserNavigation(null)
                super.onReceivedError(view, request, error)
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                setUserNavigation(null)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                // WebView reports the URL it loads in canonical form, such as with a trailing slash
                if (url?.toUriOrNull()?.normalized() !=
                    userNavigationUrl?.toUriOrNull()?.normalized()
                ) {
                    setUserNavigation(null)
                }
                if (url != null && handleStartedCustomSchemeNavigation(view, url)) {
                    return
                }
                applyTopBarColorInitial()
                if (config.injectDarkModeStyles) IABDarkModeStyleHelpers.applyOn(webView)
                injectDappConnectBridge()
                // Before the page is loaded, so that a tap on an app link works at once
                view?.evaluateJavascript(APP_LINK_TARGET_JS, null)
                super.onPageStarted(view, url, favicon)
            }

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
                shouldOverride(url, mayOpenApp = false)

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                view?.evaluateJavascript(APP_LINK_TARGET_JS, null)
                injectDappConnectBridge()
                if (shouldClearHistoryOnLoad) {
                    shouldClearHistoryOnLoad = false
                    webView.clearHistory()
                }
                topBar.updateBackButton(true)
                // Prev method call may not work sometimes, so let's reset dark mode styles.
                if (config.injectDarkModeStyles) IABDarkModeStyleHelpers.applyOn(webView)

                if (config.thumbnail == null && !hasPageIcon) loadPageIconUrl()
                if (config.saveInVisitedHistory && !savedInExploreVisitedHistory) {
                    savedInExploreVisitedHistory = true
                    saveInExploreVisitedHistory()
                }
                if (config.topBarColorMode == InAppBrowserConfig.TopBarColorMode.CONTENT_BASED) {
                    setBarColorBasedOnContent()
                    webView.evaluateJavascript(OBSERVE_THEME_COLOR_JS, null)
                    // Re-check after SPA hydration
                    webView.postDelayed({ setBarColorBasedOnContent() }, 1000)
                }
            }
        })
        if (config.allowDownloads) {
            wv.setDownloadListener { url, _, _, _, _ ->
                setUserNavigation(null)
                val configUri = config.url.toUriOrNull() ?: return@setDownloadListener
                val downloadUri = url.toUriOrNull() ?: return@setDownloadListener
                if (downloadUri.scheme != configUri.scheme || downloadUri.host != configUri.host) {
                    return@setDownloadListener
                }
                window?.startActivityCatching(Intent(Intent.ACTION_VIEW, downloadUri))
            }
        }
        wv.setBackgroundColor(0)
        wv.setWebChromeClient(object : WebChromeClient() {
            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                if (!isUserGesture || view == null) return false
                val handler = Handler(context.mainLooper) { message ->
                    val url = message.data.getString("url")
                    if (url != null && url.toUri().scheme.equals("https", ignoreCase = true)) {
                        // `loadUrl` reports no tap, so its server redirect to an app counts as this one
                        setUserNavigation(url)
                        view.loadUrl(url)
                    } else if (url != null) {
                        // A wallet deeplink still opens; other apps open only from the page's own navigation
                        shouldOverride(url, mayOpenApp = false)
                    }
                    true
                }
                view.requestFocusNodeHref(handler.obtainMessage())
                return false
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                request?.let {
                    handlePermissionRequest(it)
                }
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?
            ) {
                if (origin == null || callback == null) {
                    callback?.invoke(origin, false, false)
                    return
                }
                handleGeolocationPermissionRequest(origin, callback)
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                if (filePathCallback == null) {
                    return false
                }
                return openFileChooser(filePathCallback, fileChooserParams)
            }

            override fun onReceivedTitle(view: WebView?, title: String?) {
                super.onReceivedTitle(view, title)
                if (config.title != null || title == lastTitle || config.options != null) return
                lastTitle = title ?: URL(config.url).host
                topBar.updateTitle(lastTitle, animated = true)
            }

            override fun onReceivedIcon(view: WebView?, icon: Bitmap?) {
                super.onReceivedIcon(view, icon)
                if (config.thumbnail != null) return
                hasPageIcon = icon != null
                topBar.setIconBitmap(icon)
            }
        })
        wv.alpha = 0f
        wv.visibility = View.GONE
        wv
    }

    val injectedInterface: TonConnectInjectedInterface? by lazy {
        try {
            if (config.injectDappConnect && TonConnectInjectedInterface.isSupported) {
                TonConnectInjectedInterface(
                    webView = webView,
                    accountId = AccountStore.activeAccountId ?: return@lazy null,
                    showError = { error ->
                        showAlert(
                            LocaleController.getString("Error"),
                            error
                        )
                    },
                    openNonWebUrl = { url -> shouldOverride(url, mayOpenApp = false) },
                    // A recent tap must not make this load's redirect to an app count as one
                    onPageLoadUrl = { setUserNavigation(null) }
                )
            } else {
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun handleStartedCustomSchemeNavigation(view: WebView?, url: String): Boolean {
        val scheme = url.toUriOrNull()?.scheme?.lowercase(Locale.US) ?: return false
        if (scheme == "http" || scheme == "https") {
            return false
        }
        if (!shouldOverride(url, mayOpenApp = false)) {
            return false
        }

        view?.stopLoading()
        return true
    }

    private fun shouldOverride(
        url: String,
        mayOpenApp: Boolean,
        mayHandleDeeplink: Boolean = true,
        mayLoadFallback: Boolean = true
    ): Boolean = route(url, mayOpenApp, mayHandleDeeplink, mayLoadFallback) != RouteOutcome.WEB_VIEW

    private enum class RouteOutcome {
        /** The web view loads the link */
        WEB_VIEW,

        /** An app, the wallet or the link's fallback page took the link */
        HANDLED,

        /** Nothing took the link: the page stays as it was, and a tab with no page yet says why it is empty */
        REFUSED
    }

    private fun route(
        url: String,
        mayOpenApp: Boolean,
        mayHandleDeeplink: Boolean = true,
        mayLoadFallback: Boolean = true
    ): RouteOutcome {
        // The wallet takes its own offramp link back by design
        if (InAppBrowserDeeplinkHelpers.checkIsInAppBrowserOfframpSelfDeeplink(url)) {
            return RouteOutcome.HANDLED
        }
        var isDeeplinkHandled = false
        val decision = InAppBrowserUrlRoutingDecision.resolve(url, mayOpenApp) { link, source ->
            mayHandleDeeplink && handleInAppBrowserDeeplink(link, source).also {
                isDeeplinkHandled = it
            }
        }
        val isHandled = when (decision) {
            InAppBrowserUrlRoutingDecision.ALLOW_WEB_VIEW -> return RouteOutcome.WEB_VIEW

            InAppBrowserUrlRoutingDecision.CONSUME -> isDeeplinkHandled

            // Without an app the link is refused rather than loaded: the web view would show an error
            InAppBrowserUrlRoutingDecision.OPEN_DIAL_INTENT -> openDialIntent(url)

            InAppBrowserUrlRoutingDecision.OPEN_SMS_INTENT -> openSmsIntent(url)

            InAppBrowserUrlRoutingDecision.OPEN_SYSTEM_VIEW_INTENT -> openSystemViewIntent(url)

            InAppBrowserUrlRoutingDecision.OPEN_INTENT_URI -> openIntentUri(url, mayLoadFallback)

            InAppBrowserUrlRoutingDecision.OPEN_APP_INTENT ->
                openAppIntent(Intent(Intent.ACTION_VIEW, url.toUri()))
        }
        return if (isHandled) RouteOutcome.HANDLED else RouteOutcome.REFUSED
    }

    /**
     * A tab whose first load leads nowhere, such as a redirect to an app that is not installed, says why it stays
     * empty. Once a page has committed, the link just does nothing and the page stays.
     */
    private fun showUnopenedFirstLoad() {
        if (webView.copyBackForwardList().currentItem != null) return
        showAlert(
            LocaleController.getString("Error"),
            LocaleController.getString("Cannot open this page in the app")
        )
    }

    /** Opens the app of an `intent:` link, or its `https` fallback page in the web view when no app opens it */
    private fun openIntentUri(url: String, mayLoadFallback: Boolean): Boolean {
        val intent =
            runCatching { Intent.parseUri(url, Intent.URI_INTENT_SCHEME) }.getOrNull()
                ?: return false
        val data = intent.data
        if (data != null &&
            InAppBrowserUrlRoutingDecision.allowsIntentTarget(data.scheme, intent.`package`)
        ) {
            val appIntent = Intent(Intent.ACTION_VIEW, data).setPackage(intent.`package`)
            if (openAppIntent(appIntent)) return true
        }
        return mayLoadFallback && loadIntentBrowserFallback(intent)
    }

    /** Whether the link's fallback page loads */
    private fun loadIntentBrowserFallback(url: String, isTapless: Boolean): Boolean =
        runCatching { Intent.parseUri(url, Intent.URI_INTENT_SCHEME) }.getOrNull()
            ?.let { loadIntentBrowserFallback(it, isTapless) } == true

    private fun loadIntentBrowserFallback(intent: Intent, isTapless: Boolean = false): Boolean {
        val fallbackUrl = InAppBrowserUrlRoutingDecision.intentBrowserFallbackUrl(
            intent.getStringExtra("browser_fallback_url")
        ) ?: return false
        if (isTapless) {
            // A page whose fallback opens the same intent again would reload forever
            if (fallbackUrl == lastIntentFallbackUrl) return false
            lastIntentFallbackUrl = fallbackUrl
        }
        webView.loadUrl(fallbackUrl)
        return true
    }

    /** An external link must never relaunch this wallet as its own caller. */
    private fun openAppIntent(intent: Intent): Boolean = try {
        intent.addCategory(Intent.CATEGORY_BROWSABLE)
        val ownPackage = context.packageName
        val opensThisApp = intent.`package` == ownPackage ||
            context.packageManager.queryIntentActivities(intent, 0)
                .any { it.activityInfo.packageName == ownPackage }
        val currentWindow = window
        if (opensThisApp || currentWindow == null) {
            false
        } else {
            currentWindow.startActivity(intent)
            true
        }
    } catch (_: Exception) {
        false
    }

    private fun injectDappConnectBridge() {
        injectedInterface?.let {
            webView.evaluateJavascript(TonConnectHelper.injectBridge(), null)
            webView.evaluateJavascript(TonConnectHelper.inject(), null)
            webView.evaluateJavascript(WalletConnectHelper.inject(), null)
            webView.evaluateJavascript(EvmConnectHelper.inject(), null)
        }
    }

    private fun handleInAppBrowserDeeplink(url: String, source: DeeplinkOpenSource): Boolean =
        WalletContextManager.delegate?.get()?.handleDeeplink(url, source) == true

    private fun openDialIntent(url: String): Boolean = try {
        val intent = Intent(Intent.ACTION_DIAL)
        intent.data = url.toUri()
        window?.startActivity(intent)
        true
    } catch (_: android.content.ActivityNotFoundException) {
        false
    }

    private fun openSystemViewIntent(url: String): Boolean = try {
        val intent = Intent(Intent.ACTION_VIEW)
        intent.data = url.toUri()
        window?.startActivity(intent)
        true
    } catch (_: android.content.ActivityNotFoundException) {
        false
    }

    private fun openSmsIntent(url: String): Boolean = try {
        val intent = Intent(Intent.ACTION_VIEW)
        val parmIndex = url.indexOf('?')
        val address = if (parmIndex == -1) {
            url.substring(4)
        } else {
            url.substring(4, parmIndex).also {
                val uri = url.toUriOrNull()
                val query = uri?.query
                if (query != null && query.startsWith("body=")) {
                    intent.putExtra("sms_body", query.substring(5))
                }
            }
        }

        intent.setDataAndType(
            "sms:$address".toUriOrNull(),
            "vnd.android-dir/mms-sms"
        )
        intent.putExtra("address", address)
        window?.startActivity(intent)
        true
    } catch (_: android.content.ActivityNotFoundException) {
        false
    }

    private val webViewContainer = WFrameLayout(context).apply {
        addView(webView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    override fun setupViews() {
        super.setupViews()

        addWebView()
        view.addView(topBar, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        view.setConstraints {
            toTop(topBar)
            toCenterX(topBar)
        }

        applyTopBarColorInitial()

        injectedInterface?.install()

        if (config.topBarColorMode == InAppBrowserConfig.TopBarColorMode.CONTENT_BASED) {
            webView.addJavascriptInterface(themeColorBridge, THEME_BRIDGE_INTERFACE)
        }

        // The app opened this page: a server redirect of it to an app counts as the user's tap
        setUserNavigation(config.url)
        webView.loadUrl(config.url)

        updateTheme()

        WalletCore.registerObserver(this)
    }

    override fun navigate(url: String) {
        shouldClearHistoryOnLoad = true
        topBar.setIconBitmap(null)
        hasPageIcon = false
        config.thumbnail = null
        setUserNavigation(url)
        webView.loadUrl(url)
    }

    private var isFirstAppearance = true
    override fun viewDidAppear() {
        super.viewDidAppear()
        updateSystemBarColors()

        if (isFirstAppearance) {
            isFirstAppearance = false
            webView.visibility = View.VISIBLE
            webView.fadeIn(AnimationConstants.VERY_QUICK_ANIMATION)
        }
    }

    override fun viewDidEnterForeground() {
        super.viewDidEnterForeground()

        revealWebView()
        updateSystemBarColors()
    }

    // Status bar height cropped from header captures.
    private val topBarCaptureInset get() = navigationController?.getSystemBars()?.top ?: 0

    private fun captureTopBar(): Bitmap? {
        val full = topBar.asImage() ?: return null
        val topInset = topBarCaptureInset.coerceIn(0, full.height - 1)
        if (topInset == 0) return full
        val cropped = Bitmap.createBitmap(full, 0, topInset, full.width, full.height - topInset)
        full.recycle()
        return cropped
    }

    private var pendingWebViewReveal: Any? = null

    // Keeps the screenshot until the WebView has drawn.
    private fun revealWebView() {
        webView.visibility = View.VISIBLE
        val reveal = Any()
        pendingWebViewReveal = reveal
        webView.postVisualStateCallback(
            0,
            object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) {
                    if (pendingWebViewReveal !== reveal) return
                    webView.postOnAnimation {
                        if (pendingWebViewReveal !== reveal) return@postOnAnimation
                        pendingWebViewReveal = null
                        webViewScreenShot.fadeOut(AnimationConstants.QUICK_ANIMATION) {
                            webViewScreenShot.visibility = View.GONE
                            webViewScreenShot.alpha = 1f
                        }
                    }
                }
            }
        )
    }

    private fun showWebViewScreenShot() {
        webViewScreenShot.animate().cancel()
        webViewScreenShot.alpha = 1f
        webViewScreenShot.visibility = View.VISIBLE
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        pendingWebViewReveal = null
        updateSystemBarColors()
        // A hidden WebView already has its screenshot; recapturing it now would draw blank.
        if (webView.visibility != View.VISIBLE) return
        webViewScreenShot.setImageBitmap(webViewContainer.asImage())
        showWebViewScreenShot()
        webView.visibility = View.GONE
    }

    override fun updateTheme() {
        super.updateTheme()

        view.setBackgroundColor(WColor.Background.color)
        webView.setBackgroundColor(WColor.Background.color)
    }

    override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) {
        super.onSizeChanged(w, h, oldW, oldH)
        layoutWebView()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        topBar.insetsUpdated()
        layoutWebView()
        topReversedCornerView?.setHorizontalPadding(0f)
        bottomReversedCornerView?.setHorizontalPadding(0f)
    }

    override fun onDestroy() {
        super.onDestroy()
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        grantedPermissionsByOrigin.clear()
        webView.apply {
            stopLoading()
            loadUrl("about:blank")
            webViewClient = WebViewClient()
            webChromeClient = null
            setDownloadListener(null)
            injectedInterface?.uninstall()
            removeJavascriptInterface(THEME_BRIDGE_INTERFACE)
            clearHistory()
            (parent as? ViewGroup)?.removeView(this)
            removeAllViews()
            destroy()
        }
    }

    private fun addWebView() {
        view.addView(webViewContainer, ConstraintLayout.LayoutParams(0, 0))
        view.addView(webViewScreenShot, ConstraintLayout.LayoutParams(0, 0))
        layoutWebView()
    }

    private fun layoutWebView() {
        val nav = navigationController ?: return
        val refView = if (nav.isCenteredWindow) nav else nav.window.windowView
        val systemBars = nav.getSystemBars()
        val browserWidth = refView.width
        val topSpace = systemBars.top + WNavigationBar.DEFAULT_HEIGHT_TINY.dp
        val bottomInset = max(systemBars.bottom, nav.imeInsetBottom)
        val browserHeight = (refView.height - topSpace - bottomInset).coerceAtLeast(0)
        for (child in listOf(webViewContainer, webViewScreenShot)) {
            val lp = child.layoutParams ?: continue
            if (lp.width != browserWidth || lp.height != browserHeight) {
                lp.width = browserWidth
                lp.height = browserHeight
                child.layoutParams = lp
            }
            child.y = topSpace.toFloat()
        }
    }

    override fun onBackPressed(): Boolean {
        if (config.forceCloseOnBack) return super.onBackPressed()
        topBar.backPressed()
        return false
    }

    private fun fetchFaviconUrl(onResult: (String?) -> Unit) {
        webView.evaluateJavascript(FETCH_FAV_ICON_URL_JS) { result ->
            onResult(result?.trim('"')?.takeIf { it.isNotEmpty() && it != "null" })
        }
    }

    // WebView skips onReceivedIcon for many pages, so the icon falls back to the page's link tags.
    private fun loadPageIconUrl() {
        fetchFaviconUrl { faviconUrl ->
            if (faviconUrl != null && !hasPageIcon && config.thumbnail == null) {
                topBar.setIconUrl(faviconUrl)
            }
        }
    }

    private fun saveInExploreVisitedHistory() {
        fetchFaviconUrl { faviconUrl ->
            if (!isDisappeared && faviconUrl != null) {
                ExploreHistoryStore.saveSiteVisit(
                    MExploreHistory.VisitedSite(
                        favicon = faviconUrl,
                        lastTitle,
                        config.url,
                        System.currentTimeMillis()
                    )
                )
            }
        }
    }

    private var ownsSystemBars = false

    private fun updateSystemBarColors() {
        if (isDisappeared || topBar.isMinimizing || topBar.isMinimized) {
            // Only clear the style this browser set.
            if (!ownsSystemBars) return
            ownsSystemBars = false
            window?.forceStatusBarLight = null
            window?.forceBottomBarLight = null
            return
        }
        topBar.overrideThemeIsDark?.let { overrideThemeIsDark ->
            ownsSystemBars = true
            window?.forceStatusBarLight = overrideThemeIsDark
            window?.forceBottomBarLight = overrideThemeIsDark
        }
    }

    private fun applyTopBarColorInitial() {
        when (config.topBarColorMode) {
            InAppBrowserConfig.TopBarColorMode.SYSTEM ->
                animateBarBackground(null)

            InAppBrowserConfig.TopBarColorMode.CONTENT_BASED ->
                animateBarBackground(null)

            InAppBrowserConfig.TopBarColorMode.FIXED ->
                animateBarBackground(config.topBarColor)
        }
    }

    private fun setBarColorBasedOnContent() {
        webView.evaluateJavascript(FETCH_HEADER_COLOR_JS) { result ->
            val cssColor = result?.trim('"')
            val parsedColor = cssColor
                ?.takeIf { it.isNotEmpty() && it != "null" }
                ?.let {
                    try {
                        it.toColorInt()
                    } catch (_: IllegalArgumentException) {
                        null
                    }
                }
            animateBarBackground(parsedColor)
        }
    }

    // The tab switcher's opening card has square corners; grow the bar corners from there.
    fun revealCorners() {
        topReversedCornerView?.animateRadius(0f, ViewConstants.TOOLBAR_RADIUS.dp)
        bottomReversedCornerView?.animateRadius(0f, ViewConstants.TOOLBAR_RADIUS.dp)
    }

    private var topBackgroundColor: Int? = null
    private var barBackgroundAnimator: ValueAnimator? = null

    private class PendingBarColor(val color: Int?)

    // Tab previews are captured on minimize, so the bar keeps that state until maximized.
    private var pendingBarColor: PendingBarColor? = null

    private fun animateBarBackground(newColor: Int?) {
        if (topBar.isMinimizing || topBar.isMinimized) {
            pendingBarColor = PendingBarColor(newColor)
            return
        }
        newColor?.let { newColor ->
            val isDark = !newColor.isBrightColor()
            topBar.overrideThemeIsDark = isDark
        } ?: run {
            topBar.overrideThemeIsDark = null
        }
        updateSystemBarColors()
        barBackgroundAnimator = ValueAnimator.ofArgb(
            topBackgroundColor ?: WColor.SecondaryBackground.color,
            newColor ?: WColor.SecondaryBackground.color
        ).apply {
            duration = AnimationConstants.VERY_QUICK_ANIMATION
            interpolator = AccelerateDecelerateInterpolator()
            addUpdateListener { animator ->
                val color = animator.animatedValue as Int
                topBackgroundColor = color
                topReversedCornerView?.setBlurOverlayColor(color)
                bottomReversedCornerView?.setBlurOverlayColor(color)
            }
            doOnEnd {
                topReversedCornerView?.setBlurOverlayColor(newColor)
                bottomReversedCornerView?.setBlurOverlayColor(newColor)
            }
            start()
        }
    }

    private fun handlePermissionRequest(request: PermissionRequest) {
        val origin = normalizeOrigin(request.origin)
        val requestedOriginPermissions = getRequestedMediaOriginPermissions(request.resources)
        val missingOriginPermissions =
            getMissingOriginPermissions(origin, requestedOriginPermissions)

        if (missingOriginPermissions.isEmpty()) {
            requestMediaAndroidPermissions(request) { isGranted ->
                if (isGranted) {
                    safeGrantPermissionRequest(request, request.resources)
                } else {
                    safeDenyPermissionRequest(request)
                }
            }
            return
        }

        showOriginPermissionDialog(
            origin = origin,
            requestedPermissions = missingOriginPermissions,
            onAllow = {
                requestMediaAndroidPermissions(request) { isGranted ->
                    if (isGranted) {
                        grantOriginPermissions(origin, requestedOriginPermissions)
                        safeGrantPermissionRequest(request, request.resources)
                    } else {
                        safeDenyPermissionRequest(request)
                    }
                }
            },
            onDeny = {
                safeDenyPermissionRequest(request)
            }
        )
    }

    private fun handleGeolocationPermissionRequest(
        origin: String,
        callback: GeolocationPermissions.Callback
    ) {
        val normalizedOrigin = normalizeOrigin(origin)
        if (hasOriginPermission(normalizedOrigin, ORIGIN_PERMISSION_GEOLOCATION)) {
            requestGeolocationAndroidPermissions { isGranted ->
                callback.invoke(origin, isGranted, false)
            }
            return
        }

        val geolocationPermission = setOf(ORIGIN_PERMISSION_GEOLOCATION)
        showOriginPermissionDialog(
            origin = normalizedOrigin,
            requestedPermissions = geolocationPermission,
            onAllow = {
                requestGeolocationAndroidPermissions { isGranted ->
                    if (isGranted) {
                        grantOriginPermissions(normalizedOrigin, geolocationPermission)
                        callback.invoke(origin, true, false)
                    } else {
                        callback.invoke(origin, false, false)
                    }
                }
            },
            onDeny = {
                callback.invoke(origin, false, false)
            }
        )
    }

    private fun requestMediaAndroidPermissions(
        request: PermissionRequest,
        onResult: (Boolean) -> Unit
    ) {
        val permissionsToRequest = LinkedHashSet<String>()
        request.resources.forEach { resource ->
            if (
                resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE &&
                checkSelfPermission(
                    context,
                    Manifest.permission.CAMERA
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                permissionsToRequest.add(Manifest.permission.CAMERA)
            } else if (
                resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE &&
                checkSelfPermission(
                    context,
                    Manifest.permission.RECORD_AUDIO
                ) != PackageManager.PERMISSION_GRANTED
            ) {
                permissionsToRequest.add(Manifest.permission.RECORD_AUDIO)
            }
        }

        if (permissionsToRequest.isEmpty()) {
            onResult(true)
            return
        }

        val activity = window ?: run {
            onResult(false)
            return
        }
        activity.requestPermissions(permissionsToRequest.toTypedArray()) { _, grantResults ->
            val allGranted = grantResults.isNotEmpty() &&
                grantResults.all { it == PackageManager.PERMISSION_GRANTED }
            onResult(allGranted)
        }
    }

    private fun requestGeolocationAndroidPermissions(onResult: (Boolean) -> Unit) {
        val permissionsToRequest = LinkedHashSet<String>()
        if (checkSelfPermission(
                context,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionsToRequest.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (checkSelfPermission(
                context,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionsToRequest.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }

        if (permissionsToRequest.isEmpty()) {
            onResult(true)
            return
        }

        val activity = window ?: run {
            onResult(false)
            return
        }
        activity.requestPermissions(permissionsToRequest.toTypedArray()) { _, grantResults ->
            val hasAnyGrant = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            onResult(hasAnyGrant)
        }
    }

    private fun getRequestedMediaOriginPermissions(resources: Array<String>): Set<String> {
        val originPermissions = mutableSetOf<String>()
        resources.forEach { resource ->
            if (resource == PermissionRequest.RESOURCE_VIDEO_CAPTURE) {
                originPermissions.add(ORIGIN_PERMISSION_CAMERA)
            } else if (resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE) {
                originPermissions.add(ORIGIN_PERMISSION_MICROPHONE)
            }
        }
        return originPermissions
    }

    private fun getMissingOriginPermissions(
        origin: String,
        requestedPermissions: Set<String>
    ): Set<String> {
        val missingPermissions = mutableSetOf<String>()
        requestedPermissions.forEach { requestedPermission ->
            if (!hasOriginPermission(origin, requestedPermission)) {
                missingPermissions.add(requestedPermission)
            }
        }
        return missingPermissions
    }

    private fun hasOriginPermission(origin: String, permissionKey: String): Boolean {
        val permissions = grantedPermissionsByOrigin[origin]
        return permissions?.contains(permissionKey) == true
    }

    private fun grantOriginPermissions(origin: String, permissionKeys: Set<String>) {
        if (permissionKeys.isEmpty()) {
            return
        }
        val permissions = grantedPermissionsByOrigin.getOrPut(origin) { mutableSetOf() }
        permissions.addAll(permissionKeys)
    }

    private fun showOriginPermissionDialog(
        origin: String,
        requestedPermissions: Set<String>,
        onAllow: () -> Unit,
        onDeny: () -> Unit
    ) {
        val activity = context as? Activity ?: run {
            onDeny()
            return
        }
        if (activity.isFinishing) {
            onDeny()
            return
        }

        val originName = getOriginDisplayName(origin)
        val permissionList = buildPermissionLabel(requestedPermissions)
        val permissionPrompt = LocaleController.getStringWithKeyValues(
            "\$web_permission_prompt",
            listOf(
                Pair("%origin%", originName),
                Pair("%permissions%", permissionList)
            )
        )
        activity.runOnUiThread {
            if (activity.isFinishing) {
                onDeny()
                return@runOnUiThread
            }
            androidx.appcompat.app.AlertDialog.Builder(activity)
                .setMessage(permissionPrompt)
                .setCancelable(false)
                .setPositiveButton(LocaleController.getString("\$web_permission_allow")) { _, _ ->
                    onAllow()
                }
                .setNegativeButton(LocaleController.getString("\$web_permission_deny")) { _, _ ->
                    onDeny()
                }
                .show()
        }
    }

    private fun buildPermissionLabel(requestedPermissions: Set<String>): String {
        val labels = mutableListOf<String>()
        if (requestedPermissions.contains(ORIGIN_PERMISSION_CAMERA)) {
            labels.add(LocaleController.getString("\$web_permission_camera"))
        }
        if (requestedPermissions.contains(ORIGIN_PERMISSION_MICROPHONE)) {
            labels.add(LocaleController.getString("\$web_permission_microphone"))
        }
        if (requestedPermissions.contains(ORIGIN_PERMISSION_GEOLOCATION)) {
            labels.add(LocaleController.getString("\$web_permission_location"))
        }

        if (labels.isEmpty()) {
            return LocaleController.getString("\$web_permission_device_features")
        }
        if (labels.size == 1) {
            return labels[0]
        }
        return LocaleController.getFormattedEnumeration(labels, "and")
    }

    private fun getOriginDisplayName(origin: String): String {
        if (origin.isBlank()) {
            return LocaleController.getString("\$web_permission_this_site")
        }
        return try {
            origin.toUri().host?.takeIf { it.isNotBlank() } ?: origin
        } catch (_: Exception) {
            origin
        }
    }

    private fun emitDappDisconnectEvent(origin: String?) {
        if (origin == null) return
        val targetOrigin = normalizeOrigin(origin)
        if (targetOrigin.isEmpty()) return
        val pageOrigin = normalizeOrigin(webView.url ?: config.url)
        if (pageOrigin != targetOrigin) return
        webView.evaluateJavascript(TonConnectHelper.emitDappDisconnectEventJs(), null)
    }

    private fun normalizeOrigin(uri: Uri?): String {
        if (uri == null) {
            return ""
        }

        val scheme = uri.scheme
        val host = uri.host
        if (scheme == null || host == null) {
            return uri.toString()
        }

        return buildString {
            append(scheme.lowercase(Locale.US))
            append("://")
            append(host.lowercase(Locale.US))
            if (uri.port != -1) {
                append(":")
                append(uri.port)
            }
        }
    }

    private fun normalizeOrigin(origin: String?): String {
        if (origin == null) {
            return ""
        }
        return try {
            normalizeOrigin(origin.toUri())
        } catch (_: Exception) {
            origin
        }
    }

    private fun safeGrantPermissionRequest(request: PermissionRequest, resources: Array<String>) {
        try {
            request.grant(resources)
        } catch (_: IllegalStateException) {
        }
    }

    private fun safeDenyPermissionRequest(request: PermissionRequest) {
        try {
            request.deny()
        } catch (_: IllegalStateException) {
        }
    }

    private fun openFileChooser(
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: WebChromeClient.FileChooserParams?
    ): Boolean {
        this.fileChooserCallback?.onReceiveValue(null)
        this.fileChooserCallback = filePathCallback

        val chooserIntent = try {
            fileChooserParams?.createIntent()
        } catch (_: Exception) {
            null
        } ?: Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }

        val window = window ?: run {
            this.fileChooserCallback?.onReceiveValue(null)
            this.fileChooserCallback = null
            return false
        }

        return try {
            window.startActivityForResult(chooserIntent) { resultCode, data ->
                val result = if (resultCode == Activity.RESULT_OK) {
                    WebChromeClient.FileChooserParams.parseResult(resultCode, data)
                } else {
                    null
                }
                this.fileChooserCallback?.onReceiveValue(result)
                this.fileChooserCallback = null
            }
            true
        } catch (_: Exception) {
            this.fileChooserCallback?.onReceiveValue(null)
            this.fileChooserCallback = null
            false
        }
    }

    private val currentUrl get() = webView.url ?: config.url

    companion object {
        const val GOOGLE_SEARCH_URL = "https://www.google.com/search?q="
        const val THEME_BRIDGE_INTERFACE = "_mtwThemeBridge"

        // Maximizes a minimized tab already showing the page instead of opening a new one.
        fun open(window: WWindow, config: InAppBrowserConfig, isKnownDapp: Boolean = false) {
            if (window.hasMinimizedBrowser) {
                val presenter = window.minimizedBrowser
                presenter.navigations.firstOrNull { nav ->
                    val browser = nav.viewControllers.firstOrNull() as? InAppBrowserVC
                    browser != null &&
                        inAppBrowserTabMatchesUrl(browser.currentUrl, config.url, isKnownDapp)
                }?.let {
                    presenter.maximize(WGlobalStorage.getAreAnimationsActive(), it)
                    return
                }
            }
            val nav = WNavigationController(window)
            nav.setRoot(InAppBrowserVC(window, config))
            window.present(nav)
        }

        fun convertToUri(input: String): Pair<Boolean, Uri?> {
            try {
                val url = if (input.startsWith("https://") || input.startsWith("http://")) {
                    input
                } else {
                    "https://$input"
                }

                val uri = url.toUri()
                if (!isValidDomain(uri.host ?: "")) {
                    return Pair(
                        false,
                        (GOOGLE_SEARCH_URL + URLEncoder.encode(input, "UTF-8")).toUri()
                    )
                }
                return Pair(true, uri)
            } catch (_: Exception) {
                return Pair(false, null)
            }
        }

        private fun isValidDomain(domain: String): Boolean {
            val domainRegex = Pattern.compile(
                "^[a-zA-Z0-9][a-zA-Z0-9-_]{0,61}[a-zA-Z0-9]{0,1}\\.([a-zA-Z]{1,6}|[a-zA-Z0-9-]{1,30}\\.[a-zA-Z]{2,3})\$"
            )
            return domainRegex.matcher(domain).matches()
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.AccountChanged -> {
                val accountId = AccountStore.activeAccountId ?: return
                injectedInterface?.updateAccountId(accountId)
            }

            is WalletEvent.DappDisconnect -> {
                if (walletEvent.accountId == AccountStore.activeAccountId) {
                    emitDappDisconnectEvent(walletEvent.origin)
                }
            }

            else -> {}
        }
    }
}

// Software canvases can't draw hardware bitmaps.
private class ScreenshotImageView(context: Context) : AppCompatImageView(context) {
    override fun onDraw(canvas: Canvas) {
        val bitmap = (drawable as? BitmapDrawable)?.bitmap
        if (canvas.isHardwareAccelerated ||
            Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            bitmap?.config != Bitmap.Config.HARDWARE
        ) {
            super.onDraw(canvas)
            return
        }
        val copy = bitmap.copy(Bitmap.Config.ARGB_8888, false) ?: return
        canvas.withTranslation(paddingLeft.toFloat(), paddingTop.toFloat()) {
            canvas.concat(imageMatrix)
            canvas.drawBitmap(copy, null, drawable.bounds, null)
        }
        copy.recycle()
    }
}
