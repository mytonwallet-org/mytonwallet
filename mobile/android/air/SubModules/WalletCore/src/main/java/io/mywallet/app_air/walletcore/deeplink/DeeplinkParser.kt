package io.mywallet.app_air.walletcore.deeplink

import android.content.Intent
import android.net.Uri
import android.os.Build
import io.mywallet.app_air.walletbasecontext.APP_SCHEME
import io.mywallet.app_air.walletbasecontext.APP_TC_SCHEME
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.decodeUrlOrNull
import io.mywallet.app_air.walletcontext.globalStorage.LegacyTokenReference
import io.mywallet.app_air.walletcontext.helpers.AddressHelpers
import io.mywallet.app_air.walletcontext.helpers.DNSHelpers
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.TRON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.models.InAppBrowserConfig
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain

private const val AGENT_SUPPORT_REPLY_PUSH_TYPE = "agentSupportReply"
sealed class Deeplink {
    abstract val accountAddress: String?

    data class TonConnect2(override val accountAddress: String?, val requestUri: Uri) : Deeplink() {
        val isConnectRequest: Boolean
            get() {
                return !requestUri.getQueryParameter("r").isNullOrBlank()
            }
    }

    data class Invoice(
        override val accountAddress: String?,
        val address: String,
        val amount: String?,
        val binary: String?,
        val expiry: Long?,
        val init: String?,
        val jetton: String?,
        val comment: String?,
        val token: String?,
        val hasUnsupportedParams: Boolean
    ) : Deeplink()

    data class Send(
        override val accountAddress: String?,
        val chain: String?,
        val address: String?,
        val amount: String?,
        val comment: String?,
        val binary: String?,
        val tokenId: String?,
        val init: String?,
        val expiry: Long?,
        val hasUnsupportedParams: Boolean
    ) : Deeplink()

    data class Swap(
        override val accountAddress: String?,
        val from: String?,
        val to: String?,
        val amountIn: Double?,
        val amountOut: Double? = null
    ) : Deeplink()

    data class Receive(override val accountAddress: String?, val chain: String? = null) : Deeplink()
    data class BuyWithCard(override val accountAddress: String?) : Deeplink()
    data class SellOnCard(override val accountAddress: String?) : Deeplink()
    data class Offramp(
        override val accountAddress: String?,
        val transactionId: String?,
        val baseCurrencyCode: String?,
        val baseCurrencyAmount: String?,
        val depositWalletAddress: String?,
        val depositWalletAddressTag: String?
    ) : Deeplink()

    data class Stake(
        override val accountAddress: String?,
        val tokenId: String? = null,
        val amount: String? = null
    ) : Deeplink() {
        /**
         * A link opened on the first launch after an update is parsed before the token identity migration saves its
         * aliases. The stores load only after it, so the link resolves its legacy ID again when it is handled.
         */
        fun resolvedTokenId(resolve: (String) -> String = LegacyTokenReference::resolve) =
            tokenId?.let(resolve)
    }
    data class Multisend(override val accountAddress: String?) : Deeplink()
    data class Portfolio(override val accountAddress: String?) : Deeplink()
    data class Market(override val accountAddress: String?) : Deeplink()
    data class MintCard(override val accountAddress: String?) : Deeplink()
    data class Explore(override val accountAddress: String?, val targetUri: Uri?) : Deeplink()

    data class Agent(
        override val accountAddress: String?,
        val newsEventId: Int? = null,
        val digestId: String? = null,
        /** The chat a push of support's reply opens */
        val threadId: String? = null
    ) : Deeplink()

    // UI tests, debug builds only; `next` is a link opened once the app is unlocked
    data class E2EUnlock(
        override val accountAddress: String?,
        val passcode: String,
        val next: String? = null
    ) : Deeplink()

    // UI tests, debug builds only
    data class E2EResetProviderTerms(override val accountAddress: String?) : Deeplink()

    // UI tests, debug builds only; the next QR scanner to open returns `data` as its scan
    data class E2EScanResult(override val accountAddress: String?, val data: String) : Deeplink()

    data class Url(override val accountAddress: String?, val config: InAppBrowserConfig) :
        Deeplink()

    data class NotificationUrl(
        override val accountAddress: String?,
        val config: InAppBrowserConfig,
        val isExternal: Boolean
    ) : Deeplink()

