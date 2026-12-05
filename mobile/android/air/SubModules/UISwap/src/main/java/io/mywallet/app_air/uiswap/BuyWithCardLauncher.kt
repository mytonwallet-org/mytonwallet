package io.mywallet.app_air.uiswap

import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uiinappbrowser.CustomTabsBrowser
import io.mywallet.app_air.uisend.send.ProviderDocuments
import io.mywallet.app_air.uisend.send.ProviderTermsConsent
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.OnRampCurrencyPolicy
import java.lang.ref.WeakReference

object BuyWithCardLauncher {

    // Null when nothing is offered on this chain, which is the only correct answer: naming a currency
    // of its own here is what would let the app offer one the server withdrew
    fun preferredBaseCurrency(chain: String): MBaseCurrency? {
        val preferred = if (ConfigStore.countryCode == "RU") {
            MBaseCurrency.RUB
        } else {
            WalletCore.baseCurrency
        }
        return OnRampCurrencyPolicy.preferredCurrency(chain, listOf(preferred))
    }

    fun supportedBaseCurrencies(chain: String): List<MBaseCurrency> =
        OnRampCurrencyPolicy.supportedCurrencies(chain)

    // A menu or a form drawn before a config update may still offer a currency the server withdrew
    private fun isAllowed(chain: String, baseCurrency: MBaseCurrency): Boolean =
        supportedBaseCurrencies(chain).contains(baseCurrency)

    // The ruble goes through AvanChange and every other currency through MoonPay, as in `buyWithCardUrl`
    private fun requestConsent(
        caller: WViewController,
        baseCurrency: MBaseCurrency,
        onContinue: () -> Unit
    ) {
        val documents = if (baseCurrency == MBaseCurrency.RUB) {
            ProviderDocuments.avanchange()
        } else {
            ProviderDocuments.MOONPAY
        }
        ProviderTermsConsent.request(caller, documents, onContinue = onContinue)
    }

    fun buyWithCardUrl(
        chain: String,
        baseCurrency: MBaseCurrency,
        onReceive: (url: String?, error: MBridgeError?) -> Unit
    ) {
        when (baseCurrency) {
            MBaseCurrency.RUB -> {
                val address = AccountStore.activeAccount?.tonAddress ?: ""
                onReceive(
                    "https://dreamwalkers.io/ru/mytonwallet/?wallet=$address&give=CARDRUB&take=TON&type=buy",
                    null
                )
            }

            MBaseCurrency.USD, MBaseCurrency.EUR -> {
                if (WalletCore.bridge == null) {
                    onReceive(null, MBridgeError.Type.BRIDGE_INTERRUPTED)
                    return
                }
                val activeTheme = if (ThemeManager.isDark) "dark" else "light"
                WalletCore.call(
                    ApiMethod.Other.GetMoonpayOnrampUrl(
                        ApiMethod.Other.GetMoonpayOnrampUrl.Params(
                            chain = chain,
                            addressByChain =
                                AccountStore.activeAccount?.addressByChain ?: emptyMap(),
                            theme = activeTheme,
                            currency = baseCurrency.currencyCode
                        )
                    )
                ) { result, error ->
                    onReceive(result?.url, error?.parsed)
                }
            }

            else -> onReceive(null, null)
        }
    }

    /**
     * Asks for the provider terms and opens the widget. The allowed currencies and [canOpen] are
     * checked again on Continue, since either may change while the dialog is open
     */
    fun open(
        caller: WeakReference<WViewController>,
        chain: String,
        baseCurrency: MBaseCurrency,
        canOpen: () -> Boolean = { true },
        onLoadingChange: (isLoading: Boolean) -> Unit = {}
    ) {
        val viewController = caller.get() ?: return
        if (!isAllowed(chain, baseCurrency)) {
            viewController.showError(MBridgeError.Type.SERVER_ERROR)
            return
        }
        requestConsent(viewController, baseCurrency) {
            if (!canOpen()) return@requestConsent
            if (!isAllowed(chain, baseCurrency)) {
                caller.get()?.showError(MBridgeError.Type.SERVER_ERROR)
                return@requestConsent
            }
            onLoadingChange(true)
            buyWithCardUrl(chain, baseCurrency) { url, error ->
                onLoadingChange(false)
                val context = caller.get()?.context
                if (context != null && url != null) {
                    CustomTabsBrowser.open(context, url)
                } else {
                    caller.get()?.showError(error)
                }
            }
        }
    }

    fun launch(caller: WeakReference<WViewController>, chain: String) {
        // Entry points that cannot observe config updates still route here, so refuse instead of
        // falling back to a currency the server no longer allows
        val baseCurrency = preferredBaseCurrency(chain)
        if (baseCurrency == null) {
            caller.get()?.showError(MBridgeError.Type.SERVER_ERROR)
            return
        }
        open(caller, chain, baseCurrency)
    }
}
