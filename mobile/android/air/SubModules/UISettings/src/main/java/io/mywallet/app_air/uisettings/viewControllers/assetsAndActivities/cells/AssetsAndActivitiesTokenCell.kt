package io.mywallet.app_air.uisettings.viewControllers.assetsAndActivities.cells

import android.annotation.SuppressLint
import android.text.TextUtils
import android.view.Gravity
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import androidx.appcompat.widget.AppCompatTextView
import androidx.core.view.isGone
import androidx.customview.widget.ViewDragHelper
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.commonViews.IconView
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.ViewHelpers
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.swipeRevealLayout.SwipeRevealLayout
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WSwitch
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.sensitiveDataContainer.WSensitiveDataContainer
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.getDrawableCompat
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.helpers.TokenNameHelper
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.MTokenBalance
import io.mywallet.app_air.walletcore.stores.AccountStore
import kotlin.math.abs

@SuppressLint("ViewConstructor")
class AssetsAndActivitiesTokenCell(recyclerView: RecyclerView) :
    WCell(recyclerView.context, LayoutParams(MATCH_PARENT, 60.dp)),
    WThemedView {

    companion object {
        private const val MAIN_VIEW_RADIUS = 18f
    }

    private var tokenBalance: MTokenBalance? = null
    private var tokenId: String? = null
    private val lastItemRadius = (ViewConstants.BLOCK_RADIUS - 1.5f).dp

    private val redRipple = WRippleDrawable.create(0f).apply {
        backgroundColor = WColor.Red.color
        rippleColor = WColor.BackgroundRipple.color
    }

    private fun getRedRippleForLastItem() = WRippleDrawable.create(
        0f,
        0f,
        ViewConstants.BLOCK_RADIUS.dp,
        ViewConstants.BLOCK_RADIUS.dp
    ).apply {
        backgroundColor = WColor.Red.color
        rippleColor = WColor.BackgroundRipple.color
    }

    private val imageView: IconView by lazy {
        val img = IconView(context, 44.dp)
        img
    }

    private val pinIcon: ImageView by lazy {
        ImageView(context).apply {
            id = generateViewId()
        }
    }

    private val tokenNameLabel: WLabel by lazy {
        WLabel(context).apply {
            setStyle(adaptiveFontSize(), WFont.Medium)
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.MARQUEE
            isSelected = true
            isHorizontalFadingEdgeEnabled = true
        }
    }

    private val amountLabel: WSensitiveDataContainer<WLabel> by lazy {
        val lbl = WLabel(context)
        lbl.setStyle(13f)
        lbl.layoutDirection = LAYOUT_DIRECTION_LTR
        WSensitiveDataContainer(lbl, WSensitiveDataContainer.MaskConfig(0, 2, Gravity.START))
    }

    private var skipSwitchChangeListener = false
    private val switchView: WSwitch by lazy {
        val sw = WSwitch(context)
        sw.setOnCheckedChangeListener { _, isChecked ->
            if (skipSwitchChangeListener) return@setOnCheckedChangeListener
            setTokenVisibility(isChecked)
        }
        sw
    }

    private val deleteLabel = AppCompatTextView(context).apply {
        id = generateViewId()
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, adaptiveFontSize())
        setLineHeight(android.util.TypedValue.COMPLEX_UNIT_SP, 24f)
        includeFontPadding = false
        ellipsize = TextUtils.TruncateAt.END
        typeface = WFont.Medium.typeface
        maxLines = 1
        text = LocaleController.getString("Delete")
    }

    val secondaryView = WView(context).apply {
        id = generateViewId()
        layoutParams = LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
        background = redRipple

        addView(deleteLabel, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        setConstraints {
            toCenterY(deleteLabel)
            toCenterX(deleteLabel, 20f)
        }
    }

    val mainView = WView(context, LayoutParams(MATCH_PARENT, 60.dp))

    val swipeRevealLayout = SwipeRevealLayout(context).apply {
        id = generateViewId()
        layoutParams = LayoutParams(MATCH_PARENT, WRAP_CONTENT)
        dragEdge = SwipeRevealLayout.DRAG_EDGE_RIGHT
        isFullOpenEnabled = true
        setSwipeListener(object : SwipeRevealLayout.SwipeListener {
            override fun onClosed(view: SwipeRevealLayout?) {
                mainView.background = ViewHelpers.roundedShapeDrawable(
                    WColor.Background.color,
                    0f,
                    0f,
                    if (isLast) lastItemRadius else 0f,
                    if (isLast) lastItemRadius else 0f
                )
            }

            override fun onOpened(view: SwipeRevealLayout?) {
                mainView.background = ViewHelpers.roundedShapeDrawable(
                    WColor.Background.color,
                    0f,
                    MAIN_VIEW_RADIUS,
                    if (isLast) {
                        maxOf(
                            MAIN_VIEW_RADIUS,
                            lastItemRadius
                        )
                    } else {
                        MAIN_VIEW_RADIUS
                    },
                    0f
                )
            }

            override fun onFullyOpened(view: SwipeRevealLayout?) {
                onDeleteToken?.invoke()
            }

            override fun onSlide(view: SwipeRevealLayout?, slideOffset: Float) {
                val multiplier = if (slideOffset < 0.02) 0f else slideOffset * 4f
                val variableRadius =
                    if (multiplier >= 1f) MAIN_VIEW_RADIUS else MAIN_VIEW_RADIUS * multiplier
                val bottomRadius = if (isLast) lastItemRadius else 0f

                mainView.background = ViewHelpers.roundedShapeDrawable(
                    WColor.Background.color,
                    0f,
                    variableRadius,
                    if (isLast) maxOf(variableRadius, bottomRadius) else variableRadius,
                    bottomRadius
                )
            }
        })
        setViewDragHelperStateChangeListener {
            when (it) {
                ViewDragHelper.STATE_DRAGGING -> {
                    parent.requestDisallowInterceptTouchEvent(true)
                }

                ViewDragHelper.STATE_IDLE -> {
                    parent.requestDisallowInterceptTouchEvent(false)
                }
            }
        }

        addView(secondaryView)
        addView(mainView)
        initChildren()
    }

    private var onDeleteToken: (() -> Unit)? = null

    override fun setupViews() {
        super.setupViews()

        val pinMargin = if (isPinned) 18 else 0
        mainView.addView(imageView, ViewGroup.LayoutParams(46.dp, 46.dp))
        mainView.addView(pinIcon, ViewGroup.LayoutParams(14.dp, 20.dp))
        mainView.addView(tokenNameLabel, LayoutParams(0, WRAP_CONTENT))
        mainView.addView(amountLabel)
        mainView.addView(switchView)
        mainView.setConstraints {
            toTop(imageView, 8f)
            toStart(imageView, 12f)
            toTop(tokenNameLabel, 8f)
            toStart(pinIcon, 68f)
            centerYToCenterY(pinIcon, tokenNameLabel)
            toStart(tokenNameLabel, 68f + pinMargin)
            endToStart(tokenNameLabel, switchView, 8f)
            toBottom(amountLabel, 8f)
            toStart(amountLabel, 68f)
            toCenterY(switchView)
            toEnd(switchView, 20f)
        }

        mainView.setOnClickListener {
            switchView.isChecked = !switchView.isChecked
        }

        addView(swipeRevealLayout)
        setConstraints {
            allEdges(swipeRevealLayout)
        }

        post {
            val secondaryViewLayoutParams = secondaryView.layoutParams
            secondaryViewLayoutParams.height = mainView.height
            secondaryView.layoutParams = secondaryViewLayoutParams
        }

        updateTheme()
    }

    override fun updateTheme() {
        mainView.setBackgroundColor(
            WColor.Background.color,
            0f,
            if (isLast) lastItemRadius else 0f
        )
        mainView.addRippleEffect(
            WColor.SecondaryBackground.color,
            0f,
            if (isLast) lastItemRadius else 0f
        )

        if (isLast) {
            val lastItemRedRipple = getRedRippleForLastItem()
            secondaryView.background = lastItemRedRipple
            swipeRevealLayout.setBackgroundColor(
                WColor.Red.color,
                0f,
                ViewConstants.BLOCK_RADIUS.dp
            )
        } else {
            redRipple.backgroundColor = WColor.Red.color
            redRipple.rippleColor = WColor.BackgroundRipple.color
            secondaryView.background = redRipple
            swipeRevealLayout.setBackgroundColor(WColor.Red.color)
        }

        tokenNameLabel.setTextColor(WColor.PrimaryText.color)
        amountLabel.contentView.setTextColor(WColor.SecondaryText.color)
        deleteLabel.setTextColor(WColor.TextOnTint.color)

        val drawable = context.getDrawableCompat(R.drawable.ic_pin_solid_14_20)?.apply {
            setTint(WColor.SecondaryText.color)
        }
        pinIcon.setImageDrawable(drawable)
    }

    private var isLast = false
    private var isPinned = false

    fun configure(
        token: MToken,
        tokenBalance: MTokenBalance,
        isLast: Boolean,
        isHidden: Boolean,
        isPinned: Boolean,
        isSwipeEnabled: Boolean = true,
        onDeleteToken: (() -> Unit)? = null
    ) {
        this.tokenBalance = tokenBalance
        this.tokenId = tokenBalance.virtualStakingToken
        this.isLast = isLast
        this.isPinned = isPinned
        this.onDeleteToken = onDeleteToken ?: {
            setTokenVisibility(false)
        }

        swipeRevealLayout.setLockDrag(!isSwipeEnabled)
        pinIcon.isGone = !isPinned
        val pinMargin = if (isPinned) 18 else 0
        mainView.setConstraints {
            toStart(tokenNameLabel, 68f + pinMargin)
        }
        imageView.config(
            tokenBalance,
            AccountStore.activeAccount?.isMultichain == true,
            tokenBalance.isVirtualStakingRow && tokenBalance.amountValue > java.math.BigInteger.ZERO
        )
        val tokenName = TokenNameHelper.getTokenName(token, tokenBalance)
        tokenNameLabel.text = tokenName
        amountLabel.setMaskCols(4 + abs(tokenBalance.virtualStakingToken.hashCode() % 8))
        amountLabel.contentView.setAmount(
            tokenBalance.toBaseCurrency,
            token.decimals,
            WalletCore.baseCurrency.sign,
            WalletCore.baseCurrency.decimalsCount,
            true
        )
        skipSwitchChangeListener = true
        switchView.isChecked = !isHidden
        skipSwitchChangeListener = false

        secondaryView.setOnClickListener {
            this.onDeleteToken?.invoke()
        }

        updateTheme()
    }

    fun closeSwipe() {
        swipeRevealLayout.close(true)
    }

    private fun setTokenVisibility(visible: Boolean) {
        val tokenId = tokenId ?: return
        val data = AccountStore.assetsAndActivityData
        if (visible) {
            data.hiddenTokens.removeAll { hiddenTokenId ->
                hiddenTokenId == tokenId
            }
            if (!data.visibleTokens.any { hiddenTokenId ->
                    hiddenTokenId == tokenId
                }
            ) {
                data.visibleTokens.add(tokenId)
            }
        } else {
            data.visibleTokens.removeAll { hiddenTokenId ->
                hiddenTokenId == tokenId
            }
            if (!data.hiddenTokens.any { hiddenTokenId ->
                    hiddenTokenId == tokenId
                }
            ) {
                data.hiddenTokens.add(tokenId)
            }
        }

        AccountStore.updateAssetsAndActivityData(data, notify = true, saveToStorage = true)
    }
}