    data class Transaction(
        override val accountAddress: String?,
        val chain: String?,
        val txId: String?,
        val txHash: String?,
        val isPushNotification: Boolean
    ) : Deeplink()

    data class TokenByTokenId(override val accountAddress: String?, val tokenId: String) :
        Deeplink()
    data class TokenByAddress(
        override val accountAddress: String?,
        val chain: String,
        val address: String
    ) : Deeplink()

    data class StakeTx(override val accountAddress: String?) : Deeplink()
    data class MfaRecovery(override val accountAddress: String?) : Deeplink()
    data class ExpiringDns(override val accountAddress: String?, val domainAddress: String) :
        Deeplink()

    data class Settings(override val accountAddress: String?, val page: String?) : Deeplink()
    data class WalletConnect(override val accountAddress: String?, val requestUri: Uri) : Deeplink()
    data class WalletConnectPay(override val accountAddress: String?, val requestUri: Uri) :
        Deeplink()

    data class View(
        override val accountAddress: String?,
        val network: MBlockchainNetwork,
        val addressByChain: Map<String, String>
    ) : Deeplink()

    data class Nft(
        override val accountAddress: String?,
        val network: MBlockchainNetwork,
        val nftAddress: String
    ) : Deeplink()
}

interface DeeplinkNavigator {
    fun handle(deeplink: Deeplink)
}

class DeeplinkParser {

