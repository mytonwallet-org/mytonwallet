package io.mywallet.app_air.walletcontext

import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import io.mywallet.app_air.walletcontext.helpers.WordCheckMode
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.models.MWalletSettingsViewMode
import java.lang.ref.WeakReference

enum class DeeplinkOpenSource {
    OS_EXTERNAL,
    IN_APP_BROWSER,
    INTERNAL_UI,
    QR_SCAN,
    AGENT,
    SEARCH;

    val requiresFreshAuth: Boolean
        get() = this != INTERNAL_UI

    val canRouteOfframp: Boolean
        get() = this == OS_EXTERNAL || this == INTERNAL_UI || this == AGENT
}

interface WalletContextManagerDelegate {
    fun restartApp()
    fun getAddAccountVC(network: MBlockchainNetwork): Any
    fun getWalletAddedVC(isNew: Boolean, importedAccountsCount: Int = 1): Any
    fun getWordCheckVC(
        network: MBlockchainNetwork,
        words: Array<String>,
        initialWordIndices: List<Int>,
        mode: WordCheckMode
    ): Any

    fun getImportLedgerVC(network: MBlockchainNetwork): Any
    fun getAddViewAccountVC(network: MBlockchainNetwork): Any

    fun getWalletsTabsVC(viewMode: MWalletSettingsViewMode): Any

    fun getHiddenNftsVC(accountId: String): Any
    fun getReceiveVC(
        chain: String,
        buyingTokenId: String?,
        isAccountSwitchable: Boolean = true
    ): Any?

    fun themeChanged(animated: Boolean = true)
    fun protectedModeChanged()
    fun lockScreen(startWithBiometrics: Boolean = true)
    fun isAppUnlocked(): Boolean
    fun handleDeeplink(
        deeplink: String,
        source: DeeplinkOpenSource = DeeplinkOpenSource.OS_EXTERNAL
    ): Boolean

    fun openASingleWallet(
        network: MBlockchainNetwork,
        addressByChainString: Map<String, String>,
        name: String?
    )

    fun requestNotificationPermission(onResult: (Boolean) -> Unit)

    fun walletIsReady()
    fun isWalletReady(): Boolean
    fun showError(error: String?)
    fun recreateBridge()

    fun bindQrCodeButton(
        context: Context,
        button: View,
        onResult: (String) -> Unit,
        parseDeepLinks: Boolean = true
    )

    /**
     * Lets the search [field] dictate its query into [input] as the Agent's field does, once the user allowed the
     * Agent: a microphone at the field's end shows while the empty [input] has the focus, or whenever it is empty with
     * [isMicrophoneShownAtRest]
     */
    fun bindSearchDictation(
        field: FrameLayout,
        input: EditText,
        isMicrophoneShownAtRest: Boolean = false
    )
}

object WalletContextManager {
    var delegate: WeakReference<WalletContextManagerDelegate>? = null
        private set

    fun setDelegate(delegate: WalletContextManagerDelegate?) {
        this.delegate = delegate?.let { WeakReference(it) }
    }

    fun getMainActivityIntent(context: Context): Intent = checkNotNull(
        context.packageManager.getLaunchIntentForPackage(context.packageName)
    ) { "No launch intent for own package" }
}
