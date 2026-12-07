package io.mywallet.app_air.walletcore.helpers

import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.DeviceInfo
import java.security.SecureRandom
import org.json.JSONObject

object TonConnectHelper {
    const val TON_CONNECT_WALLET_JS_BRIDGE_INTERFACE = "_mytonwallet"

    private val tonConnectWalletJsBridgeKey: String
        get() = if (ApplicationContextHolder.isGramApp) "gramwallet" else "mytonwallet"

    val deviceInfo: DeviceInfo
        get() = DeviceInfo(
            platform = "android",
            appName = ApplicationContextHolder.applicationContext.getString(
                BaseR.string.app_locale_name_key
            ),
            appVersion = ApplicationContextHolder.getAppVersion ?: "",
            maxProtocolVersion = 2,
            features = listOf(
                "SendTransaction",
                DeviceInfo.Feature.SendTransaction(maxMessages = 4)
            )
        )
    val deviceInfoJson: String
        get() =
            WalletCore.moshi.adapter(DeviceInfo::class.java).toJson(deviceInfo)

    enum class WebViewBridgeMessageType(val key: String) {
        INVOKE_FUNC("invokeFunc"),
        FUNCTION_RESPONSE("functionResponse"),
        EVENT("event")
    }

    fun generateId(): String {
        val t = System.currentTimeMillis()
        val secureRandom = SecureRandom()
        return t.toString() + "_" + secureRandom.nextLong().toString()
    }

    fun emitDappDisconnectEventJs(): String {
        val message = """
            {
                "type": "${WebViewBridgeMessageType.EVENT.key}",
                "event": {
                    "event": "disconnect",
                    "id": ${System.currentTimeMillis()},
                    "payload": {}
                }
            }
        """.trimIndent()
        val messageJson = JSONObject(message).toString()
        return """
        (function() {
            window.dispatchEvent(new MessageEvent('message', {
                data: ${JSONObject.quote(messageJson)}
            }));
        })();
        """
    }

    fun injectBridge(): String = """
        (function() {
            if (window._mtwAir_invokeFunc) return;
            window._mtwAir_promises = {};
            window._mtwAir_eventListeners = [];
            window._mtwAir_invokeFunc = function(name, args, resolve, reject) {
                const invocationId = btoa(Math.random()).substring(0, 12);
                const timeoutMs = undefined;
                const timeoutId = timeoutMs ? setTimeout(() => reject(new Error('bridge timeout for function with name: ' + name)), timeoutMs) : null;
                window._mtwAir_promises[invocationId] = { resolve: resolve, reject: reject, timeoutId: timeoutId };
                $TON_CONNECT_WALLET_JS_BRIDGE_INTERFACE.postMessage(JSON.stringify({
                    type: '${WebViewBridgeMessageType.INVOKE_FUNC.key}',
                    invocationId: invocationId,
                    name: name,
                    args: args
                }));
            };
            window.open = function(url) {
                let href = url == null || url === '' ? '' : String(url);
                try {
                    if (href) href = new URL(href, location.href).href;
                } catch (e) {}
                // An app link goes through a navigation, so WebView reports whether the user tapped:
                // the bridge cannot tell and never opens other apps.
                const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1].toLowerCase();
                if (scheme && !['http', 'https', 'javascript', 'about', 'data', 'blob', 'file'].includes(scheme)) {
                    window.location.href = href;
                    return;
                }
                window._mtwAir_invokeFunc('window:open', { url: href });
            };
            window.close = function() {
                window._mtwAir_invokeFunc('window:close');
            };
            window.addEventListener('click', function(e) {
                const link = e.target.closest('a');
                const href = link?.href;
                if (link?.target === '_blank' && /^https:/i.test(href)) {
                    e.preventDefault();
                    window._mtwAir_invokeFunc('window:open', { url: href });
                }
            }, false);
            window.addEventListener('message', function(e) {
                try {
                    const message = JSON.parse(e.data);
                    console.log(message)
                    if (message.type === '${WebViewBridgeMessageType.FUNCTION_RESPONSE.key}') {
                        console.log(window._mtwAir_promises)
                        const promise = window._mtwAir_promises[message.invocationId];
                        if (!promise) {
                            return;
                        }
                        if (promise.timeoutId) {
                            clearTimeout(promise.timeoutId);
                        }
                        if (message.status === 'fulfilled') {
                            promise.resolve(message.data);
                        } else {
                            promise.reject(new Error(message.data));
                        }
                        delete window._mtwAir_promises[message.invocationId];
                    }
                    if (message.type === '${WebViewBridgeMessageType.EVENT.key}') {
                        window._mtwAir_eventListeners.forEach(function(listener) {
                            try {
                                listener(message.event);
                            } catch (e) {}
                        });
                    }
                } catch (err) {}
            });
        })();
        """

    fun inject(): String {
        val funcs = listOf(
            Pair("connect", "tonConnect:connect"),
            Pair("restoreConnection", "tonConnect:restoreConnection"),
            Pair("disconnect", "tonConnect:disconnect"),
            Pair("send", "tonConnect:send")
        ).joinToString(separator = "") { (funcName, invokeName) ->
            """
            '$funcName': (...args) => {
                return new Promise((resolve, reject) => window._mtwAir_invokeFunc('$invokeName', args, resolve, reject))
            },
            """
        }

        return """
        (function() {
            if (window.$tonConnectWalletJsBridgeKey) return;
            function listen(cb) {
                window._mtwAir_eventListeners.push(cb);
                return function() {
                    const index = window._mtwAir_eventListeners.indexOf(cb);
                    if (index > -1) {
                        window._mtwAir_eventListeners.splice(index, 1);
                    }
                };
            }

            window.$tonConnectWalletJsBridgeKey = {
                tonconnect: Object.assign(
                    {
                        deviceInfo: $deviceInfoJson,
                        protocolVersion: ${deviceInfo.maxProtocolVersion},
                        isWalletBrowser: true
                    },
                    { $funcs },
                    { listen: listen }
                )
            };
        })();
        """
    }
}