    companion object {
        private const val MAX_DIGEST_ID_LENGTH = 64

        private val WC_WRAPPER_SCHEMES = setOf("mw", "mywallet-wc", "gramwallet-wc")
        private val WC_WRAPPER_UNIVERSAL_HOSTS = setOf(
            "connect.mywallet.io",
            "connect.mytonwallet.org",
            "connect.gramwallet.io"
        )
        private val STAKE_AMOUNT_PATTERN = Regex("[0-9]+(?:\\.[0-9]+)?")
        private const val STAKE_PARAMETER_MAX_LENGTH = 128

        /**
         * Parses `intent.data`, then the push notification payload in the extras. Any app can send
         * extras to the exported launcher activity, so [allowExtras] is true only for launches the
         * system reports as started by this app's own package.
         */
        fun parse(intent: Intent, allowExtras: Boolean): Deeplink? = parseLaunch(
            parse(intent.data),
            allowExtras,
            Build.VERSION.SDK_INT,
            intent::getStringExtra
        )

        internal fun parseLaunch(
            dataDeeplink: Deeplink?,
            allowExtras: Boolean,
            sdkInt: Int,
            getExtra: (String) -> String?
        ): Deeplink? = dataDeeplink ?: if (allowExtras) parseExtras(sdkInt, getExtra) else null

        fun parse(uri: Uri?): Deeplink? {
            if (uri == null) return null
            return when (uri.scheme) {
                "ton" -> handleTonInvoice(uri)

                "tc", APP_TC_SCHEME -> handleTonConnect(uri)

                "wc" -> handleWalletConnect(uri)

                APP_SCHEME -> handleMTW(uri)

                "https" -> handleHttpsDeeplinks(uri)

                in WC_WRAPPER_SCHEMES -> handleWalletConnectWrapper(uri)

                else -> {
                    null
                }
            }
        }

        private fun parseExtras(sdkInt: Int, getExtra: (String) -> String?): Deeplink? {
            // A push of support's reply names the chat, and no account
            if (getExtra("type") == AGENT_SUPPORT_REPLY_PUSH_TYPE) {
                return getExtra("threadId")?.let {
                    Deeplink.Agent(accountAddress = null, threadId = it)
                }
            }
            val address = getExtra("address")
            val action = getExtra("action")
            if (address == null && action != "openUrl") return null
            return when (action) {
                "openUrl" -> {
                    val url = getExtra("url") ?: return null
                    Deeplink.NotificationUrl(
                        address,
                        InAppBrowserConfig(
                            url = url,
                            title = getExtra("title"),
                            injectDappConnect = sdkInt >= Build.VERSION_CODES.R
                        ),
                        isExternal =
                            getExtra("isExternal")?.equals("true", ignoreCase = true)
                                ?: false
                    )
                }

                "nativeTx", "swap", "jettonTx" -> {
                    val txId = getExtra("txId") ?: return null
                    val chain = getExtra("chain") ?: MBlockchain.ton.name
                    return Deeplink.Transaction(
                        accountAddress = address,
                        chain = chain,
                        txId = txId,
                        txHash = null,
                        isPushNotification = true
                    )
                }

                "staking" -> {
                    return Deeplink.StakeTx(accountAddress = address)
                }

                "mfaRecovery" -> return Deeplink.MfaRecovery(accountAddress = address)

                "expiringDns" -> {
                    val domainAddress = getExtra("domainAddress") ?: return null
                    return Deeplink.ExpiringDns(
                        accountAddress = address,
                        domainAddress = domainAddress
                    )
                }

                else -> {
                    return null
                }
            }
        }

        private fun handleTonConnect(uri: Uri): Deeplink =
            Deeplink.TonConnect2(accountAddress = null, requestUri = uri)

        private fun handleWalletConnect(uri: Uri): Deeplink =
            Deeplink.WalletConnect(accountAddress = null, requestUri = uri)

        private fun handleWalletConnectWrapper(uri: Uri): Deeplink? {
            if (isWalletConnectSessionRequest(uri)) {
                return Deeplink.WalletConnect(accountAddress = null, requestUri = uri)
            }
            val requestLink = walletConnectRequestLink(uri) ?: return null
            return Deeplink.WalletConnect(
                accountAddress = null,
                requestUri = Uri.parse(requestLink)
            )
        }

        private fun isWalletConnectSessionRequest(uri: Uri): Boolean {
            val fields = try {
                uri.queryParameterNames.filterTo(mutableSetOf()) {
                    !uri.getQueryParameter(it).isNullOrEmpty()
                }
            } catch (_: UnsupportedOperationException) {
                return false
            }
            return isWalletConnectSessionRequest(fields)
        }

        internal fun isWalletConnectSessionRequest(fields: Set<String>): Boolean =
            fields.containsAll(setOf("requestId", "sessionTopic")) ||
                fields.containsAll(setOf("topic", "wc_ev")) ||
                fields.containsAll(setOf("topic", "message"))

        internal fun receiveDeeplink(chain: String?): Deeplink.Receive? {
            if (chain == null) return Deeplink.Receive(accountAddress = null)
            if (chain.isBlank()) return null
            return Deeplink.Receive(accountAddress = null, chain = chain)
        }

        internal fun mintCardDeeplink(command: String?): Deeplink.MintCard? =
            if (command == "nft-card" || command == "mint") {
                Deeplink.MintCard(accountAddress = null)
            } else {
                null
            }

        private fun walletConnectRequestLink(uri: Uri): String? {
            val encodedQuery = uri.encodedQuery
            val encodedValue = encodedQuery?.let { extractUriValue(it) }
            if (encodedValue != null) {
                val requestLink = encodedValue.decodeUrlOrNull() ?: encodedValue
                return if (requestLink.lowercase().startsWith("wc:")) requestLink else null
            }
            if (!uri.isHierarchical) return null
            val requestLink = uri.getQueryParameter("uri") ?: return null
            return if (requestLink.lowercase().startsWith("wc:")) requestLink else null
        }

        private fun extractUriValue(encodedQuery: String): String? {
            if (encodedQuery.startsWith("uri=")) {
                return encodedQuery.removePrefix("uri=")
            }
            val index = encodedQuery.indexOf("&uri=")
            if (index >= 0) {
                return encodedQuery.substring(index + "&uri=".length)
            }
            return null
        }

        private fun isWalletConnectWrapperPath(path: String?): Boolean {
            val normalizedPath = path?.trim('/')?.lowercase() ?: ""
            return normalizedPath == "wc" || normalizedPath == "wc/wc"
        }

        private fun handleTonInvoice(uri: Uri): Deeplink? {
            val parsedWalletURL = parseWalletUrl(uri) ?: return null
            return Deeplink.Invoice(
                accountAddress = null,
                address = parsedWalletURL.address,
                amount = parsedWalletURL.amount,
                binary = parsedWalletURL.binary,
                comment = parsedWalletURL.comment,
                expiry = parsedWalletURL.expiry,
                init = parsedWalletURL.init,
                jetton = parsedWalletURL.jetton,
                token = parsedWalletURL.token,
                hasUnsupportedParams = parsedWalletURL.hasUnsupportedParams
            )
        }

        private fun handleHttpsDeeplinks(uri: Uri): Deeplink? {
            val isGram = ApplicationContextHolder.isGramApp
            val universalHosts = if (isGram) {
                setOf("go.gramwallet.io", "my.tt", "go.mytonwallet.org")
            } else {
                setOf("my.tt", "go.mytonwallet.org")
            }
            val tonconnectHosts = if (isGram) {
                setOf("connect.gramwallet.io", "connect.mytonwallet.org")
            } else {
                setOf("connect.mytonwallet.org")
            }
            val host = uri.host
            when {
                host != null && host.lowercase() in WC_WRAPPER_UNIVERSAL_HOSTS &&
                    isWalletConnectWrapperPath(uri.path) -> {
                    return handleWalletConnectWrapper(uri)
                }

                host != null && host in universalHosts -> {
                    val path = uri.path?.trimStart('/') ?: ""
                    val pathSegments = path.split('/')
                    if (pathSegments.firstOrNull() == "news") return parseNewsLink(uri, "/news/")

                    val mtwUri = Uri.Builder()
                        .scheme(APP_SCHEME)
                        .authority(pathSegments.firstOrNull() ?: "")
                        .apply {
                            if (pathSegments.size > 1) {
                                pathSegments.drop(1).forEach { segment ->
                                    appendPath(segment)
                                }
                            }
                        }
                        .encodedQuery(uri.encodedQuery)
                        .build()
                    return handleMTW(mtwUri, isUniversalLink = true)
                }

                host != null && host in tonconnectHosts -> {
                    return handleTonConnect(uri)
                }

                host == "pay.walletconnect.com" || host == "pay.walletconnect.org" -> {
                    return handleWalletConnectPay(uri)
                }

                host == "walletconnect.com" -> {
                    if (uri.path == "/pay" || uri.path?.startsWith("/pay/") == true) {
                        return handleWalletConnectPay(uri)
                    }
                    if (uri.path ==
                        "/wc"
                    ) {
                        handleWalletConnectWrapper(uri) ?: handleWalletConnect(uri)
                    }
                }
            }
            return null
        }

        private fun handleWalletConnectPay(uri: Uri): Deeplink =
            Deeplink.WalletConnectPay(accountAddress = null, requestUri = uri)

        private fun handleMTW(uri: Uri, isUniversalLink: Boolean = false): Deeplink? {
            mintCardDeeplink(uri.host)?.let { return it }
            return when (uri.host) {
                "e2e-unlock" -> uri.getQueryParameter("passcode")
                    ?.takeIf { DEBUG_MODE && !isUniversalLink && it.isNotEmpty() }
                    ?.let {
                        Deeplink.E2EUnlock(
                            accountAddress = null,
                            passcode = it,
                            next = uri.getQueryParameter("next")?.takeIf { next ->
                                next.isNotEmpty()
                            }
                        )
                    }

                "e2e-reset-provider-terms" ->
                    Deeplink.E2EResetProviderTerms(accountAddress = null)
                        .takeIf { DEBUG_MODE && !isUniversalLink }

                "e2e-scan-result" -> parseE2EScanResultLink(
                    uri.getQueryParameter("data"),
                    isDebug = DEBUG_MODE,
                    isUniversalLink = isUniversalLink
                )

                "swap", "buy-with-crypto" -> {
                    var from: String? = null
                    var to: String? = null
                    var amountIn: Double? = null
                    var amountOut: Double? = null

                    uri.query?.let { query ->
                        val components = query.decodeUrlOrNull()?.split("&")?.mapNotNull {
                            it.split("=")
                                .let { parts ->
                                    if (parts.size ==
                                        2
                                    ) {
                                        parts[0] to parts[1]
                                    } else {
                                        null
                                    }
                                }
                        }?.toMap() ?: emptyMap()

                        components["amountIn"]?.toDoubleOrNull()?.let { amountIn = it }
                        components["amountOut"]?.let { value ->
                            amountOut = value.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 }
                                ?: return null
                        }
                        components["in"]?.let { from = LegacyTokenReference.resolve(it) }
                        components["out"]?.let { to = LegacyTokenReference.resolve(it) }
                    }

                    if (amountIn != null && amountOut != null) return null

                    if (uri.host == "buy-with-crypto") {
                        if (to == null && from != "ton:native") to = "ton:native"
                        if (from == null) from = TRON_USDT_TOKEN_ID
                    }

                    Deeplink.Swap(
                        accountAddress = null,
                        from = from,
                        to = to,
                        amountIn = amountIn,
                        amountOut = amountOut
                    )
                }

                "wc" -> handleWalletConnectWrapper(uri)

                "transfer" -> handleTonInvoice(uri)

                "send" -> handleSend(uri)

                "receive" -> receiveDeeplink(uri.getQueryParameter("chain"))

                "buy-with-card" -> Deeplink.BuyWithCard(accountAddress = null)

                "sell-on-card" -> Deeplink.SellOnCard(accountAddress = null)

                "multisend" -> Deeplink.Multisend(accountAddress = null)

                "offramp" -> Deeplink.Offramp(
                    accountAddress = null,
                    transactionId = uri.getQueryParameter("transactionId"),
                    baseCurrencyCode = uri.getQueryParameter("baseCurrencyCode"),
                    baseCurrencyAmount = uri.getQueryParameter("baseCurrencyAmount"),
                    depositWalletAddress = uri.getQueryParameter("depositWalletAddress"),
                    depositWalletAddressTag = uri.getQueryParameter("depositWalletAddressTag")
                )

                "stake" -> parseStakeLink(
                    uri.getQueryParameter("asset"),
                    uri.getQueryParameter("token"),
                    uri.getQueryParameter("amount")
                ) ?: return null

                "portfolio" -> Deeplink.Portfolio(accountAddress = null)

                "market" -> Deeplink.Market(accountAddress = null)

                "explore" -> Deeplink.Explore(
                    accountAddress = null,
                    targetUri = uri.extractSubUri()
                )

                "news" -> parseNewsLink(uri, "/")

                "agent" -> parseAgentLink(
                    uri.getQueryParameter("news"),
                    uri.getQueryParameter("digest")
                )

                "settings" -> {
                    val page = uri.pathSegments.firstOrNull()?.lowercase()
                    Deeplink.Settings(accountAddress = null, page = page)
                }

                "giveaway" -> {
                    val giveawayBase = ApplicationContextHolder.applicationContext
                        .getString(BaseR.string.app_giveaway_url)
                    if (giveawayBase.isEmpty()) return null
                    val giveawayId = extractId(uri.toString(), "giveaway/([^/]+)")
                    val urlString =
                        giveawayBase + if (giveawayId != null) "?giveawayId=$giveawayId" else ""
                    val config = InAppBrowserConfig(
                        url = urlString,
                        title = "Giveaway",
                        injectDappConnect = true
                    )
                    Deeplink.Url(accountAddress = null, config)
                }

                "r" -> {
                    val rId = extractId(uri.toString(), "r/([^/]+)")
                    val urlString =
                        "https://checkin.mytonwallet.org/" + if (rId != null) "?r=$rId" else ""
                    val config = InAppBrowserConfig(
                        url = urlString,
                        title = "Checkin",
                        injectDappConnect = true
                    )
                    Deeplink.Url(accountAddress = null, config)
                }

                "token" -> {
                    val pathParts = uri.pathSegments

                    if (pathParts.size > 1) {
                        val chain = pathParts[0]
                        val tokenAddress = pathParts[1]
                        return Deeplink.TokenByAddress(null, chain, tokenAddress)
                    } else {
                        pathParts.firstOrNull()?.let { tokenId ->
                            return Deeplink.TokenByTokenId(
                                null,
                                LegacyTokenReference.resolve(tokenId)
                            )
                        }
                    }
                }

                "tx" -> {
                    val pathParts = uri.pathSegments

                    if (pathParts.size > 1) {
                        val chain = pathParts[0]
                        val txId = parseTransactionId(pathParts.drop(1))
                        return Deeplink.Transaction(
                            accountAddress = null,
                            chain = chain,
                            txId = txId,
                            txHash = null,
                            isPushNotification = false
                        )
                    } else {
                        return null
                    }
                }

                "view" -> {
                    val addressByChain = mutableMapOf<String, String>()
                    MBlockchain.supportedChains.forEach { blockchain ->
                        val address = uri.getQueryParameter(blockchain.name)
                        if (!address.isNullOrBlank()) {
                            if (blockchain.isValidAddress(address) ||
                                blockchain.isValidDNS(address)
                            ) {
                                addressByChain[blockchain.name] = address
                            }
                        }
                    }
                    val evmAddress = uri.getQueryParameter(MBlockchain.VIEW_ACCOUNT_EVM_PARAM)
                    if (!evmAddress.isNullOrBlank() && MBlockchain.ethereum.isValidAddress(
                            evmAddress
                        )
                    ) {
                        MBlockchain.evmChains.forEach { chain ->
                            if (!addressByChain.containsKey(chain.name)) {
                                addressByChain[chain.name] = evmAddress
                            }
                        }
                    }
                    val network =
                        if (uri.getQueryParameter("testnet") ==
                            "true"
                        ) {
                            MBlockchainNetwork.TESTNET
                        } else {
                            MBlockchainNetwork.MAINNET
                        }
                    return Deeplink.View(
                        accountAddress = null,
                        network = network,
                        addressByChain = addressByChain
                    )
                }

                "nft" -> {
                    val nftAddress =
                        uri.pathSegments.firstOrNull()?.takeIf { it.isNotBlank() } ?: return null
                    val network =
                        if (uri.getQueryParameter("testnet") ==
                            "true"
                        ) {
                            MBlockchainNetwork.TESTNET
                        } else {
                            MBlockchainNetwork.MAINNET
                        }
                    return Deeplink.Nft(
                        accountAddress = null,
                        network = network,
                        nftAddress = nftAddress
                    )
                }

                else -> {
                    return null
                }
            }
        }

