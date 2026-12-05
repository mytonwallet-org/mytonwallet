package io.mywallet.app_air.uisettings.viewControllers.subwallets

import android.content.Context
import android.graphics.Rect
import android.text.SpannableString
import android.text.Spanned
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.cells.HeaderCell
import io.mywallet.app_air.uicomponents.drawable.GradientShaderDrawable
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setConstraints
import io.mywallet.app_air.uicomponents.glass.GlassProviders
import io.mywallet.app_air.uicomponents.glass.WGlassView
import io.mywallet.app_air.uicomponents.helpers.LinearLayoutManagerAccurateOffset
import io.mywallet.app_air.uicomponents.helpers.PositionBasedItemDecoration
import io.mywallet.app_air.uicomponents.helpers.ToastHelper
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uisettings.viewControllers.subwallets.cells.EmptySubwalletsCell
import io.mywallet.app_air.uisettings.viewControllers.subwallets.cells.SubwalletCell
import io.mywallet.app_air.uisettings.viewControllers.subwallets.cells.SubwalletDescriptionCell
import io.mywallet.app_air.uisettings.viewControllers.subwallets.cells.SubwalletRowData
import io.mywallet.app_air.uisettings.viewControllers.subwallets.cells.SubwalletsHeaderCell
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.logger.LogMessage
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.doubleAbsRepresentation
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcontext.utils.MarginImageSpan
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.activateAccount
import io.mywallet.app_air.walletcore.api.enclaveDuplicateSecrets
import io.mywallet.app_air.walletcore.balanceDecimalsCount
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MAccount.AccountChain
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiGroupedWalletVariant
import io.mywallet.app_air.walletcore.moshi.ApiSubWallet
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.pushNotifications.AirPushNotifications
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.lang.ref.WeakReference
import java.math.BigInteger
import java.math.RoundingMode
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class SubWalletsVC(context: Context, private val enclaveToken: String) :
    WViewController(context),
    WRecyclerViewAdapter.WRecyclerViewDataSource {

    @Suppress("PropertyName")
    override val TAG = "Subwallets"
    override val isSwipeBackAllowed = false
    override val isEdgeSwipeBackAllowed = true
    override val shouldDisplayBottomBar = false

    companion object {
        private const val SECTION_TOP = 0

        private const val ROW_TOP_DESCRIPTION = 0
        private const val ROW_HEADER = 1
        private const val ROW_CURRENT_WALLET = 2
        private const val ROW_BOTTOM_DESCRIPTION = 3
        private const val ROW_HEADER_SUBWALLETS = 4

        val CURRENT_HEADER_CELL = WCell.Type(1)
        val CURRENT_WALLET_CELL = WCell.Type(2)
        val SUBWALLETS_HEADER_CELL = WCell.Type(3)
        val SUBWALLET_CELL = WCell.Type(4)
        val LABEL_CELL = WCell.Type(5)
        val EMPTY_SUBWALLETS_CELL = WCell.Type(6)

        private const val MAX_EMPTY_RESULTS_IN_ROW = 5
        private const val SEARCH_PAUSE_MS = 1000L
        private val HIDDEN_DERIVATION_LABELS = setOf("default", "phantom")
    }

    private val accountId = AccountStore.activeAccountId ?: ""
    private val account: MAccount?
        get() = AccountStore.activeAccount
    private val network = AccountStore.activeAccount?.network

    private val displayChains: List<MBlockchain> =
        AccountStore.activeAccount?.sortedChains()?.mapNotNull { entry ->
            MBlockchain.supportedChains.firstOrNull { it.name == entry.key }
        } ?: emptyList()

    private val variantChains: List<MBlockchain> =
        displayChains.filter { AccountStore.chainSupportsSubWallets(it) }

    private val valueChains: List<MBlockchain> = displayChains

    private var mnemonic: Array<String> = emptyArray()
    private var groups = mutableListOf<ApiGroupedWalletVariant>()
    private var isLoading = false
    private var fetchJob: Job? = null
    private val seenIndices = mutableSetOf<Int>()
    private var alreadyShownCells = 0
    private val scope = CoroutineScope(Dispatchers.Main + Job())

    private val rvAdapter =
        WRecyclerViewAdapter(
            WeakReference(this),
            arrayOf(
                CURRENT_HEADER_CELL,
                CURRENT_WALLET_CELL,
                SUBWALLETS_HEADER_CELL,
                SUBWALLET_CELL,
                LABEL_CELL,
                EMPTY_SUBWALLETS_CELL
            )
        )

    private val recyclerView: WRecyclerView by lazy {
        val rv = WRecyclerView(this)
        rv.adapter = rvAdapter
        val layoutManager = LinearLayoutManagerAccurateOffset(context)
        layoutManager.isSmoothScrollbarEnabled = true
        rv.setLayoutManager(layoutManager)
        rv.setItemAnimator(null)
        rv.addItemDecoration(
            PositionBasedItemDecoration { _ ->
                Rect(
                    ViewConstants.HORIZONTAL_PADDINGS.dp + additionalTabletPadding +
                        systemBarStartInset,
                    0,
                    ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset,
                    0
                )
            }
        )
        rv.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                super.onScrolled(recyclerView, dx, dy)
                updateBlurViews(recyclerView)
            }

            override fun onScrollStateChanged(recyclerView: RecyclerView, newState: Int) {
                super.onScrollStateChanged(recyclerView, newState)
                if (newState != RecyclerView.SCROLL_STATE_IDLE) {
                    updateBlurViews(recyclerView)
                }
            }
        })
        rv
    }

    private val createButtonSpannable: SpannableString by lazy {
        val text = LocaleController.getString("Create Subwallet")
        val drawable = context.getDrawableCompat(
            io.mywallet.app_air.icons.R.drawable.ic_plus
        )?.apply {
            setTint(WColor.TextOnTint.color)
            val size = 20.dp
            setBounds(0, 0, size, size)
        }
        val spannable = SpannableString(" $text")
        drawable?.let {
            val imageSpan = MarginImageSpan(it, -0.5f.dp.roundToInt(), 4.5f.dp.roundToInt())
            spannable.setSpan(imageSpan, 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        spannable
    }

    private val bottomGradientView = View(context).apply {
        id = View.generateViewId()
    }

    private val createSubwalletButton by lazy {
        WButton(context).apply {
            setOnClickListener { createSubwallet() }
        }
    }

    private val addAllFoundButtonRipple = WRippleDrawable.create(24f.dp)

    private val addAllFoundSubwalletsButton by lazy {
        WLabel(context).apply {
            val title = LocaleController.getString("Add All Found")
            val drawable = context.getDrawableCompat(
                io.mywallet.app_air.icons.R.drawable.ic_subwallets_add
            )?.apply {
                setTint(WColor.PrimaryText.color)
                val size = 20.dp
                setBounds(0, 0, size, size)
            }
            val spannable = SpannableString(" $title")
            drawable?.let {
                val imageSpan = MarginImageSpan(it, -0.5f.dp.roundToInt(), 8.5f.dp.roundToInt())
                spannable.setSpan(imageSpan, 0, 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            text = spannable
            setStyle(16f, WFont.Medium)
            setTextColor(WColor.PrimaryText)
            gravity = Gravity.CENTER
            setPadding(17.dp, 0, 17.dp, 2.dp)
            background = addAllFoundButtonRipple
            setOnClickListener { addAllFoundSubwallets() }
            isVisible = false
        }
    }

    private var addAllFoundGlass: WGlassView? = null

    private val navigationTitle: String
        get() {
            val single = variantChains.singleOrNull()
                ?: return LocaleController.getString("Subwallets")
            val key = "\$chain_Subwallets"
            val localized = LocaleController.getString(key)
            return if (localized == key) {
                "${single.displayName} ${LocaleController.getString("Subwallets")}"
            } else {
                String.format(localized, single.displayName)
            }
        }

    override fun setupViews() {
        super.setupViews()

        setNavTitle(navigationTitle)
        setupNavBar(true)
        navigationBar?.titleLabel?.id = UIComponentsR.id.subwallets_title

        view.addView(recyclerView, ViewGroup.LayoutParams(MATCH_PARENT, 0))
        view.addView(
            bottomGradientView,
            ViewGroup.LayoutParams(MATCH_PARENT, MATCH_CONSTRAINT)
        )
        view.addView(
            addAllFoundSubwalletsButton,
            ViewGroup.LayoutParams(WRAP_CONTENT, 48.dp)
        )
        addAllFoundGlass = WGlassView.attachTo(
            addAllFoundSubwalletsButton,
            24f.dp,
            GlassProviders.shadowOnly(),
            root = null
        )
        view.addView(
            createSubwalletButton,
            ViewGroup.LayoutParams(MATCH_CONSTRAINT, 50.dp)
        )

        recyclerView.setPadding(
            0,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            0,
            (navigationController?.getSystemBars()?.bottom ?: 0) + 144.dp
        )
        recyclerView.clipToPadding = false

        view.setConstraints {
            toTop(recyclerView)
            toCenterX(recyclerView)
            toBottom(recyclerView)

            toBottomPx(
                createSubwalletButton,
                16.dp + (navigationController?.getSystemBars()?.bottom ?: 0)
            )
            bottomToTop(addAllFoundSubwalletsButton, createSubwalletButton, 16f)
            toStart(bottomGradientView)
            toEnd(bottomGradientView)
            toBottom(bottomGradientView)
            topToTop(
                bottomGradientView,
                addAllFoundSubwalletsButton,
                -(ViewConstants.GAP + ViewConstants.BLOCK_RADIUS)
            )
        }
        navigationBar?.bringToFront()
        createSubwalletButton.post { createSubwalletButton.setText(createButtonSpannable, false) }

        updateTheme()
        loadMnemonicAndStartSearch()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
        addAllFoundButtonRipple.backgroundColor = WColor.Background.color
        addAllFoundButtonRipple.rippleColor = WColor.BackgroundRipple.color
        if (WGlobalStorage.isGradientNavigationBarActive()) {
            bottomGradientView.isGone = false
            val bgColor = WColor.SecondaryBackground.color
            val bgColor80 = bgColor.colorWithAlpha(204)
            val bgColor90 = bgColor.colorWithAlpha(230)
            bottomGradientView.background = GradientShaderDrawable(
                intArrayOf(bgColor90 and 0x00FFFFFF, bgColor80, bgColor90),
                floatArrayOf(0f, 0.1f, 1f)
            )
        } else {
            bottomGradientView.isGone = true
        }
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        recyclerView.setPadding(
            0,
            (navigationController?.getSystemBars()?.top ?: 0) + WNavigationBar.DEFAULT_HEIGHT.dp,
            0,
            (navigationController?.getSystemBars()?.bottom ?: 0) + 144.dp
        )
        recyclerView.invalidateItemDecorations()
        view.setConstraints {
            toBottomPx(
                createSubwalletButton,
                16.dp + (navigationController?.getSystemBars()?.bottom ?: 0)
            )
            toStartPx(
                createSubwalletButton,
                20.dp + ViewConstants.ADDITIONAL_TABLET_PADDING + systemBarStartInset
            )
            toEndPx(createSubwalletButton, 20.dp + systemBarEndInset)
            toStartPx(
                addAllFoundSubwalletsButton,
                ViewConstants.ADDITIONAL_TABLET_PADDING + systemBarStartInset
            )
            toEndPx(addAllFoundSubwalletsButton, systemBarEndInset)
        }
    }

    override fun scrollToTop() {
        super.scrollToTop()
        recyclerView.layoutManager?.smoothScrollToPosition(recyclerView, null, 0)
    }

    private fun loadMnemonicAndStartSearch() {
        WalletCore.call(
            ApiMethod.Settings.FetchMnemonic(accountId, enclaveToken)
        ) { result, error ->
            if (error != null || result == null) {
                showError(error?.parsed)
                return@call
            }
            mnemonic = result
            startFetchingVariants()
        }
    }

    private fun startFetchingVariants() {
        isLoading = true
        seenIndices.clear()
        refreshList()
        fetchJob?.cancel()
        fetchJob = scope.launch {
            fetchVariantsLoop()
        }
    }

    private val hasPositiveBalance: Boolean
        get() = groups.any { group ->
            group.byChain.values.any { entry ->
                entry.balancesByTokenId.any { (_, amt) -> amt > BigInteger.ZERO }
            }
        }

    private fun refreshList() {
        rvAdapter.reloadData()
        if (hasPositiveBalance &&
            !addAllFoundSubwalletsButton.isVisible
        ) {
            listOfNotNull(addAllFoundSubwalletsButton, addAllFoundGlass).fadeIn()
        }
    }

    private suspend fun fetchVariantsLoop() {
        var page = 0
        var emptyResultsInRow = 0

        while (true) {
            val result: Array<ApiGroupedWalletVariant>
            try {
                result = withContext(Dispatchers.Main) {
                    kotlinx.coroutines.suspendCancellableCoroutine { cont ->
                        WalletCore.call(
                            ApiMethod.Settings.GetWalletVariants(
                                accountId,
                                page,
                                mnemonic
                            )
                        ) { variants, error ->
                            if (!cont.isActive) return@call
                            if (error != null) {
                                cont.resumeWith(Result.failure(Exception(error.parsed.toLocalized)))
                            } else {
                                cont.resumeWith(Result.success(variants ?: emptyArray()))
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                withContext(Dispatchers.Main) {
                    isLoading = false
                    refreshList()
                }
                return
            }

            val pageHasPositiveBalance = result.any { group ->
                group.byChain.values.any { entry ->
                    entry.balancesByTokenId.any { (_, amt) -> amt > BigInteger.ZERO }
                }
            }

            withContext(Dispatchers.Main) {
                val existing = groups.map { it.index }.toSet()
                val newItems = result.filter { !existing.contains(it.index) }
                if (newItems.isNotEmpty()) {
                    alreadyShownCells = groups.size
                    groups.addAll(newItems)
                }
                refreshList()
            }

            emptyResultsInRow = if (pageHasPositiveBalance) 0 else emptyResultsInRow + 1
            page++

            if (emptyResultsInRow >= MAX_EMPTY_RESULTS_IN_ROW) break

            delay(SEARCH_PAUSE_MS)
        }

        withContext(Dispatchers.Main) {
            isLoading = false
            refreshList()
        }
    }

    private val showEmptyLabel: Boolean
        get() = !isLoading && groups.isEmpty()

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int =
        if (groups.isNotEmpty() || showEmptyLabel) 2 else 1

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int = when (section) {
        SECTION_TOP -> 5
        else -> if (groups.isNotEmpty()) groups.size else 1
    }

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type {
        if (indexPath.section == SECTION_TOP) {
            return when (indexPath.row) {
                ROW_TOP_DESCRIPTION -> LABEL_CELL
                ROW_HEADER -> CURRENT_HEADER_CELL
                ROW_CURRENT_WALLET -> CURRENT_WALLET_CELL
                ROW_BOTTOM_DESCRIPTION -> LABEL_CELL
                else -> SUBWALLETS_HEADER_CELL
            }
        }
        return if (groups.isNotEmpty()) SUBWALLET_CELL else EMPTY_SUBWALLETS_CELL
    }

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        when (cellType) {
            CURRENT_HEADER_CELL -> HeaderCell(context)

            LABEL_CELL -> SubwalletDescriptionCell(context)

            CURRENT_WALLET_CELL -> SubwalletCell(context)

            SUBWALLETS_HEADER_CELL -> SubwalletsHeaderCell(context)

            SUBWALLET_CELL -> SubwalletCell(context).apply {
                onTap = { id -> handleSubwalletTap(id) }
            }

            EMPTY_SUBWALLETS_CELL -> EmptySubwalletsCell(context)

            else -> HeaderCell(context)
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        if (indexPath.section == SECTION_TOP) {
            when (indexPath.row) {
                ROW_TOP_DESCRIPTION -> (cellHolder.cell as SubwalletDescriptionCell).configure(
                    LocaleController.getString("\$subwallets_hint")
                )

                ROW_HEADER -> (cellHolder.cell as HeaderCell).configure(
                    LocaleController.getString("Current Wallet"),
                    WColor.Tint,
                    topRounding = HeaderCell.TopRounding.FIRST_ITEM
                )

                ROW_CURRENT_WALLET -> {
                    val cell = cellHolder.cell as SubwalletCell
                    cell.configure(currentWalletRowData(), true)
                }

                ROW_BOTTOM_DESCRIPTION -> (cellHolder.cell as SubwalletDescriptionCell).configure(
                    LocaleController.getString("\$subwallets_created_wallets")
                )

                ROW_HEADER_SUBWALLETS -> (cellHolder.cell as SubwalletsHeaderCell).configure(
                    isLoading,
                    groups.size
                )
            }
        } else {
            if (indexPath.row < groups.size) {
                val group = groups[indexPath.row]
                val isNew = seenIndices.add(group.index)
                (cellHolder.cell as SubwalletCell).configure(
                    rowData(group),
                    indexPath.row == groups.size - 1,
                    isAdded = isNew,
                    animationDelay = 40L * (indexPath.row - alreadyShownCells)
                )
            }
        }
    }

    private fun handleSubwalletTap(id: String) {
        val group = groups.firstOrNull { it.index.toString() == id } ?: return

        for (existingAccountId in WGlobalStorage.accountIds()) {
            val accountObj = WGlobalStorage.getAccount(existingAccountId) ?: continue
            val existingAccount = MAccount(existingAccountId, accountObj)
            val matches = group.byChain.isNotEmpty() && group.byChain.all { (chainName, entry) ->
                existingAccount.byChain[chainName]?.address == entry.wallet.address
            }
            if (matches) {
                WalletCore.activateAccount(existingAccountId, notifySDK = true) { res, err ->
                    if (res != null && err == null) {
                        navigationController?.popToRoot()
                        WalletCore.notifyEvent(
                            WalletEvent.AccountChangedInApp(
                                persistedAccountsModified = false
                            )
                        )
                        ToastHelper.notifySubwalletSwitched(
                            viewController = this,
                            account = existingAccount
                        )
                    }
                }
                return
            }
        }

        addSubWallet(group)
    }

    private fun addSubWallet(group: ApiGroupedWalletVariant) {
        view.lockView()
        val byChainPayload: Map<String, ApiSubWallet> =
            group.byChain.mapValues { it.value.wallet }
        WalletCore.call(
            ApiMethod.Settings.AddSubWallet(accountId, byChainPayload)
        ) { result, error ->
            if (error != null || result == null) {
                view.unlockView()
                showError(error?.parsed)
                return@call
            }

            val activeAccount = account ?: run {
                view.unlockView()
                return@call
            }

            if (result.isNew) {
                val byChain = result.byChain
                if (byChain == null) {
                    view.unlockView()
                    showError(MBridgeError.Type.UNKNOWN)
                    return@call
                }
                val enclaveError = WalletCore.enclaveDuplicateSecrets(
                    activeAccount,
                    listOf(result.accountId)
                )
                if (enclaveError != null) {
                    view.unlockView()
                    showError(enclaveError)
                    return@call
                }
                Logger.d(
                    Logger.LogTag.ACCOUNT,
                    LogMessage.Builder()
                        .append(result.accountId, LogMessage.MessagePartPrivacy.PUBLIC)
                        .append("Subwallet Added", LogMessage.MessagePartPrivacy.PUBLIC)
                        .append(
                            "Address: ${result.address}",
                            LogMessage.MessagePartPrivacy.REDACTED
                        ).build()
                )

                val derivationIndex = group.byChain.values.firstOrNull()?.wallet?.derivation?.index
                WGlobalStorage.addAccount(
                    accountId = result.accountId,
                    accountType = activeAccount.accountType.value,
                    MAccount.byChainToJson(byChain),
                    name = subwalletTitle(activeAccount.name, derivationIndex),
                    importedAt = System.currentTimeMillis()
                )
                AirPushNotifications.subscribe(result.accountId, ignoreIfLimitReached = true)
            }

            WalletCore.activateAccount(
                accountId = result.accountId,
                notifySDK = false
            ) { _, activateErr ->
                view.unlockView()
                if (activateErr != null) {
                    Logger.e(
                        Logger.LogTag.ACCOUNT,
                        LogMessage.Builder()
                            .append(
                                "Activation failed in subwallets: $activateErr",
                                LogMessage.MessagePartPrivacy.PUBLIC
                            ).build()
                    )
                    return@activateAccount
                }
                navigationController?.popToRoot()
                WalletCore.notifyEvent(
                    if (result.isNew) {
                        WalletEvent.AddNewWalletCompletion
                    } else {
                        WalletEvent.AccountChangedInApp(persistedAccountsModified = false)
                    }
                )
                if (result.isNew) {
                    ToastHelper.notifySubwalletAdded(
                        viewController = this,
                        accountId = result.accountId
                    )
                } else {
                    ToastHelper.notifySubwalletSwitched(
                        viewController = this,
                        accountId = result.accountId
                    )
                }
            }
        }
    }

    private fun addAllFoundSubwallets() {
        if (groups.isEmpty()) return
        val activeAccount = account ?: return

        val foundWallets: List<Map<String, ApiSubWallet>> = groups.map { group ->
            group.byChain.mapValues { it.value.wallet }
        }

        view.lockView()
        WalletCore.call(
            ApiMethod.Settings.AddAllFoundSubwallets(accountId, foundWallets)
        ) { result, error ->
            if (error != null || result == null) {
                view.unlockView()
                showError(error?.parsed)
                return@call
            }

            val results = result.results
            if (results.isEmpty()) {
                view.unlockView()
                return@call
            }

            if (results.any { it.isNew && it.byChain == null }) {
                view.unlockView()
                showError(MBridgeError.Type.UNKNOWN)
                return@call
            }
            val enclaveError = WalletCore.enclaveDuplicateSecrets(
                activeAccount,
                results.filter { it.isNew }.map { it.accountId }
            )
            if (enclaveError != null) {
                view.unlockView()
                showError(enclaveError)
                return@call
            }

            for ((i, entry) in results.withIndex()) {
                val group = groups.getOrNull(i)
                val derivationIndex =
                    group?.byChain?.values?.firstOrNull()?.wallet?.derivation?.index

                if (entry.isNew) {
                    val byChain = entry.byChain ?: continue
                    Logger.d(
                        Logger.LogTag.ACCOUNT,
                        LogMessage.Builder()
                            .append(entry.accountId, LogMessage.MessagePartPrivacy.PUBLIC)
                            .append("Subwallet Added (batch)", LogMessage.MessagePartPrivacy.PUBLIC)
                            .build()
                    )
                    WGlobalStorage.addAccount(
                        accountId = entry.accountId,
                        accountType = activeAccount.accountType.value,
                        MAccount.byChainToJson(byChain),
                        name = subwalletTitle(activeAccount.name, derivationIndex),
                        importedAt = System.currentTimeMillis()
                    )
                    AirPushNotifications.subscribe(entry.accountId, ignoreIfLimitReached = true)
                }
            }

            val lastResult = results.last()
            val lastAccountId = lastResult.accountId
            WalletCore.activateAccount(
                accountId = lastAccountId,
                notifySDK = false
            ) { _, activateErr ->
                view.unlockView()
                if (activateErr != null) {
                    Logger.e(
                        Logger.LogTag.ACCOUNT,
                        LogMessage.Builder()
                            .append(
                                "Activation failed in addAllFoundSubwallets: $activateErr",
                                LogMessage.MessagePartPrivacy.PUBLIC
                            ).build()
                    )
                    return@activateAccount
                }
                navigationController?.popToRoot()
                WalletCore.notifyEvent(WalletEvent.AddNewWalletCompletion)
                if (lastResult.isNew) {
                    ToastHelper.notifySubwalletAdded(
                        viewController = this,
                        accountId = lastAccountId
                    )
                } else {
                    ToastHelper.notifySubwalletSwitched(
                        viewController = this,
                        accountId = lastAccountId
                    )
                }
            }
        }
    }

    fun createSubwallet() {
        view.lockView()
        WalletCore.call(
            ApiMethod.Settings.CreateSubWallet(accountId, enclaveToken)
        ) { result, error ->
            if (error != null || result == null) {
                view.unlockView()
                showError(error?.parsed)
                return@call
            }

            val activeAccount = account ?: run {
                view.unlockView()
                return@call
            }

            if (result.isNew) {
                val byChain = result.byChain ?: run {
                    view.unlockView()
                    return@call
                }
                val enclaveError = WalletCore.enclaveDuplicateSecrets(
                    activeAccount,
                    listOf(result.accountId)
                )
                if (enclaveError != null) {
                    view.unlockView()
                    showError(enclaveError)
                    return@call
                }
                Logger.d(
                    Logger.LogTag.ACCOUNT,
                    LogMessage.Builder()
                        .append(result.accountId, LogMessage.MessagePartPrivacy.PUBLIC)
                        .append("Subwallet Created", LogMessage.MessagePartPrivacy.PUBLIC)
                        .append(
                            "Address: ${result.address}",
                            LogMessage.MessagePartPrivacy.REDACTED
                        )
                        .build()
                )
                val derivationIndex = byChain.values.firstOrNull()?.derivation?.index
                WGlobalStorage.addAccount(
                    accountId = result.accountId,
                    accountType = activeAccount.accountType.value,
                    MAccount.byChainToJson(byChain),
                    name = subwalletTitle(activeAccount.name, derivationIndex),
                    importedAt = System.currentTimeMillis()
                )
                AirPushNotifications.subscribe(result.accountId, ignoreIfLimitReached = true)
            }

            WalletCore.activateAccount(
                accountId = result.accountId,
                notifySDK = false
            ) { _, activateErr ->
                view.unlockView()
                if (activateErr != null) {
                    Logger.e(
                        Logger.LogTag.ACCOUNT,
                        LogMessage.Builder()
                            .append(
                                "Activation failed in createSubwallet: $activateErr",
                                LogMessage.MessagePartPrivacy.PUBLIC
                            ).build()
                    )
                    return@activateAccount
                }
                navigationController?.popToRoot()
                WalletCore.notifyEvent(WalletEvent.AddNewWalletCompletion)
                ToastHelper.notifySubwalletCreated(
                    viewController = this,
                    accountId = result.accountId
                )
            }
        }
    }

    private fun currentWalletRowData(): SubwalletRowData {
        val activeByChain = account?.byChain ?: emptyMap()
        val displayedByChain = valueChains.mapNotNull { chain ->
            val entry = activeByChain[chain.name] ?: return@mapNotNull null
            chain.name to AccountChain(address = entry.address, domain = entry.domain)
        }.toMap()

        val display = computeCurrentBalanceDisplay()
        return SubwalletRowData(
            identifier = "current",
            title = ".${currentSubwalletIndex() + 1}",
            badge = currentDerivationBadge(),
            network = network ?: MBlockchainNetwork.MAINNET,
            accountId = accountId,
            byChain = displayedByChain,
            nativeAmount = display.nativeAmount,
            totalBalance = display.totalBalance
        )
    }

    private fun rowData(group: ApiGroupedWalletVariant): SubwalletRowData {
        val net = network ?: MBlockchainNetwork.MAINNET
        val orderedChains = displayChains.filter { group.byChain[it.name] != null }
        val byChain = orderedChains.mapNotNull { chain ->
            val entry = group.byChain[chain.name] ?: return@mapNotNull null
            chain.name to AccountChain(
                address = entry.wallet.address,
                derivation = entry.wallet.derivation
            )
        }.toMap()

        val (nativeAmount, totalBal) = subwalletBalanceDisplay(group)

        return SubwalletRowData(
            identifier = group.index.toString(),
            title = ".${group.index + 1}",
            badge = derivationBadge(group),
            network = net,
            accountId = null,
            byChain = byChain,
            nativeAmount = nativeAmount,
            totalBalance = totalBal
        )
    }

    private fun currentSubwalletIndex(): Int = displayChains
        .firstNotNullOfOrNull { account?.byChain?.get(it.name)?.derivation?.index }
        ?: 0

    private fun currentDerivationBadge(): String? = displayChains
        .firstNotNullOfOrNull {
            derivationBadgeText(account?.byChain?.get(it.name)?.derivation?.label)
        }

    private fun derivationBadge(group: ApiGroupedWalletVariant): String? = displayChains
        .firstNotNullOfOrNull {
            derivationBadgeText(group.byChain[it.name]?.wallet?.derivation?.label)
        }

    private fun derivationBadgeText(label: String?): String? {
        val nonEmpty = label?.takeIf { it.isNotEmpty() } ?: return null
        if (HIDDEN_DERIVATION_LABELS.contains(nonEmpty.lowercase())) return null
        return nonEmpty.take(1).uppercase() + nonEmpty.drop(1)
    }

    private data class CurrentBalanceDisplay(val nativeAmount: String, val totalBalance: String)

    private fun computeCurrentBalanceDisplay(): CurrentBalanceDisplay {
        data class AssetItem(val fiat: Double, val part: String)

        val balances = BalanceStore.getBalances(accountId) ?: emptyMap()
        val valueChainNames = valueChains.map { it.name }.toSet()
        val items = mutableListOf<AssetItem>()
        var fiatValue = 0.0

        for ((tokenId, raw) in balances) {
            if (raw <= BigInteger.ZERO) continue
            val token = TokenStore.getToken(tokenId) ?: continue
            if (token.chain !in valueChainNames) continue
            val amountDouble = raw.doubleAbsRepresentation(token.decimals)
            val rowFiat = amountDouble * token.priceUsd
            val part = raw.toString(
                currency = token.symbol ?: "",
                decimals = token.decimals,
                currencyDecimals = raw.balanceDecimalsCount(token),
                showPositiveSign = false,
                rounding = RoundingMode.DOWN
            )
            items.add(AssetItem(rowFiat, part))
            fiatValue += rowFiat
        }

        val nativeAmount = items.sortedByDescending { it.fiat }.joinToString(", ") { it.part }
        val totalBalance = fiatValue.toString(
            WalletCore.baseCurrency.decimalsCount,
            WalletCore.baseCurrency.sign,
            WalletCore.baseCurrency.decimalsCount,
            true
        ) ?: ""

        return CurrentBalanceDisplay(nativeAmount, totalBalance)
    }

    private fun subwalletBalanceDisplay(group: ApiGroupedWalletVariant): Pair<String, String> {
        data class AssetItem(val fiat: Double, val part: String)

        val items = mutableListOf<AssetItem>()
        var fiatUsd = 0.0

        for (chain in displayChains) {
            val entry = group.byChain[chain.name] ?: continue
            for ((tokenId, raw) in entry.balancesByTokenId) {
                if (raw <= BigInteger.ZERO) continue
                val token = TokenStore.getToken(tokenId) ?: continue
                val amountDouble = raw.doubleAbsRepresentation(token.decimals)
                val rowFiat = amountDouble * token.priceUsd
                val part = raw.toString(
                    currency = token.symbol ?: "",
                    decimals = token.decimals,
                    currencyDecimals = raw.balanceDecimalsCount(token),
                    showPositiveSign = false,
                    rounding = RoundingMode.DOWN
                )
                items.add(AssetItem(rowFiat, part))
                fiatUsd += rowFiat
            }
        }

        val nativeAmount = items.sortedByDescending { it.fiat }.joinToString(", ") { it.part }

        val totalBalance = fiatUsd.toString(
            WalletCore.baseCurrency.decimalsCount,
            WalletCore.baseCurrency.sign,
            WalletCore.baseCurrency.decimalsCount,
            true
        ) ?: ""

        return nativeAmount to totalBalance
    }

    private fun subwalletTitle(parentName: String, derivationIndex: Int?): String {
        val suffixDigits = parentName.takeLastWhile { it.isDigit() }
        val base = if (suffixDigits.isNotEmpty()) {
            val dotIndex = parentName.length - suffixDigits.length - 1
            if (dotIndex >= 0 && parentName[dotIndex] == '.') {
                parentName.substring(0, dotIndex)
            } else {
                parentName
            }
        } else {
            "${parentName.trim()} "
        }
        val suffix = derivationIndex?.plus(1) ?: return base
        return "$base.$suffix"
    }

    override fun onDestroy() {
        super.onDestroy()
        fetchJob?.cancel()
        scope.coroutineContext[Job]?.cancel()
    }
}
