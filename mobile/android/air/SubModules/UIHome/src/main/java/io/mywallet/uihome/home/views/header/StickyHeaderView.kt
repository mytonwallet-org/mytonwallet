package io.mywallet.uihome.home.views.header

import android.annotation.SuppressLint
import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.core.view.isInvisible
import androidx.core.view.isVisible
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uiassets.viewControllers.CollectionsMenuHelpers
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R as UIComponentsR
import io.mywallet.app_air.uicomponents.base.WActionBar
import io.mywallet.app_air.uicomponents.base.WActionBar.TitleAnimationMode
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.uicomponents.commonViews.UpdateStatusView
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.exactly
import io.mywallet.app_air.uicomponents.extensions.setPaddingDp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WImageButton
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WProtectedView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.models.MScreenMode

@SuppressLint("ViewConstructor", "ClickableViewAccessibility")
class StickyHeaderView(
    context: Context,
    private val screenMode: MScreenMode,
    private val onActionClick: (HeaderActionsView.Identifier) -> Unit
) : WFrameLayout(context),
    WThemedView,
    WProtectedView {

    private enum class ActionMode {
        REORDER,
        SELECT
    }

    enum class Mode {
        WideScreen,
        Collapsed,
        Expanded
    }

    init {
        clipChildren = false
        clipToPadding = false
    }

    private var configured = false
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (configured) return
        configured = true
        setupViews()
    }

    val updateStatusView: UpdateStatusView by lazy {
        UpdateStatusView(context).apply {
            onTap = {
                onActionClick(HeaderActionsView.Identifier.WALLET_SETTINGS)
            }
            onLongTap = {
                onActionClick(HeaderActionsView.Identifier.WALLET_MENU)
            }
        }
    }

    private val lockButton: WImageButton by lazy {
        val v = WImageButton(context)
        v.id = UIComponentsR.id.home_lock_button
        v.setImageDrawable(context.getDrawableCompat(R.drawable.ic_header_lock))
        v.setOnClickListener {
            onActionClick(HeaderActionsView.Identifier.LOCK_APP)
        }
        v
    }

    private val eyeButton: WImageButton by lazy {
        val v = WImageButton(context)
        v.id = UIComponentsR.id.home_eye_button
        v.setOnClickListener {
            onActionClick(HeaderActionsView.Identifier.TOGGLE_SENSITIVE_DATA_PROTECTION)
            updateEyeIcon()
        }
        v
    }

    private val scanButton: WImageButton by lazy {
        val v = WImageButton(context)
        v.id = UIComponentsR.id.home_scan_button
        v.setImageDrawable(
            context.getDrawableCompat(
                io.mywallet.app_air.icons.R.drawable.ic_qr_code_scan_18_24
            )
        )
        v.setOnClickListener {
            onActionClick(HeaderActionsView.Identifier.SCAN_QR)
        }
        v
    }

    private val editButtonRipple = WRippleDrawable.create(20f.dp)
    private val editButton: WLabel by lazy {
        WLabel(context).apply {
            text = LocaleController.getString("Edit")
            setStyle(16f, WFont.Medium)
            gravity = Gravity.CENTER
            setPaddingDp(12f, 0f, 12f, 0f)
            isVisible = false
            background = editButtonRipple
            setOnClickListener {
                onActionClick(HeaderActionsView.Identifier.EDIT)
            }
        }
    }

    private val backButton: WImageButton by lazy {
        WImageButton(context).apply {
            setOnClickListener {
                onActionClick(HeaderActionsView.Identifier.BACK)
            }
            val arrowDrawable = context.getDrawableCompat(
                io.mywallet.app_air.icons.R.drawable.ic_nav_back
            )
            setImageDrawable(arrowDrawable)
            updateColors(WColor.SecondaryText, WColor.BackgroundRipple)
        }
    }

    private val actionBar: WActionBar by lazy {
        WActionBar(context).apply {
            alpha = 0f
            isInvisible = true
        }
    }

    private var actionMode: ActionMode? = null
    val isInActionMode: Boolean get() = actionMode != null
    private var hiddenViewsForActionMode: List<View> = emptyList()

    private fun setupViews() {
        addView(
            updateStatusView,
            LayoutParams(WRAP_CONTENT, WNavigationBar.DEFAULT_HEIGHT.dp).apply {
                gravity = Gravity.CENTER or Gravity.TOP
            }
        )
        when (screenMode) {
            MScreenMode.Default -> {
                addView(
                    scanButton,
                    LayoutParams(40.dp, 40.dp).apply {
                        gravity = Gravity.START or Gravity.CENTER_VERTICAL
                        if (LocaleController.isRTL) rightMargin = 8.dp else leftMargin = 8.dp
                        topMargin = 1.dp
                    }
                )
            }

            is MScreenMode.SingleWallet -> {
                addView(
                    backButton,
                    LayoutParams(40.dp, 40.dp).apply {
                        gravity = Gravity.START or Gravity.CENTER_VERTICAL
                        if (LocaleController.isRTL) rightMargin = 8.dp else leftMargin = 8.dp
                        topMargin = 1.dp
                    }
                )
            }
        }
        addView(
            lockButton,
            LayoutParams(40.dp, 40.dp).apply {
                gravity = Gravity.END or Gravity.CENTER_VERTICAL
                if (LocaleController.isRTL) leftMargin = 56.dp else rightMargin = 56.dp
                topMargin = 1.dp
            }
        )
        addView(
            eyeButton,
            LayoutParams(40.dp, 40.dp).apply {
                gravity = Gravity.END or Gravity.CENTER_VERTICAL
                if (LocaleController.isRTL) leftMargin = 8.dp else rightMargin = 8.dp
                topMargin = 1.dp
            }
        )
        addView(
            editButton,
            LayoutParams(WRAP_CONTENT, 40.dp).apply {
                gravity = Gravity.END or Gravity.CENTER_VERTICAL
                if (LocaleController.isRTL) leftMargin = 8.dp else rightMargin = 8.dp
            }
        )
        addView(
            actionBar,
            LayoutParams(MATCH_PARENT, HomeHeaderView.navDefaultHeight).apply {
                gravity = Gravity.CENTER or Gravity.TOP
            }
        )

        listOf(scanButton, lockButton, eyeButton).forEach {
            it.updateColors(WColor.Tint, WColor.BackgroundRipple)
        }
        val hideDefaultItems = shouldHideDefaultItems()
        if (screenMode is MScreenMode.Default) {
            scanButton.isVisible = !hideDefaultItems
        }
        eyeButton.isVisible = !hideDefaultItems
        updateStatusView.setAppearance(!hideDefaultItems, animated = false)
        updateActions()
        updateTheme()
    }

    override fun updateTheme() {
        actionBar.updateTheme()
        editButton.setTextColor(WColor.Tint.color)
        editButtonRipple.rippleColor = WColor.BackgroundRipple.color
        updateEyeIcon()
    }

    fun insetsUpdated(startInset: Int = 0, endInset: Int = 0) {
        setPaddingLocalized(ViewConstants.ADDITIONAL_TABLET_PADDING + startInset, 0, endInset, 0)
    }

    override fun updateProtectedView() {
        updateEyeIcon()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, HomeHeaderView.navDefaultHeight.exactly)
    }

    private var appliedWideScreen: Boolean? = null
    private var isWideLayout = false
    private var appliedWideLayout: Boolean? = null

    fun update(mode: Mode, state: UpdateStatusView.State?, handleAnimation: Boolean) {
        val effectiveMode =
            if (mode == Mode.WideScreen && screenMode is MScreenMode.SingleWallet) {
                Mode.Collapsed
            } else {
                mode
            }
        val isShowing =
            state is UpdateStatusView.State.Updated && effectiveMode == Mode.Collapsed
        val isWideScreen = effectiveMode == Mode.WideScreen
        isWideLayout = mode == Mode.WideScreen
        updateStatusView.setAppearance(
            isShowing = !shouldHideDefaultItems() && !isWideScreen && !isShowing,
            animated = handleAnimation
        )
        state?.let {
            updateStatusView.setState(state, effectiveMode != Mode.WideScreen && handleAnimation)
        }
        applyWideScreenLayout(isWideScreen)
    }

    private fun applyWideScreenLayout(isWideScreen: Boolean) {
        if (appliedWideScreen == isWideScreen && appliedWideLayout == isWideLayout) return
        appliedWideScreen = isWideScreen
        appliedWideLayout = isWideLayout
        val hideDefaultItems = shouldHideDefaultItems()

        if (screenMode is MScreenMode.Default) {
            scanButton.isVisible = !isWideScreen && !hideDefaultItems
        }
        eyeButton.isVisible = !hideDefaultItems

        updateActions()
        updateButtonPositions()
    }

    private fun applyButtonEdge(button: View, atStart: Boolean, edgeMargin: Int) {
        (button.layoutParams as? LayoutParams)?.let { lp ->
            lp.gravity =
                (if (atStart) Gravity.START else Gravity.END) or Gravity.CENTER_VERTICAL
            lp.leftMargin = 0
            lp.rightMargin = 0
            if (atStart != LocaleController.isRTL) {
                lp.leftMargin = edgeMargin
            } else {
                lp.rightMargin = edgeMargin
            }
            button.layoutParams = lp
        }
    }

    fun updateActions() {
        val hideDefaultItems = shouldHideDefaultItems()
        val lockButtonVisibility =
            if (!hideDefaultItems && WGlobalStorage.isPasscodeSet()) VISIBLE else GONE
        if (lockButton.visibility != lockButtonVisibility) {
            lockButton.visibility = lockButtonVisibility
        }
        updateButtonPositions()
        val statusViewMargin = defaultStatusViewMargin()
        (updateStatusView.layoutParams as? MarginLayoutParams)?.let { layoutParams ->
            updateStatusView.layoutParams = layoutParams.apply {
                marginStart = statusViewMargin
                marginEnd = statusViewMargin
            }
        }
    }

    private fun shouldHideDefaultItems(): Boolean =
        screenMode is MScreenMode.Default || !isWideLayout

    private fun updateButtonPositions() {
        val isWideScreen = appliedWideScreen == true
        applyButtonEdge(
            lockButton,
            atStart = isWideScreen,
            edgeMargin = if (isWideScreen) 8.dp else 56.dp
        )
        val eyeEdgeMargin = if (isWideScreen && lockButton.isVisible) 56.dp else 8.dp
        applyButtonEdge(
            eyeButton,
            atStart = isWideScreen,
            edgeMargin = eyeEdgeMargin
        )
    }

    val animationDuration = AnimationConstants.QUICK_ANIMATION / 2
    fun enterActionMode(onResult: (save: Boolean) -> Unit) {
        actionMode = ActionMode.REORDER
        CollectionsMenuHelpers.configureReorderActionBar(
            actionBar = actionBar,
            onSaveTapped = {
                onResult(true)
            },
            onCancelTapped = {
                onResult(false)
            }
        )
        enterHeaderActionMode(needUpdateStatusView = false)
    }

    fun enterSelectionMode(
        selectedCount: Int,
        shouldShowTransferActions: Boolean,
        onClose: () -> Unit,
        onHide: () -> Unit,
        onSelectAll: () -> Unit,
        onSend: (() -> Unit)? = null,
        onBurn: (() -> Unit)? = null
    ) {
        actionMode = ActionMode.SELECT
        configureSelectionActionBar(
            selectedCount = selectedCount,
            animationMode = null,
            shouldShowTransferActions = shouldShowTransferActions,
            onClose = onClose,
            onHide = onHide,
            onSelectAll = onSelectAll,
            onSend = onSend,
            onBurn = onBurn
        )
        enterHeaderActionMode(needUpdateStatusView = true)
    }

    fun updateSelectionMode(
        selectedCount: Int,
        animationMode: TitleAnimationMode?,
        shouldShowTransferActions: Boolean,
        onClose: () -> Unit,
        onHide: () -> Unit,
        onSelectAll: () -> Unit,
        onSend: (() -> Unit)? = null,
        onBurn: (() -> Unit)? = null
    ) {
        if (actionMode != ActionMode.SELECT) {
            return
        }
        configureSelectionActionBar(
            selectedCount = selectedCount,
            animationMode = animationMode,
            shouldShowTransferActions = shouldShowTransferActions,
            onClose = onClose,
            onHide = onHide,
            onSelectAll = onSelectAll,
            onSend = onSend,
            onBurn = onBurn
        )
    }

    fun exitActionMode(onCompletion: (() -> Unit)? = null) {
        if (!actionBar.isVisible) {
            onCompletion?.invoke()
            return
        }
        actionMode = null
        actionBar.fadeOut(animationDuration) {
            actionBar.isInvisible = true
            hiddenViewsForActionMode.forEach {
                it.alpha = 0f
                it.visibility = VISIBLE
                it.isClickable = true
            }
            hiddenViewsForActionMode.forEach { view ->
                view.fadeIn(animationDuration)
            }
            hiddenViewsForActionMode = emptyList()
            updateActions()
            onCompletion?.invoke()
        }
    }

    private fun updateEyeIcon() {
        eyeButton.setImageDrawable(
            context.getDrawableCompat(
                if (WGlobalStorage.getIsSensitiveDataProtectionOn()) {
                    io.mywallet.app_air.icons.R.drawable.ic_header_eye
                } else {
                    io.mywallet.app_air.icons.R.drawable.ic_header_eye_hidden
                }
            )
        )
    }

    private fun enterHeaderActionMode(needUpdateStatusView: Boolean) {
        if (actionBar.isVisible) {
            return
        }
        hiddenViewsForActionMode = currentHeaderViews(needUpdateStatusView)
        hiddenViewsForActionMode.forEach { it.isClickable = false }
        hiddenViewsForActionMode.forEach { view ->
            view.fadeOut(animationDuration)
        }
        actionBar.isVisible = true
        actionBar.alpha = 0f
        actionBar.fadeIn(animationDuration)
    }

    private fun configureSelectionActionBar(
        selectedCount: Int,
        animationMode: TitleAnimationMode?,
        shouldShowTransferActions: Boolean,
        onClose: () -> Unit,
        onHide: () -> Unit,
        onSelectAll: () -> Unit,
        onSend: (() -> Unit)? = null,
        onBurn: (() -> Unit)? = null
    ) {
        CollectionsMenuHelpers.configureSelectionActionBar(
            actionBar = actionBar,
            shouldShowTransferActions = shouldShowTransferActions,
            onCloseTapped = onClose,
            onHideTapped = onHide,
            onSelectAllTapped = onSelectAll,
            onSendTapped = onSend,
            onBurnTapped = onBurn
        )
        val title = if (selectedCount == 0) {
            LocaleController.getString("\$nft_select")
        } else {
            selectedCount.toString()
        }
        if (animationMode != null) {
            actionBar.setTitle(title, true, animationMode)
        } else {
            actionBar.setTitle(title, false)
        }
    }

    private fun currentHeaderViews(needUpdateStatusView: Boolean): List<View> {
        val views = mutableListOf<View>()
        when (screenMode) {
            MScreenMode.Default -> if (scanButton.isVisible) {
                views.add(scanButton)
            }

            is MScreenMode.SingleWallet -> if (backButton.isVisible) {
                views.add(backButton)
            }
        }
        if (needUpdateStatusView && updateStatusView.isVisible) {
            views.add(updateStatusView)
        }
        if (lockButton.isVisible) {
            views.add(lockButton)
        }
        if (eyeButton.isVisible) {
            views.add(eyeButton)
        }
        if (editButton.isVisible) {
            views.add(editButton)
        }
        return views
    }

    private fun defaultStatusViewMargin(): Int = if (lockButton.isVisible) 96.dp else 56.dp
}