        private fun handleSend(uri: Uri): Deeplink? {
            // Format: mtw://send/{chain}:{address}?amount=...&token=...&text=...
            // Without a target, opens an empty send screen.
            val target = uri.pathSegments.firstOrNull()
                ?: return Deeplink.Send(
                    accountAddress = null,
                    chain = null,
                    address = null,
                    amount = null,
                    comment = null,
                    binary = null,
                    tokenId = null,
                    init = null,
                    expiry = null,
                    hasUnsupportedParams = false
                )
            val colonIndex = target.indexOf(':')
            if (colonIndex == -1) return null

            val chain = target.substring(0, colonIndex)
            val address = target.substring(colonIndex + 1).takeIf { it.isNotBlank() }

            val blockchain = MBlockchain.valueOfOrNull(chain) ?: return null
            if (!blockchain.isSupported) return null
            if (
                address != null &&
                !blockchain.isValidAddress(address) &&
                !blockchain.isValidDNS(address)
            ) {
                return null
            }

            var amount: String? = null
            var comment: String? = null
            var binary: String? = null
            var tokenId: String? = null
            var init: String? = null
            var expiry: Long? = null
            var hasUnsupportedParams = false

            uri.queryParameterNames.forEach { paramName ->
                val value = uri.getQueryParameter(paramName)
                if (!value.isNullOrEmpty()) {
                    when (paramName) {
                        "amount" -> amount = value
                        "text" -> comment = value
                        "bin" -> binary = value
                        "token" -> tokenId = LegacyTokenReference.resolve(value)
                        "init", "stateInit" -> init = value
                        "exp" -> expiry = value.toLongOrNull()
                        else -> hasUnsupportedParams = true
                    }
                }
            }

            return Deeplink.Send(
                accountAddress = null,
                chain = blockchain.name,
                address = address,
                amount = amount,
                comment = comment,
                binary = binary,
                tokenId = tokenId,
                init = init,
                expiry = expiry,
                hasUnsupportedParams = hasUnsupportedParams
            )
        }

