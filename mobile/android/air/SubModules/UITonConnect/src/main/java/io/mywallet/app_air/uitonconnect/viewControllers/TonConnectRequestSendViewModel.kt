package io.mywallet.app_air.uitonconnect.viewControllers

import android.graphics.RectF
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.AbsoluteSizeSpan
import android.text.style.ClickableSpan
import android.view.Gravity
import android.view.View
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import io.mywallet.app_air.uicomponents.adapter.BaseListItem
import io.mywallet.app_air.uicomponents.adapter.implementation.Item
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.styleDots
import io.mywallet.app_air.uicomponents.helpers.DappWarningPopupHelpers
import io.mywallet.app_air.uicomponents.helpers.FakeLoading
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.spans.WForegroundColorSpan
import io.mywallet.app_air.uicomponents.helpers.spans.WSpacingSpan
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uitonconnect.viewControllers.send.adapter.TonConnectItem
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletbasecontext.utils.formatStartEndAddress
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
import io.mywallet.app_air.walletbasecontext.utils.toProcessedSpannableStringBuilder
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.CoinUtils
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.helpers.DappFeeHelpers
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiDappTransfer
import io.mywallet.app_air.walletcore.moshi.ApiParsedPayload
import io.mywallet.app_air.walletcore.moshi.ApiParsedStateInit
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.MSignDataPayload
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.ConfirmDappRequestSendTransaction
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Transfer.SignDappTransfers
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Transfer.SignDappTransfers.Options
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.moshi.explainedFee.MExplainedTransferFee
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFee
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeePrecision
import io.mywallet.app_air.walletcore.moshi.explainedFee.MFeeTerms
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.DappsStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import io.mywallet.app_air.walletcore.toAmountString
import java.math.BigDecimal
import java.math.BigInteger
import java.math.RoundingMode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private const val WRAPPED_TON_TOKEN_ID = "ton:EQCM3B12QK1e4yZSf8GtBRT0aLMNyEsBc_DhVfRRtOEffLez"
private const val UNKNOWN_TOKEN_SYMBOL = "[Unknown]"

