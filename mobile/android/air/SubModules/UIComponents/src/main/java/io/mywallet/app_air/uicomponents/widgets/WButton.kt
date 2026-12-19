package io.mywallet.app_air.uicomponents.widgets

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.drawable.Drawable
import android.text.Layout
import android.text.Spanned
import android.text.SpannedString
import android.text.StaticLayout
import android.text.TextPaint
import android.util.TypedValue
import android.view.View
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.drawable.RoundProgressDrawable
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.exactly
import io.mywallet.app_air.uicomponents.extensions.getCenterAlignBaseline
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.ceilToInt
import kotlin.math.min
import kotlin.math.roundToInt
import me.vkryl.android.AnimatorUtils
import me.vkryl.android.animator.ListAnimator.Measurable
import me.vkryl.android.animator.ReplaceAnimator
import me.vkryl.core.alphaColor
import me.vkryl.core.equalsTo
import me.vkryl.core.fromTo
import me.vkryl.core.fromToArgb

class WButton(context: Context) :
    View(context),
    WThemedView {
    private val ripple = WRippleDrawable.create(120f.dp)
    private val progressDrawable = RoundProgressDrawable()
    var buttonHeight = 50.dp
    var clickableError = false

    private val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = WFont.Medium.typeface
        textSize = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_SP,
            16f,
            context.resources.displayMetrics
        )
    }

    fun measureText(txt: String): Float = textPaint.measureText(txt)

    /**
     * The text's size in px. A text set next takes it, and the text it replaces keeps its own size; otherwise the shown
     * text takes it as it is next drawn.
     */
    var textSize: Float
        get() = textPaint.textSize
        set(value) {
            if (textPaint.textSize == value) return
            textPaint.textSize = value
            isShownTextSizeStale = true
            invalidate()
        }

    // Deferred to the draw, so a text set right after the size does not lay the outgoing text out at the new size
    private var isShownTextSizeStale = false

    private fun applyTextSize() {
        if (!isShownTextSizeStale) return
        isShownTextSizeStale = false
        val item = animator.singleton()?.item ?: return
        if (item.layout.paint.textSize == textPaint.textSize) return
        val layout = StaticLayout(
            item.text,
            TextPaint(textPaint),
            Layout.getDesiredWidth(item.text, textPaint).ceilToInt(),
            Layout.Alignment.ALIGN_NORMAL,
            1f,
            0f,
            false
        )
        animator.replace(Item(item.maxWidth, item.text, layout), false)
    }

    /** The paint of the text, for an [labelOverlay] that draws the text itself; never change it */
    val labelPaint: TextPaint
        get() = textPaint

    /** Where the text's baseline lies, for an [labelOverlay] that draws the text itself */
    val labelBaseline: Float
        get() = textPaint.fontMetrics.getCenterAlignBaseline(measuredHeight / 2f)

    /** Digits of one width, for a text that counts, so it keeps its width as its digits change */
    var hasTabularDigits = false
        set(value) {
            if (field == value) return
            field = value
            textPaint.fontFeatureSettings = if (value) "tnum" else null
            requestLayout()
            invalidate()
        }

    sealed class Type {

        data object Primary : Type()
        data object Destructive : Type()
        data class Secondary(
            val backgroundBaseColor: WColor? = null,
            val textColor: WColor? = null
        ) : Type()

        companion object {
            val PRIMARY: Type = Primary
            val DESTRUCTIVE: Type = Destructive
            val SECONDARY: Type = Secondary()
            val SECONDARY_WITH_BACKGROUND: Type =
                Secondary(backgroundBaseColor = WColor.SecondaryBackground)
            val SECONDARY_NEUTRAL: Type = Secondary(textColor = WColor.SecondaryText)
        }
    }

    data class Item(val maxWidth: Int, val text: CharSequence, val layout: StaticLayout) :
        Measurable {
        override fun getWidth(): Int = layout.width

        override fun getHeight(): Int = 0
    }

    var type = Type.PRIMARY
        set(value) {
            field = value
            updateColors()
        }

    var customTint: Int? = null
        set(value) {
            field = value
            updateColors()
        }

    var customTextColor: Int? = null
        set(value) {
            field = value
            updateColors()
        }

    private val animator = ReplaceAnimator<Item>(
        { invalidate() },
        AnimatorUtils.DECELERATE_INTERPOLATOR,
        AnimationConstants.VERY_QUICK_ANIMATION
    )

    private var isLoadingAnimator = me.vkryl.android.animatorx.BoolAnimator(
        AnimationConstants.VERY_VERY_QUICK_ANIMATION,
        AnimatorUtils.DECELERATE_INTERPOLATOR,
        initialValue = false
    ) { _, _, _, _ ->
        updateColors()
    }

    private var isErrorAnimator = me.vkryl.android.animatorx.BoolAnimator(
        AnimationConstants.VERY_VERY_QUICK_ANIMATION,
        AnimatorUtils.DECELERATE_INTERPOLATOR,
        initialValue = false
    ) { _, _, _, _ ->
        updateColors()
    }

    private var isEnabledAnimator = me.vkryl.android.animatorx.BoolAnimator(
        AnimationConstants.VERY_VERY_QUICK_ANIMATION,
        AnimatorUtils.DECELERATE_INTERPOLATOR,
        initialValue = true
    ) { _, _, _, _ ->
        updateColors()
    }

    constructor(context: Context, type: Type) : this(context) {
        this.type = type
    }

    init {
        background = ripple
        progressDrawable.callback = this
        updateTheme()
        if (id == NO_ID) {
            id = generateViewId()
        }
    }

    var isLoading: Boolean
        get() = isLoadingAnimator.value
        set(value) {
            setLoading(value, true)
        }

    var isError: Boolean
        get() = isErrorAnimator.value
        set(value) {
            setError(value, true)
        }

    fun setLoading(loading: Boolean, isAnimated: Boolean = true) {
        isLoadingAnimator.changeValue(loading, isAnimated && isAttachedToWindow)
        checkEnabled()
    }

    fun setError(error: Boolean, isAnimated: Boolean = true) {
        isErrorAnimator.changeValue(error, isAnimated && isAttachedToWindow)
        checkEnabled()
    }

    override fun setEnabled(enabled: Boolean) {
        setEnabled(enabled, true)
    }

    fun setEnabled(enabled: Boolean, isAnimated: Boolean = true) {
        isEnabledAnimator.changeValue(enabled, isAnimated && isAttachedToWindow)
        checkEnabled()
    }

    private fun checkEnabled() {
        super.setEnabled(
            isEnabledAnimator.value && !isLoadingAnimator.value &&
                (!isErrorAnimator.value || clickableError)
        )
    }

    /** Drawn over the text, at the button's size */
    var labelOverlay: Drawable? = null
        set(value) {
            if (field === value) return
            field?.callback = null
            field = value
            value?.callback = this
            invalidate()
        }

    /** While false, the button draws no text: an [labelOverlay] draws it instead */
    var isLabelDrawn = true
        set(value) {
            if (field == value) return
            field = value
            invalidate()
        }

    /**
     * Changes the text by a crossfade in place; where the old and the new text are of one width, the characters they
     * share stay still
     */
    var shouldCrossfadeText = false

    // Adds the fading texts' pixels, so a pixel both texts share keeps its exact color through the crossfade
    private val crossfadePaint = Paint().apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.ADD)
    }

    override fun verifyDrawable(who: Drawable): Boolean {
        if (who == progressDrawable && isLoadingAnimator.floatValue > 0) {
            return true
        }
        if (who === labelOverlay) {
            return true
        }

        return super.verifyDrawable(who)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)

        val scale = 1f - isLoadingAnimator.floatValue
        val needProgress = isLoadingAnimator.floatValue > 0

        if (needProgress) {
            canvas.save()
            canvas.scale(scale, scale, measuredWidth / 2f, measuredHeight / 2f)
        }

        applyTextSize()
        val baselineY = textPaint.fontMetrics.getCenterAlignBaseline(measuredHeight / 2f)
        if (isLabelDrawn && shouldCrossfadeText) {
            drawCrossfadedText(canvas, scale)
        } else if (isLabelDrawn) {
            animator.forEach {
                var offset = 14.dp * (1f - it.visibility)
                if (it.isAffectingList) {
                    offset *= -1
                }

                val x = (measuredWidth - it.item.width) / 2f
                val y = baselineY + offset - it.item.layout.getLineBaseline(0)

                val alpha = (scale * it.visibility * 255).roundToInt()
                canvas.saveLayerAlpha(
                    0f,
                    0f,
                    measuredWidth.toFloat(),
                    measuredHeight.toFloat(),
                    alpha
                )

                val s = fromTo(0.8f, 1f, it.visibility)
                canvas.scale(s, s, measuredWidth / 2f, measuredHeight / 2f)

                canvas.translate(x, y)
                it.item.layout.paint.color = textPaint.color
                it.item.layout.draw(canvas)

                canvas.restore()
            }
        }

        labelOverlay?.let {
            it.setBounds(0, 0, measuredWidth, measuredHeight)
            it.draw(canvas)
        }

        if (needProgress) {
            canvas.restore()

            canvas.save()
            canvas.scale(1f - scale, 1f - scale, measuredWidth / 2f, measuredHeight / 2f)
            progressDrawable.draw(canvas)
            canvas.restore()
        }
    }

    private fun drawCrossfadedText(canvas: Canvas, alpha: Float) {
        val settled = animator.singleOrNull()?.takeIf { it.visibility == 1f }
        if (settled != null) {
            if (alpha < 1f) {
                canvas.saveLayerAlpha(
                    0f,
                    0f,
                    measuredWidth.toFloat(),
                    measuredHeight.toFloat(),
                    (alpha * 255).roundToInt()
                )
            } else {
                canvas.save()
            }
            drawCenteredText(canvas, settled.item)
            canvas.restore()
            return
        }
        val width = measuredWidth.toFloat()
        val height = measuredHeight.toFloat()
        canvas.saveLayerAlpha(0f, 0f, width, height, (alpha * 255).roundToInt())
        animator.forEach {
            crossfadePaint.alpha = (it.visibility * 255).roundToInt()
            canvas.saveLayer(0f, 0f, width, height, crossfadePaint)
            drawCenteredText(canvas, it.item)
            canvas.restore()
        }
        canvas.restore()
    }

    private val itemFontMetrics = Paint.FontMetrics()

    // Centred by its own paint, as the outgoing and the incoming text may differ in size
    private fun drawCenteredText(canvas: Canvas, item: Item) {
        item.layout.paint.getFontMetrics(itemFontMetrics)
        val baselineY = itemFontMetrics.getCenterAlignBaseline(measuredHeight / 2f)
        canvas.translate(
            (measuredWidth - item.width) / 2f,
            baselineY - item.layout.getLineBaseline(0)
        )
        item.layout.paint.color = textPaint.color
        item.layout.draw(canvas)
    }

    var text: CharSequence?
        set(value) {
            setText(value ?: "", true)
        }
        get() = animator.singleton()?.item?.text

    fun setText(text: CharSequence, isAnimated: Boolean = true) {
        // A copy, so editing the caller's builder still counts as a change
        val snapshot = if (text is Spanned) SpannedString(text) else text.toString()
        if (animator.singleton()?.item?.text?.equalsTo(snapshot) == true) {
            return
        }

        val maxWidth = measuredWidth - paddingLeft - paddingRight
        val staticLayout = StaticLayout.Builder.obtain(
            snapshot,
            0,
            snapshot.length,
            textPaint,
            Int.MAX_VALUE
        ).build()

        val textWidth = 0.until(staticLayout.lineCount).maxOf { i ->
            staticLayout.getLineWidth(i)
        }
        // Its own copy of the paint, so a later size or feature change does not reach it through a crossfade
        val layout = StaticLayout(
            snapshot,
            TextPaint(textPaint),
            (textWidth).ceilToInt(),
            Layout.Alignment.ALIGN_NORMAL,
            1f,
            0f,
            false
        )

        contentDescription = snapshot
        isShownTextSizeStale = false
        animator.replace(
            Item(maxWidth, text = snapshot, layout),
            isAnimated && !animator.isEmpty && isAttachedToWindow &&
                isLoadingAnimator.floatValue != 1f
        )
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(widthMeasureSpec, buttonHeight.exactly)

        val s = progressDrawable.minimumWidth
        val x = (measuredWidth - s) / 2
        val y = (measuredHeight - s) / 2
        progressDrawable.setBounds(x, y, x + s, y + s)

        rebuild()
    }

    override fun setPadding(left: Int, top: Int, right: Int, bottom: Int) {
        super.setPadding(left, top, right, bottom)
        rebuild()
    }

    private fun rebuild() {
        val oldItem = animator.singleton()?.item ?: return
        val maxWidth = measuredWidth - paddingLeft - paddingRight
        if (oldItem.maxWidth == maxWidth) {
            return
        }

        val paint = oldItem.layout.paint
        val textWidth = min(Layout.getDesiredWidth(oldItem.text, paint).ceilToInt(), maxWidth)
        if (oldItem.width == textWidth) {
            return
        }

        val layout = StaticLayout(
            oldItem.text,
            paint,
            textWidth,
            Layout.Alignment.ALIGN_NORMAL,
            1f,
            0f,
            false
        )

        animator.replace(Item(maxWidth, text = oldItem.text, layout), false)
    }

    override fun updateTheme() {
        updateColors()
    }

    override val isTinted = true
    private fun updateColors() {
        val tint = if (type == Type.DESTRUCTIVE) {
            WColor.Error.color
        } else {
            customTint ?: WColor.Tint.color
        }
        val tintColor = fromToArgb(
            alphaColor(
                0.5f,
                tint
            ),
            tint,
            isEnabledAnimator.floatValue
        )
        val type = type

        val errorBackgroundColor = when (type) {
            is Type.Primary, Type.Destructive -> fromToArgb(
                WColor.Error.color,
                WColor.Background.color,
                if (isEnabledAnimator.value && clickableError) 0f else 0.5f
            )

            is Type.Secondary -> type.backgroundBaseColor?.let { base ->
                val errorBlend = fromToArgb(WColor.Error.color, WColor.Background.color, 0.5f)
                fromToArgb(base.color, errorBlend, 0.1f)
            } ?: 0
        }

        val errorTextColor = when (type) {
            is Type.Primary, Type.Destructive -> WColor.TextOnTint.color
            is Type.Secondary -> 0
        }

        val backgroundColor = fromToArgb(
            when (type) {
                is Type.Primary, Type.Destructive -> tintColor

                is Type.Secondary -> type.backgroundBaseColor?.let { base ->
                    fromToArgb(base.color, tintColor, 0.1f)
                } ?: 0
            },
            errorBackgroundColor,
            isErrorAnimator.floatValue
        )

        val textColor = fromToArgb(
            when (type) {
                is Type.Primary, Type.Destructive -> {
                    val onTint = customTextColor ?: WColor.TextOnTint.color
                    fromToArgb(
                        alphaColor(0.65f, onTint),
                        onTint,
                        isEnabledAnimator.floatValue
                    )
                }

                is Type.Secondary -> type.textColor?.color?.let {
                    fromToArgb(alphaColor(0.5f, it), it, isEnabledAnimator.floatValue)
                } ?: tintColor
            },
            errorTextColor,
            isErrorAnimator.floatValue
        )

        val rippleColor = when (type) {
            is Type.Primary, Type.Destructive -> WColor.backgroundRippleColor

            is Type.Secondary ->
                if (type.textColor != null) WColor.backgroundRippleColor else WColor.tintRippleColor
        }

        ripple.rippleColor = rippleColor
        ripple.backgroundColor = backgroundColor
        textPaint.color = textColor
        progressDrawable.color = textColor

        invalidate()
    }
}