        /** Debug builds only, and only from a link opened outside the app */
        internal fun parseE2EScanResultLink(
            data: String?,
            isDebug: Boolean,
            isUniversalLink: Boolean
        ): Deeplink.E2EScanResult? {
            if (!isDebug || isUniversalLink || data.isNullOrEmpty()) return null
            return Deeplink.E2EScanResult(accountAddress = null, data = data)
        }

        /** Links in the wild may name the asset by its legacy ID */
        internal fun parseStakeLink(
            asset: String?,
            token: String?,
            amount: String?,
            resolveToken: (String) -> String = LegacyTokenReference::resolve
        ): Deeplink.Stake? {
            if ((asset?.length ?: 0) > STAKE_PARAMETER_MAX_LENGTH ||
                (token?.length ?: 0) > STAKE_PARAMETER_MAX_LENGTH ||
                (amount?.length ?: 0) > STAKE_PARAMETER_MAX_LENGTH
            ) {
                return null
            }
            if (asset?.isBlank() == true || token?.isBlank() == true) return null
            val assetTokenId = asset?.let(resolveToken)
            val tokenParameter = token?.let(resolveToken)
            if (assetTokenId != null && tokenParameter != null && assetTokenId != tokenParameter) {
                return null
            }
            val tokenId = assetTokenId ?: tokenParameter
            if (amount != null && tokenId == null) return null
            if (amount != null && amount != "all" && (
                    !STAKE_AMOUNT_PATTERN.matches(amount) ||
                        amount.toBigDecimalOrNull()?.signum() != 1
                    )
            ) {
                return null
            }
            return Deeplink.Stake(accountAddress = null, tokenId = tokenId, amount = amount)
        }