internal fun buildSignDataUiItems(update: ApiUpdate.ApiUpdateDappSignData): List<BaseListItem> {
    val uiItems = mutableListOf<BaseListItem>()

    when (val payloadToSign = update.payloadToSign) {
        is MSignDataPayload.SignDataPayloadBinary -> {
            val payload = payloadToSign
            uiItems.addAll(
                listOf(
                    Item.ListTitle(
                        LocaleController.getString(
                            "Binary Data"
                        ),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.ExpandableText(payload.bytes)
                )
            )
        }

        is MSignDataPayload.SignDataPayloadCell -> {
            val payload = payloadToSign

            update.parsedPayloadToSign?.let { parsedPreview ->
                uiItems.addAll(
                    listOf(
                        Item.ListTitle(
                            LocaleController.getString(
                                "Parsed Cell"
                            ),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        Item.CopyableText(
                            formatParsedCellPreview(parsedPreview),
                            "Parsed Cell",
                            LocaleController.getString("Data Copied")
                        ),
                        Item.Gap()
                    )
                )
            }

            uiItems.addAll(
                listOf(
                    Item.ListTitle(
                        LocaleController.getString(
                            "Cell Schema"
                        ),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        payload.schema,
                        "Cell Schema",
                        LocaleController.getString("Data Copied")
                    ),
                    Item.Gap(),
                    Item.ListTitle(
                        LocaleController.getString(
                            "Cell Data"
                        ),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        payload.cell,
                        "Cell Data",
                        LocaleController.getString("Data Copied")
                    )
                )
            )
        }

        is MSignDataPayload.SignDataPayloadText -> {
            val payload = payloadToSign
            uiItems.addAll(
                listOf(
                    Item.ListTitle(
                        LocaleController.getString(
                            "Message"
                        ),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        payload.text,
                        "Message",
                        LocaleController.getString("Data Copied")
                    )
                )
            )
        }

        is MSignDataPayload.SignDataPayloadEip712 -> {
            val eip712 = payloadToSign
            fun pretty(value: Any?): String =
                org.json.JSONObject.wrap(value)?.toString() ?: value.toString()
            uiItems.addAll(
                listOf(
                    Item.ListTitle(
                        LocaleController.getString("Primary type"),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        eip712.primaryType,
                        "Primary type",
                        LocaleController.getString("Data Copied")
                    ),
                    Item.Gap(),
                    Item.ListTitle(
                        LocaleController.getString("EIP-712 typed data"),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        pretty(convertEip712TypesToMaps(eip712.types)),
                        "EIP-712 typed data",
                        LocaleController.getString("Data Copied")
                    ),
                    Item.Gap(),
                    Item.ListTitle(
                        LocaleController.getString("Domain"),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        pretty(eip712.domain),
                        "Domain",
                        LocaleController.getString("Data Copied")
                    ),
                    Item.Gap(),
                    Item.ListTitle(
                        LocaleController.getString("Message"),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    Item.CopyableText(
                        pretty(eip712.message),
                        "Message",
                        LocaleController.getString("Data Copied")
                    )
                )
            )
        }
    }

    signDataWarningKinds(update.payloadToSign).forEach { warning ->
        uiItems.add(Item.Gap())
        uiItems.add(Item.Alert(LocaleController.getString(warning.localizationKey)))
    }

    return uiItems
}

// `JSONObject.wrap` turns a `TypeField` into `null`, so the fields go to it as maps
internal fun convertEip712TypesToMaps(
    types: Map<String, List<MSignDataPayload.SignDataPayloadEip712.TypeField>>
): Map<String, List<Map<String, String>>> = types.mapValues { (_, fields) ->
    fields.map { mapOf("name" to it.name, "type" to it.type) }
}

private fun warningKey(isDangerous: Boolean, hasStateInit: Boolean): String? = when {
    isDangerous -> "\$hardware_payload_warning"
    hasStateInit -> "\$signature_warning"
    else -> null
}

internal fun requestWarningKey(update: ApiUpdate.ApiUpdateDappSendTransactions): String? =
    warningKey(update.isDangerous, update.hasStateInit)

internal fun messageWarningKey(transaction: ApiDappTransfer): String? =
    warningKey(transaction.isDangerous, !transaction.stateInit.isNullOrEmpty())

private fun warningItem(key: String?): Item.Alert? = key?.let {
    Item.Alert(LocaleController.getString(it).toProcessedSpannableStringBuilder())
}

internal fun stateInitSummary(parsed: ApiParsedStateInit): String {
    val walletName = parsed.walletName
    return when {
        !parsed.isDeployable -> LocaleController.getString("\$state_init_not_deployable")

        walletName == null -> LocaleController.getString("\$state_init_deploys_contract")

        else -> LocaleController.getStringWithKeyValues(
            "\$state_init_deploys_wallet",
            listOf(Pair("%version%", walletName))
        )
    }
}

internal fun stateInitUiItems(transaction: ApiDappTransfer): List<BaseListItem> {
    val stateInit = transaction.stateInit?.takeIf { it.isNotEmpty() } ?: return emptyList()
    return listOfNotNull(
        Item.Gap(),
        Item.ListTitle(
            LocaleController.getString("Contract Initialization Data"),
            topRounding = HeaderCell.TopRounding.NORMAL
        ),
        transaction.parsedStateInit?.let { parsed ->
            Item.CopyableText(
                stateInitSummary(parsed),
                "Contract Initialization Data",
                LocaleController.getString("Data Copied")
            )
        },
        Item.ExpandableText(stateInit)
    )
}

private fun formatParsedCellPreview(
    preview: ApiUpdate.ApiUpdateDappSignData.ParsedSignDataCellPreview
): String {
    val result = StringBuilder()
    result.append(preview.title)
    result.append(" · ")
        .append(LocaleController.getString("Bits"))
        .append(": ")
        .append(preview.bits)
        .append(" · ")
        .append(LocaleController.getString("References"))
        .append(": ")
        .append(preview.refs)
    preview.hash?.let {
        result.append(" · ").append(shortenHash(it))
    }
    preview.error?.let {
        result.append('\n')
            .append(LocaleController.getString("Parsing Error"))
            .append(": ")
            .append(it)
    }
    preview.fields.forEach { field ->
        result.append('\n')
        result.append("  ".repeat(field.depth.coerceAtLeast(0)))
        result.append(field.label).append(": ").append(field.value)
    }
    return result.toString()
}

private fun shortenHash(hash: String): String {
    if (hash.length <= 20) {
        return hash
    }
    return hash.take(10) + "..." + hash.takeLast(10)
}

class TonConnectRequestSendViewModel private constructor(
    private val update: ApiUpdate.ApiUpdateDappSignRequest
) : ViewModel() {
    private val transactionTokenIds =
        if (update is ApiUpdate.ApiUpdateDappSendTransactions) {
            update.transactions.map {
                it.payload?.payloadTokenId
            }
        } else {
            emptyList()
        }
    private val tokensMapFlow = TokenStore.tokensFlow.map { tokens ->
        Tokens(
            currency = WalletCore.baseCurrency,
            tokens = tokens?.tokens,
            list = transactionTokenIds.map {
                val t = tokens?.tokens?.get(it ?: TONCOIN_TOKEN_ID)
                Token(
                    tokenId = it ?: TONCOIN_TOKEN_ID,
                    token = t,
                    isUnknown = t == null && !tokens?.tokens.isNullOrEmpty()
                )
            }
        )
    }.distinctUntilChanged()
    val uiItemsFlow = tokensMapFlow.map(this::buildUiItems)

    val insufficientTokensFlow = combine(
        BalanceStore.balancesFlow,
        TokenStore.tokensFlow
    ) { balances, _ ->
        insufficientTokens(balances[update.accountId])
    }.distinctUntilChanged()

    private fun insufficientTokens(balances: Map<String, BigInteger>?): String? {
        if (update !is ApiUpdate.ApiUpdateDappSendTransactions) return null
        val nativeTokenId =
            MBlockchain.valueOfOrNull(update.operationChain)?.nativeTokenId ?: return null

        val totals = linkedMapOf<String, BigInteger>()
        fun addAmount(tokenId: String, amount: BigInteger) {
            totals[tokenId] = (totals[tokenId] ?: BigInteger.ZERO) + amount
        }

        for (transaction in update.transactions) {
            addAmount(nativeTokenId, transaction.amount + transaction.networkFee)

            val payload = transaction.payload
            if (payload is ApiParsedPayload.ApiTokensTransferPayload ||
                payload is ApiParsedPayload.ApiTokensTransferNonStandardPayload
            ) {
                val tokenId = payload.payloadTokenId
                val amount = payload.payloadTokenAmount
                if (tokenId != null && amount != null) addAmount(tokenId, amount)
            }
        }

        val insufficientSymbols = totals.mapNotNull { (tokenId, requiredAmount) ->
            val balanceTokenId = if (tokenId ==
                WRAPPED_TON_TOKEN_ID
            ) {
                MBlockchain.ton.nativeTokenId
            } else {
                tokenId
            }
            val availableBalance = balances?.get(balanceTokenId) ?: BigInteger.ZERO
            if (availableBalance < requiredAmount) {
                if (tokenId == WRAPPED_TON_TOKEN_ID) {
                    TokenStore.getToken(MBlockchain.ton.nativeTokenId)?.symbol ?: "TON"
                } else {
                    TokenStore.getToken(tokenId)?.symbol ?: UNKNOWN_TOKEN_SYMBOL
                }
            } else {
                null
            }
        }

        return if (insufficientSymbols.isEmpty()) null else insufficientSymbols.joinToString(", ")
    }

    private data class Tokens(
        val currency: MBaseCurrency,
        val tokens: Map<String, ApiTokenWithPrice>?,
        val list: List<Token>
    )

    private data class Token(
        val tokenId: String,
        val token: ApiTokenWithPrice?,
        val isUnknown: Boolean
    ) {
        val icon by lazy {
            token?.let {
                Content.of(it, showChain = false)
            } ?: TokenStore.getToken(tokenId)
                ?.takeIf { it.isBlockchainNative }
                ?.mBlockchain
                ?.let(Content::chain)
        }
    }

    data class UiState(val cancelButtonIsLoading: Boolean) {
        val isLocked = cancelButtonIsLoading
    }

    private val _uiStateFlow = MutableStateFlow(UiState(cancelButtonIsLoading = false))
    val uiStateFlow = _uiStateFlow.asStateFlow()

    fun cancel(promiseId: String, reason: String?, scope: CoroutineScope? = null) {
        if (isConfirmed) return
        assert(promiseId)
        if (_uiStateFlow.value.isLocked) {
            return
        }

        _uiStateFlow.value = _uiStateFlow.value.copy(cancelButtonIsLoading = true)
        (scope ?: viewModelScope).launch {
            if (WalletCore.isBridgeReady) {
                val t = FakeLoading.init()
                try {
                    WalletCore.call(
                        ApiMethod.DApp.CancelDappRequest(
                            promiseId = update.promiseId,
                            reason = reason
                        )
                    )
                    FakeLoading.start(500, t)
                } catch (err: JSWebViewBridge.ApiError) {
                    Logger.e(Logger.LogTag.TON_CONNECT, "cancelSendTransactions: $err")
                    // todo: show error
                }
            }
            _eventsFlow.tryEmit(Event.Close)
            _uiStateFlow.value = _uiStateFlow.value.copy(cancelButtonIsLoading = false)
        }
    }

    fun accept(promiseId: String, enclaveToken: String) {
        assert(promiseId)
        if (_uiStateFlow.value.isLocked) {
            return
        }

        viewModelScope.launch {
            when (update) {
                is ApiUpdate.ApiUpdateDappSendTransactions -> {
                    try {
                        val account = AccountStore.accountById(update.accountId) ?: return@launch
                        val dappChain = account.dappChain(update.operationChain) ?: return@launch
                        val signResult = WalletCore.call(
                            SignDappTransfers(
                                dappChain = dappChain,
                                accountId = update.accountId,
                                transactions = update.transactions,
                                options = Options(
                                    enclaveToken = enclaveToken,
                                    validUntil = update.validUntil,
                                    vestingAddress = update.vestingAddress,
                                    isLegacyOutput = update.isLegacyOutput
                                )
                            )
                        )
                        val mfaHash = (signResult as? Map<*, *>)?.get("mfaRequestHash") as? String
                        if (mfaHash != null) {
                            // The transfer is already signed and queued — only Telegram
                            // approval remains. Mark as confirmed so the request VC's
                            // teardown (which otherwise calls cancel(promiseId)) does
                            // not reject the dapp promise.
                            isConfirmed = true
                            _eventsFlow.tryEmit(Event.MfaRequested(mfaHash, update.promiseId))
                            return@launch
                        }
                        val signedMessages = when (signResult) {
                            is org.json.JSONArray -> signResult
                            is List<*> -> org.json.JSONArray(signResult)
                            else -> org.json.JSONArray(signResult?.toString().orEmpty())
                        }
                        WalletCore.call(
                            ConfirmDappRequestSendTransaction(
                                update.promiseId,
                                signedMessages
                            )
                        )
                        notifyDone(true, null)
                    } catch (err: JSWebViewBridge.ApiError) {
                        Logger.e(Logger.LogTag.TON_CONNECT, "submitSendTransactions: $err")
                        notifyDone(false, err.parsed)
                    }
                }

                is ApiUpdate.ApiUpdateDappSignData -> {
                    try {
                        val account = AccountStore.accountById(update.accountId) ?: return@launch
                        val dappChain = account.dappChain(update.operationChain) ?: return@launch
                        val dappUrl = update.dapp.url ?: return@launch
                        val signedData = WalletCore.call(
                            ApiMethod.Transfer.SignDappData(
                                dappChain = dappChain,
                                accountId = update.accountId,
                                dappUrl = dappUrl,
                                payloadToSign = update.payloadToSign,
                                enclaveToken = enclaveToken
                            )
                        )
                        WalletCore.call(
                            ApiMethod.DApp.ConfirmDappRequestSignData(
                                update.promiseId,
                                signedData
                            )
                        )
                        notifyDone(true, null)
                    } catch (err: JSWebViewBridge.ApiError) {
                        Logger.e(Logger.LogTag.TON_CONNECT, "submitSignData: $err")
                        notifyDone(false, err.parsed)
                    }
                }
            }
        }
    }

    var isConfirmed = false
    fun notifyDone(success: Boolean, err: MBridgeError?) {
        if (isConfirmed) return
        if (success) isConfirmed = true
        _eventsFlow.tryEmit(Event.Complete(success, err))
    }

    private fun assert(promiseId: String) {
        if (update.promiseId != promiseId) {
            // Theoretically unreachable code. Just for safety.
            throw IllegalStateException("PromiseId do not match")
        }
    }

    sealed class Event {
        data object Close : Event()
        data class Complete(val success: Boolean, val err: MBridgeError?) : Event()

        data class ShowWarningAlert(
            val title: String,
            val text: CharSequence,
            val allowLinkInText: Boolean = false
        ) : Event()

        data class OpenDappInBrowser(val url: String) : Event()

        data class MfaRequested(val requestHash: String, val promiseId: String) : Event()
    }

    private val _eventsFlow =
        MutableSharedFlow<Event>(replay = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val eventsFlow = _eventsFlow.asSharedFlow()

    private fun buildUiItems(tokens: Tokens): List<BaseListItem> {
        val uiItems = mutableListOf<BaseListItem>(
            TonConnectItem.SendRequestHeader(update, {
                val warningContent = DappWarningPopupHelpers.warningContent(
                    update.dapp.resolvedUrlTrustStatus
                ) {
                    WalletCore.call(
                        ApiMethod.DApp.DeleteDapp(
                            update.accountId,
                            update.dapp.url ?: "",
                            update.dapp.connectionUniqueId
                        ),
                        callback = { _, _ ->
                            WalletCore.notifyEvent(WalletEvent.DappRemoved(update.dapp))
                            DappsStore.refresh(update.accountId)
                        }
                    )
                    update.dapp.url?.let { url ->
                        _eventsFlow.tryEmit(Event.OpenDappInBrowser(url))
                    }
                }

                _eventsFlow.tryEmit(
                    Event.ShowWarningAlert(
                        warningContent.title.toString(),
                        warningContent.text,
                        allowLinkInText = true
                    )
                )
            })
        )

        uiItems.add(Item.Gap())

        when (update) {
            is ApiUpdate.ApiUpdateDappSendTransactions -> {
                if (update.shouldHideTransfers != true) {
                    uiItems.addAll(buildUiItemsListTransactions(update, tokens))

                    uiItems.addAll(
                        listOf(
                            Item.Gap()
                        )
                    )
                } else {
                    warningItem(requestWarningKey(update))?.let { alert ->
                        uiItems.add(alert)
                        uiItems.add(Item.Gap())
                    }
                }

                var previewFee: TonConnectItem.PreviewFee? = null
                update.emulation?.activities?.let { previewActivities ->
                    val isMultichain = WGlobalStorage.isMultichain(update.accountId)
                    val previewTitle = SpannableStringBuilder()
                    previewTitle.append(LocaleController.getString("Preview"))
                    previewTitle.append(" ", WSpacingSpan(6.dp), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                    ApplicationContextHolder.applicationContext.getDrawableCompat(
                        io.mywallet.app_air.icons.R.drawable.ic_warning_14
                    )?.let { drawable ->
                        val width = 12.dp
                        val height = 12.dp
                        drawable.setBounds(0, 0, width, height)
                        val imageSpan = VerticalImageSpan(drawable)
                        val start = previewTitle.length
                        previewTitle.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)

                        val clickableSpan = object : ClickableSpan() {
                            override fun onClick(widget: View) {
                                _eventsFlow.tryEmit(
                                    Event.ShowWarningAlert(
                                        LocaleController.getString("Warning"),
                                        LocaleController.getString("\$preview_not_guaranteed")
                                            .toProcessedSpannableStringBuilder()
                                    )
                                )
                            }
                        }
                        previewTitle.setSpan(
                            clickableSpan,
                            start,
                            previewTitle.length,
                            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                        )
                    }

                    val tonToken = MBlockchain.valueOfOrNull(update.operationChain)
                        ?.let { TokenStore.getToken(it.nativeTokenId) }
                    tonToken?.let {
                        val excessFee = previewActivities
                            .filterIsInstance<MApiTransaction.Transaction>()
                            .firstOrNull { it.type == ApiTransactionType.EXCESS }
                            ?.amount
                        val realFee = update.emulation?.realFee
                        realFee?.let {
                            if (realFee != BigInteger.ZERO) {
                                val realFeeTerms = MFeeTerms(
                                    token = null,
                                    native = realFee,
                                    stars = null
                                )
                                previewFee = TonConnectItem.PreviewFee(
                                    text = LocaleController.getStringWithKeyValues(
                                        "\$fee_value",
                                        listOf(
                                            Pair(
                                                "%fee%",
                                                "\u202D**~" + realFee.toString(
                                                    tonToken.decimals,
                                                    tonToken.symbol,
                                                    realFee.balanceDecimalsCount(tonToken),
                                                    false,
                                                    forceCurrencyToRight = true,
                                                    rounding = RoundingMode.HALF_UP
                                                ) + "**\u200F"
                                            )
                                        )
                                    ).toProcessedSpannableStringBuilder(),
                                    token = tonToken,
                                    feeDetails = excessFee?.let { excess ->
                                        val fullFee = realFee + excess
                                        MExplainedTransferFee(
                                            isGasless = false,
                                            fullFee = MFee(
                                                MFeePrecision.APPROXIMATE,
                                                MFeeTerms(
                                                    token = null,
                                                    native = fullFee,
                                                    stars = null
                                                ),
                                                fullFee
                                            ),
                                            realFee = MFee(
                                                MFeePrecision.APPROXIMATE,
                                                realFeeTerms,
                                                realFee
                                            ),
                                            excessFee = excess,
                                            canTransferFullBalance = false
                                        )
                                    }
                                )
                            }
                        }
                    }
                    uiItems.add(
                        Item.ListTitleValue(
                            previewTitle,
                            null
                        )
                    )

                    previewActivities.forEachIndexed { index, activity ->
                        uiItems.add(
                            Item.Activity(
                                activity = activity.apply {
                                    isEmulation = true
                                },
                                isMultichain = isMultichain,
                                accountId = AccountStore.activeAccountId ?: update.accountId,
                                isFirst = index == 0,
                                isLast = index == previewActivities.lastIndex
                            )
                        )
                    }
                }

                if (update.emulation?.activities.isNullOrEmpty()) {
                    uiItems.add(
                        Item.ListText(
                            title = LocaleController.getString("Preview is currently unavailable."),
                            paddingDp = RectF(16f, 24f, 16f, 24f),
                            Gravity.CENTER,
                            font = WFont.Regular.typeface,
                            textColor = WColor.SecondaryText,
                            textSize = 14f
                        )
                    )
                }

                previewFee?.let {
                    uiItems.add(Item.Gap(0))
                    uiItems.add(it)
                }
            }

            is ApiUpdate.ApiUpdateDappSignData -> {
                uiItems.addAll(buildSignDataUiItems(update))
            }
        }

        return uiItems
    }

    @Suppress("UNCHECKED_CAST")
    class Factory(private val update: ApiUpdate.ApiUpdateDappSignRequest) :
        ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            if (modelClass.isAssignableFrom(TonConnectRequestSendViewModel::class.java)) {
                return TonConnectRequestSendViewModel(update) as T
            }
            throw IllegalArgumentException("Unknown ViewModel class")
        }
    }

    companion object {
        private fun formatTransactionAmountString(
            chain: String,
            transaction: ApiDappTransfer,
            tokens: Tokens,
            includeNetworkFee: Boolean
        ): SpannableStringBuilder {
            val tonAmount = transaction.amount +
                if (!includeNetworkFee) BigInteger.ZERO else transaction.networkFee
            val amountByTokenId = mutableMapOf<String, BigInteger>()
            val payload = transaction.payload

            if (payload is ApiParsedPayload.ApiTokensTransferPayload ||
                payload is ApiParsedPayload.ApiTokensTransferNonStandardPayload ||
                payload is ApiParsedPayload.ApiTokensBurnPayload
            ) {
                val tokenId = payload.payloadTokenId
                val tokenAmount = payload.payloadTokenAmount
                if (tokenId != null && tokenAmount != null) {
                    amountByTokenId[tokenId] = tokenAmount
                }
            }

            if (tonAmount != BigInteger.ZERO || amountByTokenId.isEmpty()) {
                MBlockchain.valueOfOrNull(chain)?.let {
                    amountByTokenId[it.nativeTokenId] = tonAmount
                }
            }

            if (amountByTokenId.isEmpty()) {
                return SpannableStringBuilder()
            }

            val sortedEntries = amountByTokenId.entries.sortedBy { (tokenId, _) ->
                if (TokenStore.getToken(tokenId)?.isBlockchainNative == true) 0 else 1
            }

            val amountParts = sortedEntries.mapNotNull { (tokenId, amount) ->
                if (amount == BigInteger.ZERO) return@mapNotNull null

                val token = tokens.tokens?.get(tokenId) ?: TokenStore.getToken(tokenId)
                token?.let {
                    CoinUtils.setSpanToSymbolPart(
                        SpannableStringBuilder(amount.toAmountString(it)),
                        WForegroundColorSpan(WColor.SecondaryText)
                    )
                }
            }

            return when {
                amountParts.isEmpty() -> SpannableStringBuilder()

                amountParts.size == 1 -> amountParts[0]

                else -> {
                    val result = SpannableStringBuilder()
                    amountParts.forEachIndexed { index, part ->
                        if (index > 0) {
                            result.append(" + ")
                        }
                        result.append(part)
                    }
                    result
                }
            }
        }

        private fun formatTransactionAmountInBaseCurrencyString(
            transaction: ApiDappTransfer,
            token: Token,
            baseCurrency: MBaseCurrency
        ): SpannableStringBuilder? {
            if (token.isUnknown) return null

            // Tokens
            val tokenWithPrice = token.token ?: return null
            val nativeToken =
                TokenStore.getToken(tokenWithPrice.mBlockchain?.nativeTokenId) ?: return null

            // Token amount
            val tokenAmount = if (transaction.payload?.payloadIsToken == true) {
                transaction.payload?.payloadTokenAmount ?: BigInteger.ZERO
            } else {
                BigInteger.ZERO
            }
            val tokenAmountInBaseCurrency =
                CoinUtils.toBigDecimal(tokenAmount, tokenWithPrice.decimals) *
                    BigDecimal.valueOf(tokenWithPrice.price ?: 0.0)

            val feeAmount =
                if (transaction.payload?.payloadIsToken == true) {
                    BigInteger.ZERO
                } else {
                    transaction.amount
                }
            val feeAmountInBaseCurrency =
                CoinUtils.toBigDecimal(feeAmount, nativeToken.decimals) *
                    BigDecimal.valueOf(nativeToken.price ?: 0.0)

            return nativeToken.let {
                val totalBaseCurrencyAmount = tokenAmountInBaseCurrency + feeAmountInBaseCurrency
                SpannableStringBuilder(
                    CoinUtils.fromDecimal(
                        totalBaseCurrencyAmount,
                        9
                    )?.toString(
                        currency = baseCurrency.sign,
                        decimals = 9,
                        currencyDecimals = totalBaseCurrencyAmount.smartDecimalsCount(),
                        showPositiveSign = false,
                        rounding = RoundingMode.DOWN
                    )
                )
            }
        }

        private fun formatAddressSubtitle(transaction: ApiDappTransfer): SpannableStringBuilder {
            val addressLines = mutableListOf(
                LocaleController.getString("to") + " " +
                    transaction.toAddress.formatStartEndAddress()
            )
            transaction.payloadRecipientAddress?.let { payloadRecipientAddress ->
                addressLines.add(
                    LocaleController.getString("Recipient") + " " +
                        payloadRecipientAddress.formatStartEndAddress()
                )
            }
            return SpannableStringBuilder(addressLines.joinToString(" · ")).apply {
                styleDots()
            }
        }

        private fun formatTonAmount(amount: BigInteger): String {
            val token = TokenStore.getToken(TONCOIN_TOKEN_ID)
            val decimals = token?.decimals ?: 9
            val symbol = token?.symbol ?: "TON"
            return amount.toString(
                decimals = decimals,
                currency = symbol,
                currencyDecimals = amount.smartDecimalsCount(decimals, token?.amountPrecision),
                showPositiveSign = false,
                rounding = RoundingMode.DOWN
            )
        }

        private fun teleitemDisplayName(nftName: String?, nftAddress: String): String =
            if (nftName.isNullOrEmpty()) nftAddress else nftName

        private fun nestedTransactionText(payload: ApiParsedPayload?): String? = when (payload) {
            is ApiParsedPayload.ApiTeleitemStartAuctionPayload ->
                LocaleController.getStringWithKeyValues(
                    "\$dapp_teleitem_start_auction_payload",
                    listOf(
                        "%name%" to teleitemDisplayName(payload.nftName, payload.nftAddress),
                        "%amount%" to formatTonAmount(payload.initialMinBid)
                    )
                )

            is ApiParsedPayload.ApiTeleitemCancelAuctionPayload ->
                LocaleController.getStringWithKeyValues(
                    "\$dapp_teleitem_cancel_auction_payload",
                    listOf(
                        "%name%" to teleitemDisplayName(payload.nftName, payload.nftAddress)
                    )
                )

            is ApiParsedPayload.ApiTeleitemDeployPayload ->
                LocaleController.getStringWithKeyValues(
                    "\$dapp_teleitem_deploy_payload",
                    listOf(
                        "%name%" to payload.tokenName,
                        "%amount%" to formatTonAmount(payload.initialMinBid)
                    )
                )

            is ApiParsedPayload.ApiTeleitemBidInfoPayload ->
                LocaleController.getStringWithKeyValues(
                    "\$dapp_teleitem_bid_info_payload",
                    listOf("%amount%" to formatTonAmount(payload.amount))
                )

            is ApiParsedPayload.ApiTeleitemReturnBidPayload ->
                LocaleController.getString("\$dapp_teleitem_return_bid_payload")

            else -> null
        }

        private fun formatCurrencyAmount(
            amount: String,
            currencySign: String
        ): SpannableStringBuilder = SpannableStringBuilder(amount).apply {
            setSpan(
                AbsoluteSizeSpan(36, true),
                0,
                length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )

            val decimalStart = amount.indexOf('.')
            if (decimalStart >= 0) {
                val decimalEnd = amount.indexOf(' ', decimalStart).takeIf { it >= 0 }
                    ?: amount.length
                setSpan(
                    WForegroundColorSpan(WColor.Decimals),
                    decimalStart,
                    decimalEnd,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                setSpan(
                    AbsoluteSizeSpan(28, true),
                    decimalStart,
                    decimalEnd,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }

            val currencyStart = amount.indexOf(currencySign)
            if (currencyStart >= 0) {
                val spanStart =
                    if (currencyStart > 0 && amount[currencyStart - 1] == ' ') {
                        currencyStart - 1
                    } else {
                        currencyStart
                    }
                val currencyEnd = currencyStart + currencySign.length
                setSpan(
                    WForegroundColorSpan(WColor.Decimals),
                    spanStart,
                    currencyEnd,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                setSpan(
                    AbsoluteSizeSpan(32, true),
                    spanStart,
                    currencyEnd,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
            }
        }

        private fun buildUiItemsListTransactions(
            update: ApiUpdate.ApiUpdateDappSendTransactions,
            tokens: Tokens
        ): List<BaseListItem> {
            val uiItems = mutableListOf<BaseListItem>()
            uiItems.add(
                Item.ListTitle(
                    LocaleController.getPlural(update.transactions.size, "\$many_transactions"),
                    topRounding = HeaderCell.TopRounding.NORMAL
                )
            )

            var totalPrice = BigDecimal.ZERO

            for (a in 0..<update.transactions.size) {
                val transaction = update.transactions[a]
                val token = tokens.list[a]
                val nativeToken = tokens.tokens?.get(token.token?.mBlockchain?.nativeTokenId)
                val tokenIcon = token.icon
                val payload = transaction.payload

                val amount = if (payload?.payloadIsToken == true && !token.isUnknown) {
                    transaction.payload?.payloadTokenAmount ?: BigInteger.ZERO
                } else {
                    transaction.amount
                }

                val totalFee = transaction.networkFee + if (payload?.payloadIsToken == true) {
                    transaction.amount
                } else {
                    BigInteger.ZERO
                }

                token.token?.let { token ->
                    totalPrice += amount.toBigDecimal(token.decimals) * BigDecimal.valueOf(
                        token.price ?: 0.0
                    )
                }
                nativeToken?.let { nativeToken ->
                    totalPrice += totalFee.toBigDecimal(nativeToken.decimals) * BigDecimal.valueOf(
                        nativeToken.price ?: 0.0
                    )
                }

                uiItems.add(
                    Item.IconDualLine(
                        image = tokenIcon,
                        title = formatTransactionAmountString(
                            update.operationChain,
                            transaction,
                            tokens,
                            true
                        ),
                        subtitle = formatAddressSubtitle(transaction),
                        clickable = Item.Clickable.Items(
                            buildUiItemsSingleTransaction(
                                update.accountId,
                                update.operationChain,
                                transaction,
                                tokens,
                                a
                            )
                        )
                    )
                )
            }

            val summaryItems = mutableListOf<BaseListItem>()
            val minimumTotalPrice = TokenStore.baseCurrencyRate
                ?.takeIf { it.isFinite() && it > 0.0 }
                ?.let { BigDecimal.valueOf(it) * BigDecimal("0.5") }
            if (minimumTotalPrice != null && totalPrice > minimumTotalPrice) {
                CoinUtils.fromDecimal(totalPrice, 9)?.toString(
                    currency = tokens.currency.sign,
                    decimals = 9,
                    currencyDecimals = tokens.currency.decimalsCount,
                    showPositiveSign = false,
                    rounding = RoundingMode.DOWN
                )?.let { totalCurrencyAmount ->
                    summaryItems.add(
                        TonConnectItem.CurrencyAmount(
                            formatCurrencyAmount(totalCurrencyAmount, tokens.currency.sign)
                        )
                    )
                    summaryItems.add(Item.Gap())
                }
            }

            warningItem(requestWarningKey(update))?.let { alert ->
                summaryItems.add(alert)
                summaryItems.add(Item.Gap())
            }

            uiItems.addAll(0, summaryItems)
            return uiItems
        }

        private fun buildUiItemsSingleTransaction(
            accountId: String,
            chain: String,
            transaction: ApiDappTransfer,
            tokens: Tokens,
            index: Int
        ): List<BaseListItem> {
            val token = tokens.list[index]
            val uiItems = mutableListOf<BaseListItem>()
            val tokenIcon = token.icon
            val nativeToken =
                TokenStore.getToken(token.token?.mBlockchain?.nativeTokenId ?: TONCOIN_TOKEN_ID)

            val payload = transaction.payload
            val addressTitle = if (transaction.payloadRecipientAddress == null) {
                "Receiving Address"
            } else {
                "Contract Address"
            }

            warningItem(messageWarningKey(transaction))?.let { alert ->
                uiItems.add(alert)
                uiItems.add(Item.Gap())
            }

            uiItems.addAll(
                listOf(
                    Item.ListTitle(
                        LocaleController.getString(addressTitle),
                        topRounding = HeaderCell.TopRounding.NORMAL
                    ),
                    TonConnectItem.Address(
                        accountId = accountId,
                        chain = chain,
                        address = transaction.toAddress
                    ),
                    Item.Gap()
                )
            )

            transaction.payloadRecipientAddress?.let { payloadRecipientAddress ->
                uiItems.addAll(
                    listOf(
                        Item.ListTitle(
                            LocaleController.getString("Recipient Address"),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        TonConnectItem.Address(
                            accountId = accountId,
                            chain = chain,
                            address = payloadRecipientAddress
                        ),
                        Item.Gap()
                    )
                )
            }

            if (payload?.payloadIsNft == true) {
                uiItems.addAll(
                    listOf(
                        Item.ListTitle(
                            LocaleController.getString("NFT"),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        Item.IconDualLine(
                            title = transaction.payload?.payloadNft?.name,
                            subtitle = DappFeeHelpers.calculateDappTransferFee(
                                chain,
                                transaction.networkFee,
                                BigInteger.ZERO
                            ),
                            image = Content(
                                image = Content.Image.Url(
                                    transaction.payload?.payloadNft?.image ?: ""
                                ),
                                rounding = Content.Rounding.Radius(8f.dp)
                            )
                        )
                    )
                )
            } else {
                uiItems.addAll(
                    listOfNotNull(
                        Item.ListTitle(
                            LocaleController.getString("Amount"),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        Item.IconDualLine(
                            title = formatTransactionAmountString(
                                chain,
                                transaction,
                                tokens,
                                false
                            ),
                            subtitle = formatTransactionAmountInBaseCurrencyString(
                                transaction,
                                token,
                                tokens.currency
                            ),
                            image = tokenIcon
                        )
                    )
                )
                uiItems.addAll(
                    listOf(
                        Item.Gap(),
                        Item.ListTitle(
                            LocaleController.getString("Fee"),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        Item.IconDualLine(
                            title = nativeToken?.let {
                                CoinUtils.setSpanToSymbolPart(
                                    SpannableStringBuilder(
                                        transaction.networkFee.toString(
                                            nativeToken.decimals,
                                            nativeToken.symbol,
                                            transaction.networkFee.balanceDecimalsCount(
                                                nativeToken
                                            ),
                                            false,
                                            rounding = RoundingMode.HALF_UP
                                        )
                                    ),
                                    WForegroundColorSpan(WColor.SecondaryText)
                                )
                            },
                            subtitle = SpannableStringBuilder(
                                CoinUtils.fromDecimal(
                                    CoinUtils.toBigDecimal(transaction.networkFee, 9) *
                                        BigDecimal.valueOf(nativeToken?.price ?: 0.0),
                                    9
                                )?.toString(
                                    currency = tokens.currency.sign,
                                    decimals = 9,
                                    currencyDecimals = transaction.networkFee.smartDecimalsCount(9),
                                    showPositiveSign = false,
                                    rounding = RoundingMode.DOWN
                                )
                            ),
                            image = null
                        )
                    )
                )
            }

            val comment = payload?.payloadComment
            comment?.let { text ->
                uiItems.addAll(
                    listOf(
                        Item.Gap(),
                        Item.ListTitle(
                            LocaleController.getString("Comment"),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        Item.CopyableText(
                            text,
                            "Comment",
                            LocaleController.getString("Comment Copied")
                        )
                    )
                )
            }

            val nestedText = nestedTransactionText(payload)
            if (nestedText != null) {
                uiItems.addAll(
                    listOf(
                        Item.Gap(),
                        Item.ListTitle(
                            LocaleController.getString("Nested Transaction"),
                            topRounding = HeaderCell.TopRounding.NORMAL
                        ),
                        Item.ExpandableText(nestedText)
                    )
                )
            } else if (payload !is ApiParsedPayload.ApiCommentPayload) {
                transaction.rawPayload?.let { base64 ->
                    uiItems.addAll(
                        listOf(
                            Item.Gap(),
                            Item.ListTitle(
                                LocaleController.getString("Payload"),
                                topRounding = HeaderCell.TopRounding.NORMAL
                            ),
                            Item.ExpandableText(base64)
                        )
                    )
                }
            }

            uiItems.addAll(stateInitUiItems(transaction))

            return uiItems
        }
    }
}
