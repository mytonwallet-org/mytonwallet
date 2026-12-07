package io.mywallet.app_air.ledger.screens.ledgerConnect

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.isGone
import androidx.core.view.isVisible
import io.mywallet.app_air.ledger.LedgerManager
import io.mywallet.app_air.ledger.connectionManagers.LedgerBleManager
import io.mywallet.app_air.ledger.screens.ledgerConnect.views.LedgerConnectStepStatusView
import io.mywallet.app_air.ledger.screens.ledgerConnect.views.LedgerConnectStepView
import io.mywallet.app_air.ledger.screens.ledgerWallets.LedgerWalletsVC
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uicomponents.commonViews.ReversedCornerViewUpsideDown
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.viewControllers.MfaActionConfirmVC
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.uicomponents.widgets.setOnMenuClickListener
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ThemeManager
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.R
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.JSWebViewBridge
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.helpers.ActivityHelpers
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiForeignUnstakeDraft
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiTonConnectProof
import io.mywallet.app_air.walletcore.moshi.LocalActivityParams
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.ConfirmDappRequestConnect
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.ConfirmDappRequestConnect.Request
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.ConfirmDappRequestSendTransaction
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.ConfirmWalletConnectPaySignData
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.ConfirmWalletConnectPaySignTransaction
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.DApp.SignDappProof
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Domains.SubmitDnsChangeWallet
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Domains.SubmitDnsRenewal
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Nft.SubmitNftTransfer
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Staking.SubmitStakingClaimOrUnlock
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Transfer.SignDappTransfers
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.Transfer.SignDappTransfers.Options
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONObject

class LedgerConnectVC(
    context: Context,
    private val mode: Mode,
    private val headerView: View? = null,
    private val onCancel: (() -> Unit)? = null
) : WViewController(context),
    WThemedView,
    WalletCore.EventObserver {
    @Suppress("ktlint:standard:property-naming")
    override val TAG = "LedgerConnect"

    override val isContentWidthCapped = true

    sealed class Mode {
        data class AddAccount(val network: MBlockchainNetwork) : Mode()
        data class ConnectToSubmitTransfer(
            val address: String,
            val signData: SignData,
            val onDone: () -> Unit
        ) : Mode()

        val accountId: String?
            get() {
                return when (this) {
                    is AddAccount -> {
                        null
                    }

                    is ConnectToSubmitTransfer -> {
                        signData.accountId
                    }
                }
            }
    }

    sealed class SignData {
        abstract val accountId: String

        data class SignTransfer(
            override val accountId: String,
            val transferOptions: MApiSubmitTransferOptions,
            val tokenId: String,
            val localActivityParams: LocalActivityParams? = null,
            val payload: JSONObject? = null
        ) : SignData()

        data class SignDappTransfers(
            override val accountId: String,
            val update: ApiUpdate.ApiUpdateDappSendTransactions
        ) : SignData()

        data class SignDappData(
            override val accountId: String,
            val update: ApiUpdate.ApiUpdateDappSignData
        ) : SignData()

        data class SignWalletConnectPayTransfers(
            override val accountId: String,
            val update: ApiUpdate.ApiUpdateWalletConnectPaySignTransaction
        ) : SignData()

        data class SignWalletConnectPaySignData(
            override val accountId: String,
            val update: ApiUpdate.ApiUpdateWalletConnectPaySignData
        ) : SignData()

        data class SignLedgerProof(
            override val accountId: String,
            val operationChain: String,
            val promiseId: String,
            val proof: ApiTonConnectProof
        ) : SignData()

        data class SignNftTransfer(
            override val accountId: String,
            val nfts: List<ApiNft>,
            val toAddress: String,
            val comment: String?,
            val realFee: BigInteger?,
            val isNftBurn: Boolean
        ) : SignData()

        data class Staking(
            val isStaking: Boolean,
            override val accountId: String,
            val amount: BigInteger,
            val stakingState: StakingState,
            val realFee: BigInteger
        ) : SignData() {
            val estimatedUnstakePayoutAt = if (isStaking) {
                null
            } else {
                stakingState.getEstimatedUnstakePayoutAt(amount)
            }
        }

        data class ForeignUnstake(
            override val accountId: String,
            val chain: String,
            val providerName: String,
            val draft: ApiForeignUnstakeDraft
        ) : SignData()

        data class ClaimRewards(
            override val accountId: String,
            val stakingState: StakingState,
            val realFee: BigInteger
        ) : SignData()

        data class RenewNfts(
            override val accountId: String,
            val nfts: List<ApiNft>,
            val realFee: BigInteger
        ) : SignData()

        data class LinkNftToWallet(
            override val accountId: String,
            val nft: ApiNft,
            val address: String?,
            val realFee: BigInteger
        ) : SignData()
    }

    override val shouldDisplayTopBar = true
    override val shouldDisplayBottomBar = true

    private val ledgerImage = AppCompatImageView(context).apply {
        id = View.generateViewId()
    }

    private val connectLedgerStep = LedgerConnectStepView(
        context,
        LocaleController.getString("Connect your Ledger")
    ).apply {
        state = LedgerConnectStepStatusView.State.IN_PROGRESS
    }

    private val openTonAppStep = LedgerConnectStepView(
        context,
        LocaleController.getString("Unlock it and open the TON App")
    )

    private val signOnDeviceStep: LedgerConnectStepView by lazy {
        LedgerConnectStepView(
            context,
            LocaleController.getString(
                if (mode is Mode.ConnectToSubmitTransfer &&
                    mode.signData is SignData.SignLedgerProof
                ) {
                    "\$ledger_verify_address_on_device"
                } else {
                    "Please confirm transfer on your Ledger"
                }
            )
        )
    }

    private val stepsView = LinearLayout(context).apply {
        id = UIComponentsR.id.ledger_connect_steps
        orientation = LinearLayout.VERTICAL
        addView(connectLedgerStep, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        addView(openTonAppStep, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        if (mode is Mode.ConnectToSubmitTransfer) {
            addView(signOnDeviceStep, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
        gravity = Gravity.START
    }

    private val tryAgainButton = WButton(context, WButton.Type.PRIMARY).apply {
        visibility = View.INVISIBLE
    }

    private val informationView: WView by lazy {
        WView(context).apply {
            addView(
                ledgerImage,
                ViewGroup.LayoutParams(
                    WRAP_CONTENT,
                    if (headerView == null) 300.dp else 150.dp
                )
            )
            ledgerImage.setPaddingDp(16)
            setPadding(0, 0, 0, 16.dp)
            addView(stepsView, ViewGroup.LayoutParams(0, WRAP_CONTENT))
            addView(connectionTypeView, ViewGroup.LayoutParams(0, 48.dp))
            setConstraints {
                toTop(ledgerImage)
                toCenterX(ledgerImage)
                setVerticalBias(stepsView.id, 0f)
                topToBottom(stepsView, ledgerImage)
                toCenterX(stepsView, 48f)
                toCenterX(connectionTypeView, 40f)
                topToBottom(connectionTypeView, stepsView, 16f)
                toBottom(connectionTypeView)
            }
        }
    }

    val connectionTypeLabel = WLabel(context).apply {
        text = LocaleController.getString("Connection Type")
        setStyle(adaptiveFontSize(), WFont.Medium)
    }

    val connectionTypeValue = WLabel(context).apply {
        setStyle(adaptiveFontSize(), WFont.Medium)
    }

    val connectionTypeView: WView by lazy {
        WView(context).apply {
            addView(connectionTypeLabel)
            addView(connectionTypeValue)
            setConstraints {
                toStart(connectionTypeLabel, 16f)
                toCenterY(connectionTypeLabel)
                toEnd(connectionTypeValue, 16f)
                toCenterY(connectionTypeValue)
            }
        }
    }

    private val contentView: WView by lazy {
        WView(context).apply {
            headerView?.let {
                headerView.id = View.generateViewId()
                addView(headerView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            }
            addView(informationView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            setConstraints {
                headerView?.let {
                    toTop(headerView)
                    topToBottomPx(informationView, headerView, ViewConstants.GAP.dp)
                } ?: run {
                    toTop(informationView)
                }
            }

            connectionTypeValue.setOnMenuClickListener {
                WMenuPopup.present(
                    connectionTypeView,
                    listOf(
                        WMenuPopup.Item(
                            null,
                            LocaleController.getString("Bluetooth"),
                            false
                        ) {
                            tryAgain(LedgerManager.ConnectionMode.BLE)
                            updateConnectionTypeView()
                        },
                        WMenuPopup.Item(
                            null,
                            LocaleController.getString("USB"),
                            false
                        ) {
                            tryAgain(LedgerManager.ConnectionMode.USB)
                            updateConnectionTypeView()
                        }
                    ),
                    xOffset = connectionTypeView.width - 116.dp,
                    popupWidth = WRAP_CONTENT,
                    positioning = WMenuPopup.Positioning.ALIGNED
                )
            }
        }
    }

    private val scrollView by lazy {
        WScrollView(WeakReference(this)).apply {
            clipToPadding = false
            addView(
                contentView,
                ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            )
            onScrollStateChange = {
                updateBlurViews(scrollView = this)
            }
            setOnScrollChangeListener { _, _, _, _, _ ->
                updateBlurViews(scrollView = this)
            }
            overScrollMode = ScrollView.OVER_SCROLL_ALWAYS
            isVerticalScrollBarEnabled = false
        }
    }

    private val bottomReversedCornerViewUpsideDown: ReversedCornerViewUpsideDown =
        ReversedCornerViewUpsideDown(context, scrollView).apply {
            isGone = true
        }

    override fun setupViews() {
        super.setupViews()

        LedgerManager.init(context.applicationContext)

        title = when (mode) {
            is Mode.AddAccount -> {
                LocaleController.getString("Add Wallet")
            }

            is Mode.ConnectToSubmitTransfer -> {
                LocaleController.getString("Confirm")
            }
        }
        setupNavBar(true)
        if (navigationController?.viewControllers?.size == 1) {
            navigationBar?.addCloseButton()
        }

        view.addView(
            scrollView,
            ConstraintLayout.LayoutParams(0, 0).apply {
                matchConstraintMaxWidth = WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp
            }
        )
        view.addView(
            bottomReversedCornerViewUpsideDown,
            ConstraintLayout.LayoutParams(
                MATCH_PARENT,
                MATCH_CONSTRAINT
            )
        )
        view.addView(tryAgainButton, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        view.setConstraints {
            allEdges(scrollView)
            topToTop(
                bottomReversedCornerViewUpsideDown,
                tryAgainButton,
                -ViewConstants.GAP - ViewConstants.BLOCK_RADIUS
            )
            toBottom(bottomReversedCornerViewUpsideDown)
            toCenterX(tryAgainButton, 20f)
            constrainMaxWidth(tryAgainButton.id, WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp - 40.dp)
            toBottomPx(
                tryAgainButton,
                20.dp + max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
            )
        }
        updateTheme()

        initBluetooth()
        tryAgain(LedgerManager.activeMode)

        WalletCore.registerObserver(this)
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        headerView?.setBackgroundColor(
            WColor.Background.color,
            0f,
            ViewConstants.BLOCK_RADIUS.dp
        )
        informationView.setBackgroundColor(
            WColor.Background.color,
            ViewConstants.BLOCK_RADIUS.dp
        )
        connectionTypeView.setBackgroundColor(WColor.SecondaryBackground.color, 16f.dp)
        connectionTypeLabel.setTextColor(WColor.PrimaryText.color)
        connectionTypeValue.setTextColor(WColor.SecondaryText.color)
        updateConnectionTypeView()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        scrollView.setPaddingLocalized(
            ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding + systemBarStartInset,
            (navigationController?.getSystemBars()?.top ?: 0) +
                WNavigationBar.DEFAULT_HEIGHT.dp,
            ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
            ViewConstants.GAP.dp + tryAgainButton.buttonHeight + 20.dp + max(
                (navigationController?.getSystemBars()?.bottom ?: 0),
                (navigationController?.imeInsetBottom ?: 0)
            )
        )
        view.setConstraints {
            toBottomPx(
                tryAgainButton,
                20.dp + max(
                    (navigationController?.getSystemBars()?.bottom ?: 0),
                    (navigationController?.imeInsetBottom ?: 0)
                )
            )
        }
    }

    private fun updateConnectionTypeView() {
        ledgerImage.setImageResource(
            if (LedgerManager.activeMode == LedgerManager.ConnectionMode.USB) {
                if (ThemeManager.isDark) {
                    R.drawable.img_ledger_usb_dark
                } else {
                    R.drawable.img_ledger_usb_light
                }
            } else {
                if (ThemeManager.isDark) {
                    R.drawable.img_ledger_bluetooth_dark
                } else {
                    R.drawable.img_ledger_bluetooth_light
                }
            }
        )

        val txt =
            LocaleController.getString(
                if (
                    (
                        LedgerManager.activeMode
                            ?: LedgerManager.ConnectionMode.BLE
                        ) == LedgerManager.ConnectionMode.BLE
                ) {
                    "Bluetooth"
                } else {
                    "USB"
                }
            ) + " "
        val ss = SpannableStringBuilder(txt)
        context.getDrawableCompat(
            io.mywallet.app_air.icons.R.drawable.ic_arrow_bottom_8
        )?.let { drawable ->
            drawable.mutate()
            drawable.setTint(WColor.SecondaryText.color)
            val width = 8.dp
            val height = 4.dp
            drawable.setBounds(0, 0, width, height)
            val imageSpan = VerticalImageSpan(drawable)
            ss.append(" ", imageSpan, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        connectionTypeValue.text = ss
    }

    // Bluetooth adapter (turn on bluetooth if required)
    private lateinit var bluetoothAdapter: BluetoothAdapter
    private val bluetoothStateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                BluetoothAdapter.ACTION_STATE_CHANGED -> {
                    when (
                        intent.getIntExtra(
                            BluetoothAdapter.EXTRA_STATE,
                            BluetoothAdapter.ERROR
                        )
                    ) {
                        BluetoothAdapter.STATE_ON -> {
                            startBleConnection()
                        }

                        BluetoothAdapter.STATE_OFF -> {
                            onUpdate(
                                LedgerManager.ConnectionState.Error(
                                    step = LedgerManager.ConnectionState.Error.Step.CONNECT,
                                    shortMessage = null
                                )
                            )
                        }
                    }
                }
            }
        }
    }

    private var bluetoothReceiverRegistered = false
    private fun initBluetooth() {
        val bluetoothManager =
            context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return
        bluetoothAdapter = bluetoothManager.adapter

        if (!bluetoothReceiverRegistered) {
            ContextCompat.registerReceiver(
                context,
                bluetoothStateReceiver,
                IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            bluetoothReceiverRegistered = true
        }
    }

    private var tryAgainButtonToOpenSettings: Boolean? = null
    private fun configureTryAgainButton(toOpenSettings: Boolean) {
        if (this.tryAgainButtonToOpenSettings == toOpenSettings) return
        this.tryAgainButtonToOpenSettings = toOpenSettings
        tryAgainButton.setText(
            text = LocaleController.getString(
                if (toOpenSettings) "Open Settings" else "Try Again"
            ),
            isAnimated = true
        )
        tryAgainButton.setOnClickListener {
            if (toOpenSettings) {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                val uri = Uri.fromParts("package", context.applicationContext.packageName, null)
                intent.data = uri
                window?.startActivity(intent)
            } else {
                tryAgain(LedgerManager.activeMode)
            }
        }
    }

    private fun tryAgain(connectionMode: LedgerManager.ConnectionMode?) {
        // TODO:: We can later check if any ledger devices are connected using USB and use USB as default in that case
        val defaultMode = LedgerManager.ConnectionMode.BLE
        val activeMode = connectionMode ?: defaultMode
        LedgerManager.activeMode = activeMode
        when (activeMode) {
            LedgerManager.ConnectionMode.BLE -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    if (!LedgerBleManager.isPermissionGranted()) {
                        window?.requestPermissions(
                            arrayOf(
                                Manifest.permission.BLUETOOTH_SCAN,
                                Manifest.permission.BLUETOOTH_CONNECT
                            )
                        ) { _, grantResults ->
                            if (grantResults.isNotEmpty() &&
                                grantResults.all { it == PackageManager.PERMISSION_GRANTED }
                            ) {
                                checkAndEnableBluetooth()
                            } else {
                                onUpdate(
                                    LedgerManager.ConnectionState.Error(
                                        step = LedgerManager.ConnectionState.Error.Step.CONNECT,
                                        shortMessage = LocaleController.getString(
                                            "Permission Denied"
                                        )
                                    )
                                )
                                val showsRationale = window?.let {
                                    ActivityCompat.shouldShowRequestPermissionRationale(
                                        it,
                                        Manifest.permission.BLUETOOTH_SCAN
                                    )
                                }
                                if (showsRationale == false) {
                                    configureTryAgainButton(toOpenSettings = true)
                                }
                            }
                        }
                    } else {
                        checkAndEnableBluetooth()
                    }
                } else {
                    checkAndEnableBluetooth()
                }
            }

            LedgerManager.ConnectionMode.USB -> {
                startUsbConnection()
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun checkAndEnableBluetooth() {
        if (!bluetoothAdapter.isEnabled) {
            val enableBtIntent = Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)
            enableBtIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                window?.startActivity(enableBtIntent)
            } catch (_: SecurityException) {
                onEnableBluetoothFailed()
            } catch (_: ActivityNotFoundException) {
                onEnableBluetoothFailed()
            }
        } else {
            startBleConnection()
        }
    }

    private fun onEnableBluetoothFailed() {
        onUpdate(
            LedgerManager.ConnectionState.Error(
                step = LedgerManager.ConnectionState.Error.Step.CONNECT,
                shortMessage = LocaleController.getString("\$bluetooth_enable_guide")
            )
        )
    }

    private fun startBleConnection() {
        LedgerManager.startConnection(LedgerManager.ConnectionMode.BLE, onUpdate = {
            onUpdate(it)
        })
    }

    private fun startUsbConnection() {
        LedgerManager.startConnection(LedgerManager.ConnectionMode.USB, onUpdate = {
            onUpdate(it)
        })
    }

    private fun finalizeValidation() {
        val mode = mode as Mode.ConnectToSubmitTransfer
        CoroutineScope(Dispatchers.IO).launch {
            when (val signData = mode.signData) {
                is SignData.SignTransfer -> {
                    try {
                        val id = WalletCore.call(
                            ApiMethod.Transfer.SubmitTransfer(
                                MBlockchain.ton,
                                options = signData.transferOptions
                            )
                        ).activityId
                        signedActivityId = id?.let { ActivityHelpers.getTxIdFromId(it) }
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                            receivedLocalActivities?.firstOrNull {
                                it.getTxHash() ==
                                    signedActivityId
                            }
                                ?.let {
                                    checkReceivedActivity(it)
                                }
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("submit-transfer", e)
                    }
                }

                is SignData.SignDappTransfers -> {
                    try {
                        val account =
                            AccountStore.accountById(signData.update.accountId) ?: return@launch
                        val dappChain =
                            account.dappChain(signData.update.operationChain) ?: return@launch
                        val signResult = WalletCore.call(
                            SignDappTransfers(
                                dappChain = dappChain,
                                accountId = signData.update.accountId,
                                transactions = signData.update.transactions,
                                options = Options(
                                    enclaveToken = null,
                                    validUntil = signData.update.validUntil,
                                    vestingAddress = signData.update.vestingAddress,
                                    isLegacyOutput = signData.update.isLegacyOutput
                                )
                            )
                        )
                        // Ledger flow never produces an MFA request — the device sign
                        // is the second factor — so we only have to handle the array
                        // shape here.
                        val signedMessages = when (signResult) {
                            is org.json.JSONArray -> signResult
                            is List<*> -> org.json.JSONArray(signResult)
                            else -> org.json.JSONArray(signResult?.toString().orEmpty())
                        }
                        WalletCore.call(
                            ConfirmDappRequestSendTransaction(
                                signData.update.promiseId,
                                signedMessages
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("sign-dapp-transfers", e)
                    }
                }

                is SignData.SignWalletConnectPayTransfers -> {
                    try {
                        val account =
                            AccountStore.accountById(signData.update.accountId) ?: return@launch
                        val dappChain =
                            account.dappChain(signData.update.operationChain) ?: return@launch
                        val signResult = WalletCore.call(
                            SignDappTransfers(
                                dappChain = dappChain,
                                accountId = signData.update.accountId,
                                transactions = signData.update.transactions,
                                options = Options(
                                    enclaveToken = null,
                                    validUntil = signData.update.validUntil,
                                    vestingAddress = null,
                                    isLegacyOutput = signData.update.isLegacyOutput
                                        ?: signData.update.isSignOnly
                                )
                            )
                        )
                        val signedTransactions = when (signResult) {
                            is org.json.JSONArray -> signResult
                            is List<*> -> org.json.JSONArray(signResult)
                            else -> org.json.JSONArray(signResult?.toString().orEmpty())
                        }
                        WalletCore.call(
                            ConfirmWalletConnectPaySignTransaction(
                                signData.update.promiseId,
                                signedTransactions
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("wallet-connect-pay-transfers", e)
                    }
                }

                is SignData.SignWalletConnectPaySignData -> {
                    try {
                        val account =
                            AccountStore.accountById(signData.update.accountId) ?: return@launch
                        val dappChain =
                            account.dappChain(signData.update.operationChain) ?: return@launch
                        val signedData = WalletCore.call(
                            ApiMethod.Transfer.SignDappData(
                                dappChain = dappChain,
                                accountId = signData.update.accountId,
                                dappUrl = signData.update.merchant.name,
                                payloadToSign = signData.update.payloadToSign,
                                enclaveToken = ""
                            )
                        )
                        WalletCore.call(
                            ConfirmWalletConnectPaySignData(
                                signData.update.promiseId,
                                signedData
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("wallet-connect-pay-sign-data", e)
                    }
                }

                is SignData.SignLedgerProof -> {
                    try {
                        Handler(Looper.getMainLooper()).post {
                            view.unlockView()
                        }
                        val account = AccountStore.accountById(signData.accountId) ?: return@launch
                        val dappChain = account.dappChain(signData.operationChain) ?: return@launch
                        val dappChains = listOf(dappChain)
                        val signResult = WalletCore.call(
                            SignDappProof(
                                dappChains,
                                account.accountId,
                                signData.proof,
                                ""
                            )
                        )
                        WalletCore.call(
                            ConfirmDappRequestConnect(
                                signData.promiseId,
                                Request(
                                    accountId = account.accountId,
                                    proofSignatures = signResult.signatures,
                                    proofPublicKeys = signResult.publicKeys
                                )
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("sign-ledger-proof", e)
                    }
                }

                is SignData.SignNftTransfer -> {
                    try {
                        val nfts = signData.nfts
                        if (nfts.isEmpty()) throw IllegalStateException("No NFT selected")
                        val realFeePerNft = signData.realFee?.let { it / nfts.size.toBigInteger() }
                        var lastActivityId: String? = null
                        nfts.forEachIndexed { index, nft ->
                            if (sentNftAddresses.contains(nft.address)) return@forEachIndexed
                            Handler(Looper.getMainLooper()).post {
                                signOnDeviceStep.setSubtitle(
                                    LocaleController.getStringWithKeyValues(
                                        $$"$ledger_confirm_progress",
                                        listOf(
                                            "%current%" to (index + 1).toString(),
                                            "%total%" to nfts.size.toString()
                                        )
                                    )
                                )
                            }
                            val result = WalletCore.call(
                                SubmitNftTransfer(
                                    chain = nft.chain ?: MBlockchain.ton,
                                    accountId = signData.accountId,
                                    enclaveToken = "",
                                    nfts = listOf(nft),
                                    address = signData.toAddress,
                                    comment = signData.comment,
                                    fee = realFeePerNft ?: BigInteger.ZERO,
                                    isNftBurn = signData.isNftBurn
                                )
                            )
                            sentNftAddresses.add(nft.address)
                            lastActivityId =
                                MBlockchain.ton.idToTxHash(result.activityIds?.lastOrNull())
                        }
                        signedActivityId = lastActivityId
                        Handler(Looper.getMainLooper()).post {
                            signOnDeviceStep.setSubtitle(null)
                            mode.onDone()
                            receivedLocalActivities?.firstOrNull {
                                it.getTxHash() ==
                                    signedActivityId
                            }
                                ?.let {
                                    checkReceivedActivity(it)
                                }
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("submit-nft-transfer", e) {
                            signOnDeviceStep.setSubtitle(null)
                        }
                    }
                }

                is SignData.Staking -> {
                    try {
                        val result = if (signData.isStaking) {
                            WalletCore.call(
                                ApiMethod.Staking.SubmitStake(
                                    accountId = signData.accountId,
                                    enclaveToken = "",
                                    amount = signData.amount,
                                    stakingState = signData.stakingState,
                                    realFee = signData.realFee
                                )
                            )
                        } else {
                            StakingStore.submitUnstake(
                                accountId = signData.accountId,
                                enclaveToken = "",
                                amount = signData.amount,
                                stakingState = signData.stakingState,
                                realFee = signData.realFee
                            )
                        }
                        signedActivityId =
                            result.activityId?.let { ActivityHelpers.getTxIdFromId(it) }
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                            receivedLocalActivities?.firstOrNull {
                                it.getTxHash() ==
                                    signedActivityId
                            }
                                ?.let {
                                    checkReceivedActivity(it)
                                }
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("submit-staking", e)
                    }
                }

                is SignData.ForeignUnstake -> {
                    try {
                        val result = WalletCore.call(
                            ApiMethod.Staking.SubmitForeignUnstake(
                                signData.accountId,
                                signData.chain,
                                signData.providerName,
                                signData.draft,
                                ""
                            )
                        )
                        result.error?.let {
                            throw JSWebViewBridge.ApiError(
                                "submitForeignUnstake",
                                it,
                                MBridgeError.fromErrorName(it) ?: MBridgeError.Type.UNEXPECTED_ERROR
                            )
                        }
                        val mfaRequestHash = result.mfaRequestHash
                        check(mfaRequestHash != null || !result.activityIds.isNullOrEmpty()) {
                            "Missing unstake activity"
                        }
                        Handler(Looper.getMainLooper()).post {
                            if (mfaRequestHash != null) {
                                push(
                                    MfaActionConfirmVC(
                                        context,
                                        mfaRequestHash,
                                        onFinishOverride = {
                                            AccountStore.dismissForeignStakingBanner(
                                                signData.accountId,
                                                signData.chain,
                                                signData.providerName
                                            )
                                            mode.onDone()
                                        }
                                    ),
                                    onCompletion = {
                                        navigationController?.removePrevViewControllerOnly()
                                    }
                                )
                            } else {
                                AccountStore.dismissForeignStakingBanner(
                                    signData.accountId,
                                    signData.chain,
                                    signData.providerName
                                )
                                mode.onDone()
                            }
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("submit-foreign-unstaking", e)
                    }
                }

                is SignData.ClaimRewards -> {
                    try {
                        WalletCore.call(
                            SubmitStakingClaimOrUnlock(
                                accountId = signData.accountId,
                                enclaveToken = "",
                                state = signData.stakingState,
                                realFee = signData.realFee
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("claim-staking-rewards", e)
                    }
                }

                is SignData.RenewNfts -> {
                    try {
                        WalletCore.call(
                            SubmitDnsRenewal(
                                accountId = signData.accountId,
                                enclaveToken = "",
                                nfts = signData.nfts,
                                realFee = signData.realFee
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("renew-nfts", e)
                    }
                }

                is SignData.LinkNftToWallet -> {
                    try {
                        val result = WalletCore.call(
                            SubmitDnsChangeWallet(
                                accountId = signData.accountId,
                                enclaveToken = "",
                                nft = signData.nft,
                                address = signData.address,
                                realFee = signData.realFee
                            )
                        )
                        // The Ledger flow has no screen to wait for an MFA confirmation. Without this check, the
                        // caller would report a change that is not sent yet as done.
                        check(result.mfaRequestHash == null) { "Unexpected MFA request" }
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("link-nft-to-wallet", e)
                    }
                }

                is SignData.SignDappData -> {
                    try {
                        val account =
                            AccountStore.accountById(signData.update.accountId) ?: return@launch
                        val dappChain =
                            account.dappChain(signData.update.operationChain) ?: return@launch
                        val dappUrl = signData.update.dapp.url
                            ?: throw IllegalStateException("Dapp URL is missing")
                        val signedData = WalletCore.call(
                            ApiMethod.Transfer.SignDappData(
                                dappChain = dappChain,
                                accountId = signData.update.accountId,
                                dappUrl = dappUrl,
                                payloadToSign = signData.update.payloadToSign,
                                enclaveToken = ""
                            )
                        )
                        WalletCore.call(
                            ApiMethod.DApp.ConfirmDappRequestSignData(
                                signData.update.promiseId,
                                signedData
                            )
                        )
                        Handler(Looper.getMainLooper()).post {
                            mode.onDone()
                        }
                    } catch (e: Exception) {
                        handleSigningFailure("sign-dapp-data", e)
                    }
                }
            }
        }
    }

    private fun onUpdate(state: LedgerManager.ConnectionState) {
        tryAgainButton.visibility =
            if (state is LedgerManager.ConnectionState.Error) View.VISIBLE else View.INVISIBLE
        connectionTypeView.visibility =
            if (
                state is LedgerManager.ConnectionState.Connecting ||
                state is LedgerManager.ConnectionState.Error
            ) {
                View.VISIBLE
            } else {
                View.GONE
            }
        bottomReversedCornerViewUpsideDown.visibility = tryAgainButton.visibility
        bottomReversedCornerView?.isGone = bottomReversedCornerViewUpsideDown.isVisible
        when (state) {
            LedgerManager.ConnectionState.Connecting -> {
                connectLedgerStep.state =
                    LedgerConnectStepStatusView.State.IN_PROGRESS
                openTonAppStep.state = LedgerConnectStepStatusView.State.WAITING
                signOnDeviceStep.state = LedgerConnectStepStatusView.State.WAITING
            }

            is LedgerManager.ConnectionState.ConnectingToTonApp -> {
                connectLedgerStep.state = LedgerConnectStepStatusView.State.DONE
                openTonAppStep.state = LedgerConnectStepStatusView.State.IN_PROGRESS
                signOnDeviceStep.state = LedgerConnectStepStatusView.State.WAITING
            }

            is LedgerManager.ConnectionState.Done -> {
                connectLedgerStep.state = LedgerConnectStepStatusView.State.DONE

                when (mode) {
                    is Mode.AddAccount -> {
                        openTonAppStep.state =
                            LedgerConnectStepStatusView.State.IN_PROGRESS
                        WalletCore.call(
                            ApiMethod.Auth.GetLedgerWallets(
                                MBlockchain.ton,
                                mode.network,
                                0,
                                5
                            )
                        ) { res, err ->
                            res?.let {
                                shouldDestroyLedgerManager = false
                                push(
                                    LedgerWalletsVC(context, mode.network, res.toList()),
                                    onCompletion = {
                                        navigationController?.removePrevViewControllers()
                                    }
                                )
                            } ?: run {
                                finalizeFailed()
                            }
                        }
                    }

                    is Mode.ConnectToSubmitTransfer -> {
                        openTonAppStep.state = LedgerConnectStepStatusView.State.DONE
                        signOnDeviceStep.state =
                            LedgerConnectStepStatusView.State.IN_PROGRESS
                        finalizeValidation()
                    }
                }
            }

            is LedgerManager.ConnectionState.Error -> {
                when (state.step) {
                    LedgerManager.ConnectionState.Error.Step.CONNECT -> {
                        connectLedgerStep.state = LedgerConnectStepStatusView.State.ERROR
                        connectLedgerStep.setError(state.shortMessage)
                        openTonAppStep.state = LedgerConnectStepStatusView.State.WAITING
                        signOnDeviceStep.state = LedgerConnectStepStatusView.State.WAITING
                    }

                    LedgerManager.ConnectionState.Error.Step.TON_APP -> {
                        connectLedgerStep.state = LedgerConnectStepStatusView.State.DONE
                        openTonAppStep.state = LedgerConnectStepStatusView.State.ERROR
                        openTonAppStep.setError(state.shortMessage)
                        signOnDeviceStep.state = LedgerConnectStepStatusView.State.WAITING
                    }

                    LedgerManager.ConnectionState.Error.Step.SIGN -> {
                        connectLedgerStep.state = LedgerConnectStepStatusView.State.DONE
                        openTonAppStep.state = LedgerConnectStepStatusView.State.DONE
                        signOnDeviceStep.state = LedgerConnectStepStatusView.State.ERROR
                        signOnDeviceStep.setError(state.shortMessage)
                    }
                }
                if (state.shortMessage == null) {
                    state.bridgeError?.let {
                        if (state.bridgeError ==
                            MBridgeError.Type.HARDWARE_BLIND_SIGNING_NOT_ENABLED
                        ) {
                            showAlert(
                                LocaleController.getString("Error"),
                                it.toLocalized.replace("%chain%", MBlockchain.ton.displayName)
                            )
                            return@let
                        }
                        showError(it)
                    }
                }
            }

            LedgerManager.ConnectionState.None -> {
                connectLedgerStep.state = LedgerConnectStepStatusView.State.WAITING
                openTonAppStep.state = LedgerConnectStepStatusView.State.WAITING
                signOnDeviceStep.state = LedgerConnectStepStatusView.State.WAITING
            }
        }
    }

    private fun finalizeFailed() {
        Handler(Looper.getMainLooper()).post {
            view.unlockView()
            onUpdate(
                LedgerManager.ConnectionState.Error(
                    step = LedgerManager.ConnectionState.Error.Step.TON_APP,
                    shortMessage = null
                )
            )
        }
    }

    private fun handleSigningFailure(
        operation: String,
        error: Exception,
        beforeFailure: () -> Unit = {}
    ) {
        if (error is CancellationException) {
            throw error
        }
        val apiError = error as? JSWebViewBridge.ApiError
        Logger.e(
            Logger.LogTag.LEDGER,
            "Ledger signing failed operation=$operation " +
                "error=${apiError?.parsed?.type ?: error.javaClass.simpleName}"
        )
        Handler(Looper.getMainLooper()).post {
            beforeFailure()
            signFailed(apiError)
        }
    }

    private fun signFailed(error: JSWebViewBridge.ApiError?) {
        view.unlockView()
        onUpdate(
            LedgerManager.ConnectionState.Error(
                step = LedgerManager.ConnectionState.Error.Step.SIGN,
                shortMessage = error?.parsed?.toShortLocalized,
                bridgeError = error?.parsed
            )
        )
    }

    var shouldDestroyLedgerManager = true
    override fun onDestroy() {
        super.onDestroy()
        if (bluetoothReceiverRegistered) {
            try {
                context.unregisterReceiver(bluetoothStateReceiver)
            } catch (_: IllegalArgumentException) {
            }
            bluetoothReceiverRegistered = false
        }
        if (shouldDestroyLedgerManager) LedgerManager.stopConnection()
        onCancel?.invoke()
    }

    override fun viewWillAppear() {
        super.viewWillAppear()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            configureTryAgainButton(
                toOpenSettings = LedgerManager.activeMode == LedgerManager.ConnectionMode.BLE &&
                    !LedgerBleManager.isPermissionGranted() &&
                    window?.let {
                        ActivityCompat.shouldShowRequestPermissionRationale(
                            it,
                            Manifest.permission.BLUETOOTH_SCAN
                        )
                    } == false
            )
        } else {
            configureTryAgainButton(false)
        }
    }

    private var signedActivityId: String? = null
    private val sentNftAddresses = HashSet<String>()
    private var receivedLocalActivities: ArrayList<MApiTransaction>? = null
    private fun checkReceivedActivity(receivedActivity: MApiTransaction) {
        if (signedActivityId == null) {
            // Transfer in-progress, cached received local activity to process on transfer api callback is called
            if (receivedActivity.isLocal()) {
                if (receivedLocalActivities == null) receivedLocalActivities = ArrayList()
                receivedLocalActivities?.add(receivedActivity)
            }
            return
        }

        val txMatch =
            receivedActivity is MApiTransaction.Transaction &&
                signedActivityId == receivedActivity.getTxHash()
        if (!txMatch) {
            return
        }

        signedActivityId = null
        WalletCore.unregisterObserver(this)
        val accountId = mode.accountId ?: run {
            Logger.e(
                Logger.LogTag.LEDGER,
                "Signed activity could not be opened: account is missing"
            )
            return
        }
        if (window?.topNavigationController != navigationController) {
            window?.dismissNav(navigationController)
            return
        }
        val staking = (mode as? Mode.ConnectToSubmitTransfer)?.signData as? SignData.Staking
        val payoutAt = staking?.estimatedUnstakePayoutAt
        val openActivity: () -> Unit = {
            if (staking == null || payoutAt != null) {
                WalletCore.notifyEvent(
                    WalletEvent.OpenActivity(
                        accountId,
                        receivedActivity,
                        estimatedUnstakePayoutAt = payoutAt,
                        isUnstakeResult = staking != null
                    )
                )
            }
        }
        if ((window?.navigationControllers?.size ?: 0) > 1) {
            window?.dismissLastNav(onCompletion = openActivity)
        } else {
            navigationController?.popToRoot { openActivity() }
        }
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            is WalletEvent.NewLocalActivities -> {
                walletEvent.localActivities?.forEach {
                    checkReceivedActivity(it)
                }
            }

            is WalletEvent.ReceivedPendingActivities -> {
                walletEvent.pendingActivities?.forEach {
                    checkReceivedActivity(it)
                }
            }

            else -> {}
        }
    }
}