        // Match the public /news/<id> route before the universal link loses its original path encoding.
        private fun parseNewsLink(uri: Uri, prefix: String): Deeplink.Agent? {
            val eventId = uri.lastPathSegment?.toIntOrNull() ?: return null
            if (eventId <= 0 || uri.encodedPath != "$prefix$eventId" ||
                uri.getQueryParameter("digest") != null
            ) {
                return null
            }
            return Deeplink.Agent(null, newsEventId = eventId)
        }

        internal fun parseAgentLink(news: String?, digest: String?): Deeplink.Agent {
            if (news != null && digest != null) return Deeplink.Agent(null)
            val eventId = news?.takeIf { it.all(Char::isDigit) }?.toIntOrNull()?.takeIf { it > 0 }
            val digestId = digest?.takeIf { value ->
                value.length in 1..MAX_DIGEST_ID_LENGTH &&
                    value.none { it.isWhitespace() || it.isISOControl() }
            }
            return Deeplink.Agent(null, newsEventId = eventId, digestId = digestId)
        }

        // Only percent escapes are decoded, as iOS `removingPercentEncoding` does: a `+` of a
        // base64 hash is not a space
        internal fun parseTransactionId(pathParts: List<String>): String {
            val rawTxId = pathParts.joinToString("/")
            return rawTxId.replace("+", "%2B").decodeUrlOrNull() ?: rawTxId
        }

