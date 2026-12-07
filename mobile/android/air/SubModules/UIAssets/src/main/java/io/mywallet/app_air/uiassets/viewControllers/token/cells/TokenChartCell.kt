package io.mywallet.app_air.uiassets.viewControllers.token.cells

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.annotation.SuppressLint
import android.graphics.Color
import android.graphics.PorterDuff
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import androidx.appcompat.widget.AppCompatImageView
import androidx.constraintlayout.widget.ConstraintLayout.LayoutParams.MATCH_CONSTRAINT
import androidx.core.animation.doOnCancel
import androidx.core.animation.doOnEnd
import androidx.core.view.doOnPreDraw
import androidx.core.view.isVisible
import androidx.core.view.setPadding
import androidx.core.view.updateLayoutParams
import androidx.dynamicanimation.animation.FloatValueHolder
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import com.github.mikephil.charting.data.Entry
import com.github.mikephil.charting.data.LineData
import com.github.mikephil.charting.data.LineDataSet
import com.github.mikephil.charting.highlight.Highlight
import io.mywallet.app_air.uiassets.viewControllers.token.helpers.DatasetHelpers
import io.mywallet.app_air.uiassets.viewControllers.token.helpers.TokenChartTransition
import io.mywallet.app_air.uiassets.viewControllers.token.helpers.resolveTokenChartPercentChange
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.commonViews.WAgentHintView
import io.mywallet.app_air.uicomponents.drawable.RoundProgressDrawable
import io.mywallet.app_air.uicomponents.extensions.asImage
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.chart.WLineChartAnnotations
import io.mywallet.app_air.uicomponents.widgets.chart.WLineChartView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.segmentedControlGroup.WSegmentedControlGroup
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletbasecontext.utils.WDateFormatter
import io.mywallet.app_air.walletbasecontext.utils.formatDateAndTime
import io.mywallet.app_air.walletbasecontext.utils.signSpace
import io.mywallet.app_air.walletbasecontext.utils.smartDecimalsCount
import io.mywallet.app_air.walletbasecontext.utils.toBigInteger
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.TaskManager
import io.mywallet.app_air.walletcontext.utils.AnimUtils.Companion.lerp
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.moshi.ApiPriceHistoryBackfill
import java.lang.Float.max
import java.util.Date
import kotlin.math.min
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
class TokenChartCell(
    recyclerView: WRecyclerView,
    var activePeriod: MHistoryTimePeriod,
    var onSelectedPeriodChanged: ((MHistoryTimePeriod) -> Unit)?,
    private var onAnalyze: (() -> Unit)?,
    private var onHeightChange: ((isExpanding: Boolean, height: Int) -> Unit)?,
    title: String = LocaleController.getString("Price"),
    isExpandedByDefault: Boolean = false,
    // Stable resource id for UI automation, set before containerView is anchored to the cell's id
    viewId: Int? = null,
    // Prices and history in USD whatever the base currency, as Futures shows them
    private val isPricedInUsd: Boolean = false
) : WCell(recyclerView.context, LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    companion object {
        private const val ANALYZE_BUTTON_FADE_START_PROGRESS = 0.66f
        private const val ANALYZE_BUTTON_HEIGHT_DP = 35
        private const val ANALYZE_BUTTON_BOTTOM_MARGIN_DP = 19f
        private const val ANALYZE_BUTTON_VERTICAL_SPACING_DP = 27
        private const val ICON_SIZE_DP = 40
        private const val ICON_LABELS_SHIFT_DP = 44
        private const val BACKFILL_ALPHA = 0.4f
    }

    private var percentChange: Double? = null
    private val hasAnalyzeButton = onAnalyze != null
    private var analyzeButtonHeightSpring: SpringAnimation? = null
    private var chartFadeAnimator: AnimatorSet? = null
    private var dataTransitionAnimator: SpringAnimation? = null
    private var dataTransitionFinalData: LineData? = null
    private var displayedHistoryData: Array<Array<Double>>? = null
    private var displayedPeriod: MHistoryTimePeriod? = null
    private var pendingAnimationToConfigure = false
    private var isAnimating = false
        set(value) {
            field = value
            if (value) {
                containerView.setBackgroundColor(
                    WColor.Background.color,
                    ViewConstants.BLOCK_RADIUS.dp
                )
            } else {
                containerView.addRippleEffect(
                    WColor.SecondaryBackground.color,
                    ViewConstants.BLOCK_RADIUS.dp
                )
                if (!isChangingPeriod && pendingAnimationToConfigure) {
                    pendingAnimationToConfigure = false
                    setupLineChart()
                }
            }
        }
    private var isExpanded = WGlobalStorage.getIsTokenChartExpanded(isExpandedByDefault)
    private var isChangingPeriod = false
        set(value) {
            field = value
            if (!value) {
                if (!isAnimating && pendingAnimationToConfigure) {
                    pendingAnimationToConfigure = false
                    setupLineChart()
                }
            }
        }

    private val iconView = WCustomImageView(context).apply {
        id = generateViewId()
        alpha = 0f
        visibility = INVISIBLE
    }
    private var iconTokenId: String? = null

    var iconProgress = 0f
        set(value) {
            if (field == value) return
            field = value
            applyIconProgress()
        }

    private fun applyIconProgress() {
        iconView.alpha = iconProgress
        iconView.visibility = if (iconProgress > 0f) VISIBLE else INVISIBLE
        val shift = ICON_LABELS_SHIFT_DP.dp * iconProgress * if (LocaleController.isRTL) -1 else 1
        titleLabel.translationX = shift
        priceLabel.translationX = shift
        priceChangeLabel.translationX = shift
    }

    var title: String = title
        set(value) {
            field = value
            titleLabel.text = value
        }

    var annotations: WLineChartAnnotations?
        get() = expandedChartView.annotations
        set(value) {
            expandedChartView.annotations = value
            if (dataTransitionAnimator != null && value?.markers.orEmpty().isNotEmpty()) {
                finishDataTransition()
            }
        }

    private val titleLabel: WLabel by lazy {
        val lbl = WLabel(context)
        lbl.text = this.title
        lbl.setStyle(14f)
        lbl
    }

    private val priceLabel: WLabel by lazy {
        val lbl = WLabel(context)
        lbl.setStyle(adaptiveFontSize(), WFont.Medium)
        lbl
    }

    private val priceChangeLabel: WLabel by lazy {
        val lbl = WLabel(context)
        lbl.setStyle(14f)
        lbl
    }

    private val arrowIcon = AppCompatImageView(context).apply {
        id = generateViewId()
        layoutParams = LayoutParams(24.dp, 24.dp)
        setImageResource(io.mywallet.app_air.icons.R.drawable.ic_arrow_right_24)
        drawable.isAutoMirrored = false
        setColorFilter(WColor.SecondaryText.color, PorterDuff.Mode.SRC_IN)
        rotation = if (isExpanded) 270f else 90f
    }

    private val collapsedChartView = WLineChartView(context, false).apply {
        setTouchEnabled(false)
        visibility = if (isExpanded) INVISIBLE else VISIBLE
        alpha = 0f
    }
    private val expandedChartView = WLineChartView(context, true).apply {
        visibility = if (isExpanded) VISIBLE else INVISIBLE
        alpha = 0f
    }
    private var areChartsFadeOut = true

    private val collapsedChartImageView = AppCompatImageView(context).apply {
        id = generateViewId()
    }
    private val expandedChartImageView = AppCompatImageView(context).apply {
        id = generateViewId()
    }

    private val noDataLabelWidth: Int
    private val noDataLabelHeight: Int
    private var noDataMaxX = Float.MAX_VALUE
    private val noDataLabel = WLabel(context).apply {
        setStyle(14f, WFont.Regular)
        setTextColor(WColor.SecondaryText)
        text = LocaleController.getString("No price data")
        noDataLabelWidth = paint.measureText(text.toString()).roundToInt()
        noDataLabelHeight = paint.fontMetrics.run { bottom - top }.roundToInt()
        alpha = 0f
        visibility = GONE
    }

    private val segmentedControlGroup = WSegmentedControlGroup(context).apply {
        MHistoryTimePeriod.allPeriods.map { period ->
            addView(
                WLabel(context).apply {
                    layoutParams = LayoutParams(0, MATCH_PARENT)
                    setStyle(14f)
                    text = period.localized
                    gravity = Gravity.CENTER
                }
            )
        }
        setOnSelectedOptionChangeCallback {
            activePeriod = MHistoryTimePeriod.allPeriods[it]
            if (!areChartsFadeOut) {
                isChangingPeriod = true
                token?.let { configure(it, null, activePeriod) }
            }
            onSelectedPeriodChanged?.invoke(activePeriod)
        }
        setSelectedIndex(MHistoryTimePeriod.allPeriods.indexOf(activePeriod))
    }

    private val segmentedControlGroupContainer = WFrameLayout(context).apply {
        setPadding(8.dp, 4.dp, 8.dp, 12.dp)
        addView(segmentedControlGroup, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setOnClickListener {}
        visibility = INVISIBLE
    }

    private val agentHintView = WAgentHintView(
        context,
        LocaleController.getString("Analyze it"),
        contentVerticalPadding = 8.dp,
        animatePressAlpha = false
    ) {
        onAnalyze?.invoke()
    }.apply {
        minimumHeight = ANALYZE_BUTTON_HEIGHT_DP.dp
        visibility = if (hasAnalyzeButton) INVISIBLE else GONE
        addOnLayoutChangeListener { _, _, top, _, bottom, _, oldTop, _, oldBottom ->
            if (bottom - top != oldBottom - oldTop) updateMeasuredAnalyzeButtonHeight()
        }
    }

    private val roundDrawable = RoundProgressDrawable(12f.dp, 0.5f.dp)

    private val progressViewWidth = 24.dp
    private val progressView = AppCompatImageView(context).apply {
        id = generateViewId()
        layoutParams = LayoutParams(progressViewWidth, progressViewWidth)
        setPadding(2.dp)
        setImageDrawable(roundDrawable)
        scaleType = ImageView.ScaleType.CENTER_INSIDE
        alpha = 0f
        visibility = GONE
    }
    private val progressTaskManager = TaskManager()

    private val containerView = WView(context).apply {
        addView(iconView, LayoutParams(ICON_SIZE_DP.dp, ICON_SIZE_DP.dp))
        addView(titleLabel)
        addView(priceLabel)
        addView(priceChangeLabel)
        addView(arrowIcon, LayoutParams(24.dp, 24.dp))
        addView(collapsedChartView, LayoutParams(119.dp, 24.dp))
        addView(expandedChartView, LayoutParams(0, 0))
        addView(collapsedChartImageView, LayoutParams(0, 0))
        addView(expandedChartImageView, LayoutParams(0, 0))
        addView(progressView)
        addView(noDataLabel)
        addView(segmentedControlGroupContainer, LayoutParams(0, 46.dp))
        addView(
            agentHintView,
            LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                constrainedWidth = true
            }
        )
        setConstraints {
            toTop(iconView, 12f)
            toStart(iconView, 12f)
            toTop(titleLabel, 10f)
            toStart(titleLabel, 20f)
            toTop(priceLabel, 30f)
            toStart(priceLabel, 20f)
            centerYToCenterY(priceChangeLabel, priceLabel)
            startToEnd(priceChangeLabel, priceLabel, 4f)
            toTop(arrowIcon, 20f)
            toEnd(arrowIcon, 16f)
            toTop(collapsedChartView, 20f)
            toEnd(collapsedChartView, 60f)
            toTop(expandedChartView, 52f) // overlaps header by 12dp
            toCenterX(expandedChartView)
            toCenterX(segmentedControlGroupContainer, 12f)
            toCenterX(agentHintView, 20f)
            if (hasAnalyzeButton) {
                bottomToTop(segmentedControlGroupContainer, agentHintView, 8f)
                toBottom(agentHintView, ANALYZE_BUTTON_BOTTOM_MARGIN_DP)
            } else {
                toBottom(segmentedControlGroupContainer)
            }
        }
        post {
            progressView.x =
                collapsedChartView.x +
                if (LocaleController.isRTL) 0 else collapsedChartView.width - progressViewWidth
            progressView.y = 20f.dp
            noDataLabel.x =
                collapsedChartView.x + (collapsedChartView.width - noDataLabelWidth)
            noDataLabel.y =
                collapsedChartView.y + (collapsedChartView.height - noDataLabelHeight) / 2f
            noDataMaxX = noDataLabel.x
            if (isExpanded) {
                val chartWidth = expandedChartView.width - 20.dp
                val chartHeight = expandedChartView.height - 16.dp
                renderProgressView(
                    expandedChartView.x,
                    expandedChartView.y,
                    chartWidth,
                    chartHeight,
                    1f
                )
                renderNoDataLabel(
                    expandedChartView.x,
                    expandedChartView.y,
                    chartWidth,
                    chartHeight,
                    1f
                )
            }
            if (historyData.isNullOrEmpty()) {
                progressTaskManager.startTask({
                    progressView.visibility = VISIBLE
                    progressView.fadeIn()
                }, 1000)
            }
        }
    }

    private var token: MToken? = null
    private var historyData: Array<Array<Double>>? = null
    private var backfill: ApiPriceHistoryBackfill? = null
    private var highlightedHistoryData: Array<Array<Double>>? = null
    private var highlight: Highlight? = null

    // The height the cell takes after the next layout. While the card animates, `height` is a frame
    // behind the card height it just set.
    val heightAfterLayout: Int
        get() = containerView.layoutParams.height.takeIf { it >= 0 }
            ?.let { it + ViewConstants.GAP.dp }
            ?: height

    init {
        viewId?.let { id = it }
        addView(containerView, LayoutParams(MATCH_PARENT, 64.dp))

        setConstraints {
            toTop(containerView)
            toBottom(containerView, ViewConstants.GAP.toFloat())
            toCenterX(containerView)
        }

        // Collapse
        containerView.setOnClickListener {
            // Expand
            // Collapse
            if (isAnimating) return@setOnClickListener
            settleAnalyzeButtonLayout()
            isAnimating = true
            collapsedChartImageView.setImageBitmap(collapsedChartView.asImage())
            expandedChartImageView.setImageBitmap(expandedChartView.asImage())
            // Collapse
            if (isExpanded) {
                // Collapse
                val startValue = containerView.height.toFloat()
                val endValue = 64.dp.toFloat()
                startSpringAnimation(startValue, endValue)
            } else {
                // Expand
                val startValue = 64.dp.toFloat()
                val endValue = expandedHeight().toFloat()
                startSpringAnimation(startValue, endValue)
            }
        }

        expandedChartView.onHighlightChange = { highlight ->
            this.highlight = highlight
            setupTexts()
        }
    }

    override fun setupViews() {
        super.setupViews()

        if (isExpanded) {
            collapsedChartView.visibility = INVISIBLE
            expandedChartView.visibility = VISIBLE
            segmentedControlGroupContainer.alpha = 1f
            segmentedControlGroupContainer.visibility = VISIBLE
            containerView.doOnPreDraw {
                if (isExpanded && !isAnimating) settleAnalyzeButtonLayout()
            }
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w == oldw) return
        post {
            val chartHeight = (width - 20.dp) * 79 / 392 + 28.dp
            if (expandedChartView.layoutParams.height != chartHeight) {
                expandedChartView.updateLayoutParams { height = chartHeight }
                if (isExpanded && !isAnimating) {
                    renderProgressView(
                        expandedChartView.x,
                        expandedChartView.y,
                        expandedChartView.width - 20.dp,
                        chartHeight - 16.dp,
                        1f
                    )
                    renderNoDataLabel(
                        expandedChartView.x,
                        expandedChartView.y,
                        expandedChartView.width - 20.dp,
                        chartHeight - 16.dp,
                        1f
                    )
                }
            }
            if (isExpanded && !isAnimating) settleAnalyzeButtonLayout()
        }
    }

    override val isTinted = true
    override fun updateTheme() {
        setBackgroundColor(WColor.SecondaryBackground.color)
        containerView.setBackgroundColor(WColor.Background.color, ViewConstants.BLOCK_RADIUS.dp)
        if (!isAnimating) {
            containerView.addRippleEffect(
                WColor.SecondaryBackground.color,
                ViewConstants.BLOCK_RADIUS.dp
            )
        }
        titleLabel.setTextColor(WColor.SecondaryText.color)
        priceLabel.setTextColor(WColor.PrimaryText.color)
        roundDrawable.color = WColor.Tint.color
        updatePriceChangeLabelColor()
        segmentedControlGroup.updateTheme()
        agentHintView.updateTheme()
    }

    private fun updatePriceChangeLabelColor() {
        priceChangeLabel.setTextColor(
            if (highlight != null ||
                percentChange == 0.0
            ) {
                WColor.SecondaryText.color
            } else if ((
                    percentChange
                        ?: 0.0
                    ) > 0.0
            ) {
                WColor.Green.color
            } else {
                WColor.Red.color
            }
        )
    }

    private fun renderChartAnimationFrame(isExpanding: Boolean, fraction: Float, height: Float) {
        val containerLayoutParams = containerView.layoutParams
        containerLayoutParams.height = height.roundToInt()
        containerView.layoutParams = containerLayoutParams
        onHeightChange?.invoke(isExpanding, containerLayoutParams.height)

        arrowIcon.rotation = 90f + 180f * fraction
        collapsedChartImageView.alpha = min(1 - fraction, collapsedChartView.alpha)
        expandedChartImageView.alpha = min(fraction, expandedChartView.alpha)
        val chartLayoutParams = collapsedChartImageView.layoutParams
        chartLayoutParams.width =
            collapsedChartView.width +
            (((expandedChartView.width - 20.dp) - collapsedChartView.width) * fraction).roundToInt()
        val expandedHeight = expandedChartView.height - 16.dp
        chartLayoutParams.height = collapsedChartView.height +
            ((expandedHeight - collapsedChartView.height) * fraction).roundToInt()
        collapsedChartImageView.layoutParams = chartLayoutParams
        collapsedChartImageView.x = (1 - fraction) * collapsedChartView.x
        collapsedChartImageView.y =
            collapsedChartView.y + (expandedChartView.y - collapsedChartView.y) * fraction
        val expandedChartLayoutParams = expandedChartImageView.layoutParams
        val expandFraction = (chartLayoutParams.width / (expandedChartView.width - 20f.dp))
        expandedChartLayoutParams.width =
            chartLayoutParams.width + (20.dp * expandFraction).roundToInt()
        expandedChartLayoutParams.height =
            chartLayoutParams.height + (16.dp * expandFraction).roundToInt()
        expandedChartImageView.layoutParams = expandedChartLayoutParams
        expandedChartImageView.x = collapsedChartImageView.x
        expandedChartImageView.y = collapsedChartImageView.y
        renderProgressView(
            collapsedChartImageView.x,
            collapsedChartImageView.y,
            collapsedChartImageView.width,
            collapsedChartImageView.height,
            fraction
        )
        renderNoDataLabel(
            collapsedChartImageView.x,
            collapsedChartImageView.y,
            collapsedChartImageView.width,
            collapsedChartImageView.height,
            fraction
        )

        segmentedControlGroupContainer.alpha = max(0f, fraction - 0.7f) * 5
        val renderedChartAlpha = max(collapsedChartImageView.alpha, expandedChartImageView.alpha)
        val analyzeButtonGapProgress = currentAnalyzeButtonGapProgress()
        updateAnalyzeButtonAlpha(renderedChartAlpha, allowVisible = true)
        agentHintView.translationY = 8.dp * (1f - analyzeButtonGapProgress)
        segmentedControlGroupContainer.visibility =
            if (segmentedControlGroupContainer.alpha > 0) VISIBLE else INVISIBLE
    }

    private fun renderProgressView(
        chartX: Float,
        chartY: Float,
        chartWidth: Int,
        chartHeight: Int,
        expandProgress: Float
    ) {
        if (chartWidth <= 0) return
        val horizontalProgress = if (LocaleController.isRTL) expandProgress else 1f
        progressView.x =
            chartX +
            (chartWidth - progressViewWidth) * horizontalProgress / (1 + expandProgress) +
            (expandProgress * 10.dp)
        progressView.y =
            chartY + (chartHeight - progressViewWidth) / 2 +
            (13.dp * expandProgress)
    }

    private fun renderNoDataLabel(
        chartX: Float,
        chartY: Float,
        chartWidth: Int,
        chartHeight: Int,
        expandProgress: Float
    ) {
        if (chartWidth <= 0) return
        noDataLabel.x =
            lerp(
                noDataMaxX,
                chartX + (chartWidth - noDataLabelWidth) / 2 + 10.dp,
                expandProgress
            )
        noDataLabel.y =
            chartY + (chartHeight - noDataLabelHeight) / 2 + (13.dp * expandProgress)
    }

    private fun startSpringAnimation(startValue: Float, endValue: Float) {
        val isExpanding = endValue > startValue
        val springAnimation = SpringAnimation(FloatValueHolder()).apply {
            setStartValue(startValue)
            spring = SpringForce(endValue).apply {
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
                stiffness = 500f
            }
            addUpdateListener { _, value, _ ->
                val fraction = (value - startValue) / (endValue - startValue)
                renderChartAnimationFrame(
                    isExpanding,
                    if (endValue - startValue > 0f) fraction else 1 - fraction,
                    value
                )
            }
            addEndListener { _, _, value, _ ->
                WGlobalStorage.decDoNotSynchronize()
                renderChartAnimationFrame(isExpanding, if (isExpanding) 1f else 0f, value)
                collapsedChartImageView.alpha = 0f
                expandedChartImageView.alpha = 0f
                collapsedChartView.visibility = if (isExpanding) INVISIBLE else VISIBLE
                expandedChartView.visibility = if (isExpanding) VISIBLE else INVISIBLE
                isExpanded = isExpanding
                WGlobalStorage.setIsTokenChartExpanded(isExpanded)
                isAnimating = false
                settleAnalyzeButtonLayout()
            }
        }

        collapsedChartView.visibility = INVISIBLE
        expandedChartView.visibility = INVISIBLE
        WGlobalStorage.incDoNotSynchronize()
        springAnimation.start()
    }

    @SuppressLint("SetTextI18n")
    fun configure(
        token: MToken,
        historyData: Array<Array<Double>>?,
        activePeriod: MHistoryTimePeriod,
        backfill: ApiPriceHistoryBackfill? = null
    ) {
        this.token = token
        if (iconTokenId != token.tokenId) {
            iconTokenId = token.tokenId
            iconView.set(Content.of(token = token, showChain = true))
        }
        this.historyData = historyData
        this.activePeriod = activePeriod
        this.backfill = backfill
        if (!isAnimating && (!isChangingPeriod || historyData == null)) {
            setupLineChart()
        } else {
            pendingAnimationToConfigure = true
        }
        updateTheme()
    }

    private fun startAnalyzeButtonHeightSpring(
        targetHeight: Int,
        onUpdate: (height: Float) -> Unit = {},
        onEnd: () -> Unit
    ) {
        val startHeight = containerView.height
        if (startHeight == targetHeight) {
            onUpdate(targetHeight.toFloat())
            onEnd()
            segmentedControlGroupContainer.translationY = 0f
            return
        }

        val isExpanding = targetHeight > startHeight
        val currentControlsTranslation = segmentedControlGroupContainer.translationY
        val initialControlsTranslation =
            if (isExpanding && currentControlsTranslation == 0f) {
                (targetHeight - startHeight).toFloat()
            } else {
                currentControlsTranslation
            }
        segmentedControlGroupContainer.translationY = initialControlsTranslation
        val animation = SpringAnimation(FloatValueHolder()).apply {
            setStartValue(startHeight.toFloat())
            spring = SpringForce(targetHeight.toFloat()).apply {
                stiffness = SpringForce.STIFFNESS_LOW
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
        }
        analyzeButtonHeightSpring = animation
        animation.addUpdateListener { _, value, _ ->
            val height = value.roundToInt()
            containerView.updateLayoutParams { this.height = height }
            val controlsTranslation = initialControlsTranslation + startHeight - height
            segmentedControlGroupContainer.translationY = controlsTranslation
            onUpdate(height.toFloat())
            onHeightChange?.invoke(isExpanding, height)
        }
        animation.addEndListener { _, canceled, _, _ ->
            WGlobalStorage.decDoNotSynchronize()
            if (analyzeButtonHeightSpring === animation) analyzeButtonHeightSpring = null
            if (!canceled) {
                containerView.updateLayoutParams { height = targetHeight }
                val finalControlsTranslation =
                    initialControlsTranslation + startHeight - targetHeight
                segmentedControlGroupContainer.translationY = finalControlsTranslation
                onHeightChange?.invoke(isExpanding, targetHeight)
                onUpdate(targetHeight.toFloat())
                onEnd()
                segmentedControlGroupContainer.translationY = 0f
            }
        }
        WGlobalStorage.incDoNotSynchronize()
        animation.start()
    }

    private fun cancelAnalyzeButtonAnimation() {
        agentHintView.animate().cancel()
        agentHintView.scaleX = 1f
        agentHintView.scaleY = 1f
        analyzeButtonHeightSpring?.cancel()
        analyzeButtonHeightSpring = null
    }

    private fun settleAnalyzeButtonLayout() {
        cancelAnalyzeButtonAnimation()
        segmentedControlGroupContainer.translationY = 0f

        if (isExpanded && !isAnimating) {
            val oldHeight = containerView.height
            val newHeight = expandedHeight()
            if (oldHeight != newHeight) {
                containerView.updateLayoutParams { height = newHeight }
                onHeightChange?.invoke(newHeight > oldHeight, newHeight)
            }
        }

        val shouldShow = hasAnalyzeButton && isExpanded && !isAnimating
        if (shouldShow) updateAnalyzeButtonAlpha() else agentHintView.alpha = 0f
        agentHintView.translationY = if (shouldShow) 0f else 8f.dp
        if (!shouldShow) {
            agentHintView.visibility = if (hasAnalyzeButton) INVISIBLE else GONE
        }
    }

    private fun currentAnalyzeButtonGapProgress(): Float {
        val renderedHeight = containerView.layoutParams.height
        return (
            (renderedHeight - baseExpandedHeight()).toFloat() /
                analyzeButtonAreaHeight()
            ).coerceIn(0f, 1f)
    }

    private fun updateMeasuredAnalyzeButtonHeight() {
        if (
            !hasAnalyzeButton || !isExpanded || isAnimating || analyzeButtonHeightSpring != null
        ) {
            return
        }

        val oldHeight = containerView.layoutParams.height
        val newHeight = expandedHeight()
        if (oldHeight == newHeight) return

        if (WGlobalStorage.getAreAnimationsActive()) {
            val controlsTranslation = (newHeight - containerView.height).toFloat()
            segmentedControlGroupContainer.translationY = controlsTranslation
            startAnalyzeButtonHeightSpring(
                newHeight,
                onUpdate = { updateAnalyzeButtonAlpha() },
                onEnd = { updateAnalyzeButtonAlpha() }
            )
            return
        }

        containerView.updateLayoutParams { height = newHeight }
        onHeightChange?.invoke(newHeight > oldHeight, newHeight)
        updateAnalyzeButtonAlpha()
    }

    private fun activeChartAlpha(): Float =
        (if (isExpanded) expandedChartView.alpha else collapsedChartView.alpha).coerceIn(0f, 1f)

    private fun updateAnalyzeButtonAlpha(
        chartAlpha: Float = activeChartAlpha(),
        allowVisible: Boolean = isExpanded && !isAnimating
    ) {
        if (!hasAnalyzeButton) {
            agentHintView.alpha = 0f
            return
        }
        val analyzeButtonGapProgress = currentAnalyzeButtonGapProgress()
        val normalizedGapProgress =
            (analyzeButtonGapProgress - ANALYZE_BUTTON_FADE_START_PROGRESS) /
                (1f - ANALYZE_BUTTON_FADE_START_PROGRESS)
        val gapAlpha = normalizedGapProgress.coerceIn(0f, 1f)
        agentHintView.alpha = min(gapAlpha, chartAlpha.coerceIn(0f, 1f))
        agentHintView.visibility =
            if (agentHintView.alpha > 0f && allowVisible) VISIBLE else INVISIBLE
    }

    private fun alphaObjectAnimator(view: View, targetAlpha: Float): ObjectAnimator? {
        view.visibility = VISIBLE
        if (!WGlobalStorage.getAreAnimationsActive() || view.alpha == targetAlpha) {
            view.alpha = targetAlpha
            return null
        }
        return ObjectAnimator.ofFloat(view, View.ALPHA, view.alpha, targetAlpha)
    }

    private fun startChartFadeAnimation(animations: List<ObjectAnimator>, onEnd: () -> Unit = {}) {
        if (animations.isEmpty()) {
            onEnd()
            return
        }

        var canceled = false
        val animator = AnimatorSet().apply {
            duration = AnimationConstants.VERY_VERY_QUICK_ANIMATION
            playTogether(animations)
        }
        chartFadeAnimator = animator
        animator.doOnCancel { canceled = true }
        animator.doOnEnd {
            if (chartFadeAnimator === animator) chartFadeAnimator = null
            WGlobalStorage.decDoNotSynchronize()
            if (!canceled) onEnd()
        }
        WGlobalStorage.incDoNotSynchronize()
        animator.start()
    }

    private fun cancelChartFadeAnimation() {
        chartFadeAnimator?.cancel()
        chartFadeAnimator = null
    }

    private fun baseExpandedHeight() = 138.dp + ((width - 20.dp) * 79 / 392)

    private fun analyzeButtonAreaHeight() =
        maxOf(agentHintView.measuredHeight, ANALYZE_BUTTON_HEIGHT_DP.dp) +
            ANALYZE_BUTTON_VERTICAL_SPACING_DP.dp

    private fun expandedHeight(): Int {
        val baseHeight = baseExpandedHeight()
        if (!hasAnalyzeButton) return baseHeight
        return baseHeight + analyzeButtonAreaHeight()
    }

    @SuppressLint("SetTextI18n")
    private fun setupTexts() {
        val baseCurrencySign =
            if (!isPricedInUsd && token?.symbol != WalletCore.baseCurrency.currencyCode) {
                WalletCore.baseCurrency.sign
            } else {
                MBaseCurrency.USD.sign
            }
        val tokenPrice = if (isPricedInUsd) {
            token?.priceUsd?.takeIf {
                it.isFinite()
            }
        } else {
            token?.price
        }
        val price = highlightedHistoryData?.lastOrNull()?.get(1) ?: tokenPrice
        val firstPrice = (highlightedHistoryData ?: historyData)?.firstOrNull {
            it[1] != 0.0
        }?.get(1)
        val highlight = highlight
        if (highlight == null) {
            if (tokenPrice != null) {
                percentChange = resolvePercentChange(price, firstPrice)
                val percentChange = percentChange
                if (percentChange != null) {
                    if (priceChangeLabel.alpha == 0f) priceChangeLabel.fadeIn()
                    priceChangeLabel.text =
                        "\u202D" +
                        (
                            if (percentChange > 0) {
                                "+$signSpace"
                            } else if (percentChange < 0) {
                                "-$signSpace"
                            } else {
                                ""
                            }
                            ).plus(
                            kotlin.math.abs(percentChange).withLocalizedNumbers.plus("%")
                        )
                    priceChangeLabel.setTextColor(
                        if (percentChange > 0) {
                            WColor.Green.color
                        } else if (percentChange < 0) {
                            WColor.Red.color
                        } else {
                            WColor.SecondaryText.color
                        }
                    )
                } else {
                    priceChangeLabel.alpha = 0f
                    priceChangeLabel.text = null
                }
            } else {
                priceChangeLabel.alpha = 0f
                priceChangeLabel.text = null
            }
            val priceBigInt = price?.toBigInteger(9)
            val priceText = priceBigInt?.toString(
                9,
                baseCurrencySign,
                priceBigInt.smartDecimalsCount(9).coerceAtLeast(2),
                false,
                forceCurrencyToRight = false
            )
            priceLabel.text = priceText?.let {
                (
                    if (LocaleController.isRTL &&
                        priceChangeLabel.text.isNotEmpty()
                    ) {
                        "\u202D · "
                    } else {
                        ""
                    }
                    ) +
                    it
            } ?: ""
        } else {
            val decimals = token?.decimals ?: 9
            val priceBigInt = highlight.y.toDouble().toBigInteger(decimals) ?: return
            priceLabel.text = priceBigInt.toString(
                decimals,
                baseCurrencySign,
                (priceBigInt.smartDecimalsCount(decimals) + 2).coerceAtMost(decimals),
                false,
                forceCurrencyToRight = false
            )
            val date = Date(highlight.x.toLong() * 1000).formatDateAndTime(activePeriod)
            val backfill = backfill
            priceChangeLabel.text = if (backfill != null && highlight.x < launchTimestamp()) {
                date + " · " + LocaleController.getStringWithKeyValues(
                    "\$underlying_stock",
                    listOf("%symbol%" to backfill.symbol)
                )
            } else {
                date
            }
        }
        updatePriceChangeLabelColor()
    }

    private fun resolvePercentChange(price: Double?, firstPrice: Double?): Double? =
        resolveTokenChartPercentChange(
            activePeriod,
            0f,
            1f,
            token?.percentChange24h,
            price,
            firstPrice
        )

    private fun setupLineChart() {
        val entries = mutableListOf<Entry>()

        highlightedHistoryData =
            DatasetHelpers.getHistoryDataInRange(this.historyData, 0f, 1f)
        val backfillPoints = backfill?.points.orEmpty().takeIf {
            highlightedHistoryData != null
        }.orEmpty()
        backfillPoints.forEach { point ->
            entries.add(Entry(point[0].toFloat(), point[1].toFloat()))
        }
        highlightedHistoryData?.forEach { pair ->
            val timestamp = pair[0].toFloat()
            val value = pair[1].toFloat()
            entries.add(Entry(timestamp, value))
        }
        setupTexts()

        if (dataTransitionAnimator != null) {
            if (historyData === displayedHistoryData) return
            endDataTransition()
        }

        val gradient = createChartFill()
        val lineData = createLineData(entries, gradient, backfillPoints.size)

        fun setDataSet() {
            setChartsData(lineData)
            val langCode = WGlobalStorage.getLangCode()
            val isDayFirst = WDateFormatter.isDayBeforeMonth(langCode)
            expandedChartView.dateFormat =
                WDateFormatter.of(
                    when (activePeriod) {
                        MHistoryTimePeriod.DAY -> {
                            "HH:mm"
                        }

                        MHistoryTimePeriod.ALL -> {
                            if (isDayFirst) "d MMM yyyy" else "MMM d, yyyy"
                        }

                        else -> {
                            if (isDayFirst) "d MMM" else "MMM d"
                        }
                    },
                    langCode
                )
            when (activePeriod) {
                MHistoryTimePeriod.ALL -> {
                    expandedChartView.xAxis.labelCount = 3
                }

                else -> {
                    expandedChartView.xAxis.labelCount = 5
                }
            }
            displayedHistoryData = this.historyData
            displayedPeriod = activePeriod
        }
        if (highlightedHistoryData == null) {
            if (!areChartsFadeOut) {
                areChartsFadeOut = true
                cancelChartFadeAnimation()
                var animation1: ObjectAnimator? = null
                if (collapsedChartView.isVisible) {
                    animation1 = alphaObjectAnimator(collapsedChartView, 0f)
                } else if (expandedChartView.isVisible) {
                    animation1 = alphaObjectAnimator(expandedChartView, 0f)
                }
                val animation3 =
                    if (noDataLabel.isVisible) alphaObjectAnimator(noDataLabel, 0f) else null
                animation1?.addUpdateListener { updateAnalyzeButtonAlpha() }
                updateAnalyzeButtonAlpha()
                startChartFadeAnimation(
                    arrayOf(animation1, animation3).filterNotNull()
                ) {
                    if (hasAnalyzeButton && agentHintView.alpha == 0f) {
                        agentHintView.visibility = INVISIBLE
                    }
                    isChangingPeriod = false
                    if (this@TokenChartCell.historyData.isNullOrEmpty()) {
                        progressTaskManager.startTaskIfEmpty({
                            progressView.visibility = VISIBLE
                            progressView.fadeIn()
                        }, 1000)
                        setDataSet()
                    }
                }
            } else {
                setDataSet()
            }
        } else {
            progressTaskManager.cancelWork()
            progressView.fadeOut {
                progressView.visibility = GONE
            }
            val transition = dataTransition()
            setDataSet()
            transition?.let { startDataTransition(it, lineData, gradient) }
            if (areChartsFadeOut) {
                areChartsFadeOut = false
                cancelChartFadeAnimation()
                var animation1: ObjectAnimator? = null
                var animation3: ObjectAnimator? = null
                if (collapsedChartView.isVisible) {
                    collapsedChartView.alpha = 0f
                    animation1 = alphaObjectAnimator(collapsedChartView, 1f)
                } else {
                    collapsedChartView.alpha = 1f
                }
                if (expandedChartView.isVisible) {
                    expandedChartView.alpha = 0f
                    animation1 = alphaObjectAnimator(expandedChartView, 1f)
                } else {
                    expandedChartView.alpha = 1f
                }
                noDataLabel.isVisible = historyData?.isEmpty() == true
                if (noDataLabel.isVisible) animation3 = alphaObjectAnimator(noDataLabel, 1f)
                animation1?.addUpdateListener { updateAnalyzeButtonAlpha() }
                updateAnalyzeButtonAlpha()
                startChartFadeAnimation(
                    arrayOf(animation1, animation3).filterNotNull()
                )
            }
        }
    }

    private fun createChartFill(alpha: Float = 1f) = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(WColor.Tint.color.colorWithAlpha((51 * alpha).roundToInt()), Color.TRANSPARENT)
    ).apply {
        setGradientType(GradientDrawable.LINEAR_GRADIENT)
    }

    private fun createLineData(
        entries: List<Entry>,
        fill: GradientDrawable,
        backfillCount: Int = 0
    ): LineData {
        if (backfillCount == 0) return LineData(createLineDataSet(entries, WColor.Tint.color, fill))
        // The translucent stock line ends on the first token point, so the two lines join without a gap
        val stockEntries = entries.subList(0, min(backfillCount + 1, entries.size))
        val stockDataSet = createLineDataSet(
            stockEntries,
            WColor.Tint.color.colorWithAlpha((255 * BACKFILL_ALPHA).roundToInt()),
            createChartFill(BACKFILL_ALPHA)
        )
        if (backfillCount >= entries.size) return LineData(stockDataSet)
        val tokenDataSet = createLineDataSet(
            entries.subList(backfillCount, entries.size),
            WColor.Tint.color,
            fill
        )
        return LineData(stockDataSet, tokenDataSet)
    }

    private fun createLineDataSet(entries: List<Entry>, color: Int, fill: GradientDrawable) =
        LineDataSet(entries, "").apply {
            lineWidth = 2.0f
            this.color = color
            setDrawCircles(false)
            setDrawValues(false)
            setDrawHorizontalHighlightIndicator(false)
            setDrawVerticalHighlightIndicator(false)
            setDrawFilled(true)
            fillDrawable = fill
            mode = LineDataSet.Mode.CUBIC_BEZIER
        }

    /** The first token price; the backfill covers everything earlier, or the whole series when the token has no history */
    private fun launchTimestamp() =
        historyData?.firstOrNull()?.firstOrNull() ?: Double.POSITIVE_INFINITY

    private fun setChartsData(lineData: LineData) {
        collapsedChartView.data = lineData
        collapsedChartView.invalidate()
        expandedChartView.data = lineData
        expandedChartView.invalidate()
    }

    private fun dataTransition(): TokenChartTransition? {
        val from = displayedHistoryData ?: return null
        val to = historyData ?: return null
        val fromEnd = from.lastOrNull()?.firstOrNull() ?: return null
        val toEnd = to.lastOrNull()?.firstOrNull() ?: return null
        val start = min(from.first()[0], to.first()[0])
        if (toEnd <= fromEnd ||
            annotations?.markers.orEmpty().any { it.time >= start } ||
            backfill != null ||
            areChartsFadeOut ||
            isAnimating ||
            highlight != null ||
            displayedPeriod != activePeriod ||
            !WGlobalStorage.getAreAnimationsActive()
        ) {
            return null
        }
        return TokenChartTransition.create(from, to, expandedChartView.axisLeft.spaceTop)
    }

    private fun startDataTransition(
        transition: TokenChartTransition,
        finalData: LineData,
        fill: GradientDrawable
    ) {
        renderDataTransitionFrame(transition, 0f, fill)
        val animator = SpringAnimation(FloatValueHolder()).apply {
            setStartValue(0f)
            minimumVisibleChange = 0.001f
            spring = SpringForce(1f).apply {
                stiffness = 500f
                dampingRatio = SpringForce.DAMPING_RATIO_NO_BOUNCY
            }
            addUpdateListener { _, value, _ ->
                renderDataTransitionFrame(transition, value, fill)
            }
        }
        dataTransitionAnimator = animator
        dataTransitionFinalData = finalData
        animator.addEndListener { _, _, _, _ ->
            WGlobalStorage.decDoNotSynchronize()
            if (dataTransitionAnimator !== animator) return@addEndListener
            dataTransitionAnimator = null
            dataTransitionFinalData = null
            resetChartWindows()
            setChartsData(finalData)
        }
        WGlobalStorage.incDoNotSynchronize()
        animator.start()
    }

    private fun renderDataTransitionFrame(
        transition: TokenChartTransition,
        fraction: Float,
        fill: GradientDrawable
    ) {
        val window = transition.window(fraction)
        val entries = transition.entries(fraction)
        val lineData = createLineData(entries, fill)
        for (chart in arrayOf(collapsedChartView, expandedChartView)) {
            chart.xAxis.axisMinimum = window.minX.toFloat()
            chart.xAxis.axisMaximum = window.maxX.toFloat()
            chart.axisLeft.axisMinimum = window.minY.toFloat()
            chart.axisLeft.axisMaximum = window.maxY.toFloat()
            chart.data = lineData
            chart.invalidate()
        }
    }

    private fun endDataTransition() {
        val animator = dataTransitionAnimator ?: return
        dataTransitionAnimator = null
        dataTransitionFinalData = null
        animator.cancel()
        resetChartWindows()
    }

    private fun finishDataTransition() {
        val finalData = dataTransitionFinalData
        endDataTransition()
        finalData?.let(::setChartsData)
    }

    private fun resetChartWindows() {
        for (chart in arrayOf(collapsedChartView, expandedChartView)) {
            chart.xAxis.resetAxisMinimum()
            chart.xAxis.resetAxisMaximum()
            chart.axisLeft.resetAxisMinimum()
            chart.axisLeft.resetAxisMaximum()
        }
    }

    fun onDestroy() {
        endDataTransition()
        cancelChartFadeAnimation()
        cancelAnalyzeButtonAnimation()
        onSelectedPeriodChanged = null
        onAnalyze = null
        onHeightChange = null
    }
}