        private fun extractId(pathname: String, pattern: String): String? {
            val regex = Regex(pattern)
            val match = regex.find(pathname)
            return match?.groups?.get(1)?.value
        }
    }
}

fun Uri.extractSubUri(): Uri? {
    // use only host for now
    val targetHost = pathSegments.firstOrNull() ?: return null
    return Uri.Builder()
        .scheme("https")
        .authority(targetHost)
        .build()
}

fun parseWalletUrl(uri: Uri): ParsedWalletUrl? {
    if ((uri.scheme != "ton" && uri.scheme != APP_SCHEME) || uri.host != "transfer") {
        return null
    }

    val updatedUrl =
        uri.buildUpon().encodedPath(uri.encodedPath).encodedQuery(uri.encodedQuery).build()

    var address: String? = null
    val path = updatedUrl.path?.trim('/') ?: ""
    if (AddressHelpers.isValidAddress(path) || DNSHelpers.isDnsDomain(path)) {
        address = path
    }

    var amount: String? = null
    var binary: String? = null
    var comment: String? = null
    var expiry: Long? = null
    var init: String? = null
    var jetton: String? = null
    var token: String? = null

    var hasUnsupportedParams = false

    updatedUrl.queryParameterNames.forEach { paramName ->
        val value = updatedUrl.getQueryParameter(paramName)
        if (!value.isNullOrEmpty()) {
            when (paramName) {
                "amount" -> amount = value
                "bin" -> binary = value
                "exp" -> expiry = value.toLongOrNull()
                "init", "stateInit" -> init = value
                "jetton" -> jetton = value
                "text" -> comment = value
                "token" -> token = LegacyTokenReference.resolve(value)
                else -> hasUnsupportedParams = true
            }
        }
    }

    return ParsedWalletUrl(
        address = address ?: "",
        amount = amount,
        binary = binary,
        comment = comment,
        expiry = expiry,
        init = init,
        jetton = jetton,
        token = token,
        hasUnsupportedParams = hasUnsupportedParams
    )
}

data class ParsedWalletUrl(
    val address: String,
    val amount: String?,
    val binary: String?,
    val comment: String?,
    val expiry: Long?,
    val init: String?,
    val jetton: String?,
    val token: String?,
    val hasUnsupportedParams: Boolean
)
