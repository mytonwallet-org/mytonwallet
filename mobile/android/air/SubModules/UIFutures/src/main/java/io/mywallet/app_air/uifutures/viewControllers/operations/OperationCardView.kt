package io.mywallet.app_air.uifutures.viewControllers.operations

import android.annotation.SuppressLint
import android.content.Context
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import io.mywallet.app_air.uicomponents.drawable.WRippleDrawable
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.image.Content
import io.mywallet.app_air.uicomponents.image.WCustomImageView
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

/** A small card that follows one long operation, as the In Progress sections show it */
@SuppressLint("ViewConstructor")
class OperationCardView(
    context: Context,
    private val onTap: (String) -> Unit,
    private val onAction: (String) -> Unit
) : WView(context),
    WThemedView {
    private var data: OperationDisplayData? = null

    /** The operation the card follows */
    val operationId: String?
        get() = data?.id

    private val ripple = WRippleDrawable.create(CORNER_RADIUS.dp.toFloat())
    private val imageView = WCustomImageView(context)
    private val titleLabel = WLabel(context).apply {
        setStyle(15f, WFont.Medium)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
    }
    private val subtitleLabel = WLabel(context).apply {
        setStyle(13f)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
    }
    private val statusLabel = WLabel(context).apply {
        setStyle(13f)
        setSingleLine()
        ellipsize = TextUtils.TruncateAt.END
    }
    private val statusView = OperationStatusView(context, 20).apply { id = generateViewId() }
    private val actionRipple = WRippleDrawable.create(13f.dp)
    private val actionButton = WLabel(context).apply {
        setStyle(13f, WFont.Medium)
        setSingleLine()
        gravity = Gravity.CENTER
        setPadding(11.dp, 0, 11.dp, 0)
        background = actionRipple
        setOnClickListener { data?.id?.let(onAction) }
    }

    init {
        background = ripple
        addView(imageView, LayoutParams(36.dp, 36.dp))
        addView(titleLabel, LayoutParams(0, WRAP_CONTENT))
        addView(subtitleLabel, LayoutParams(0, WRAP_CONTENT))
        addView(statusView, LayoutParams(20.dp, 20.dp))
        addView(statusLabel, LayoutParams(0, WRAP_CONTENT))
        addView(actionButton, LayoutParams(WRAP_CONTENT, 26.dp))
        setConstraints {
            toTop(imageView, 14f)
            toStart(imageView, 14f)
            topToTop(titleLabel, imageView, -1f)
            startToEnd(titleLabel, imageView, 10f)
            endToStart(titleLabel, statusView, 8f)
            topToBottom(subtitleLabel, titleLabel, 1f)
            startToStart(subtitleLabel, titleLabel)
            toEnd(subtitleLabel, 14f)
            centerYToCenterY(statusView, titleLabel)
            toEnd(statusView, 14f)
            toStart(statusLabel, 14f)
            centerYToCenterY(statusLabel, actionButton)
            endToStart(statusLabel, actionButton, 8f)
            toEnd(actionButton, 12f)
            toBottom(actionButton, 10f)
        }
        setOnClickListener { data?.id?.let(onTap) }
    }

    /** A card that still follows the same operation animates its change, as on iOS */
    fun configure(data: OperationDisplayData) {
        val previous = this.data
        if (data == previous) return
        this.data = data
        val isAnimated = previous?.id == data.id && isAttachedToWindow && isLaidOut &&
            isOperationMotionAllowed
        if (previous?.image != data.image) {
            data.image?.let { imageView.set(Content.ofUrl(it, true)) } ?: imageView.clear()
        }
        for ((label, text) in listOf(
            titleLabel to data.title,
            subtitleLabel to data.subtitle,
            statusLabel to data.status
        )) {
            if (isAnimated) crossFadeText(this, label, text) else label.text = text
        }
        statusView.configure(data.phase, data.progress, isAnimated)
        data.actionTitle?.let { actionButton.text = it }
        val isActionChanged = previous?.actionTitle != data.actionTitle
        showAction(data.actionTitle != null, isAnimated && isActionChanged)
        contentDescription = listOf(data.title, data.subtitle, data.status).joinToString(", ")
        updateTheme()
    }

    // The button grows in from 80% as it fades in, and shrinks away the same way
    private fun showAction(isShown: Boolean, animated: Boolean) {
        actionButton.isClickable = isShown
        val scale = if (isShown) 1f else 0.8f
        val alpha = if (isShown) 1f else 0f
        actionButton.animate().cancel()
        if (!animated) {
            actionButton.scaleX = scale
            actionButton.scaleY = scale
            actionButton.alpha = alpha
            actionButton.visibility = if (isShown) View.VISIBLE else View.INVISIBLE
            return
        }
        actionButton.visibility = View.VISIBLE
        actionButton.animate().scaleX(scale).scaleY(scale).alpha(alpha)
            .setInterpolator(SpringInterpolator(0.7)).setDuration(ACTION_MS)
            .withEndAction { if (!isShown) actionButton.visibility = View.INVISIBLE }
            .start()
    }

    override fun updateTheme() {
        ripple.backgroundColor = WColor.Background.color
        ripple.rippleColor = WColor.BackgroundRipple.color
        titleLabel.setTextColor(WColor.PrimaryText.color)
        subtitleLabel.setTextColor(WColor.SecondaryText.color)
        val phase = data?.phase
        statusLabel.setTextColor(
            when (phase) {
                OperationDisplayData.Phase.NEEDS_ACTION -> WColor.Tint.color
                OperationDisplayData.Phase.COMPLETED -> WColor.Green.color
                OperationDisplayData.Phase.FAILED -> WColor.Error.color
                else -> WColor.SecondaryText.color
            }
        )
        val isFinish = phase == OperationDisplayData.Phase.NEEDS_ACTION
        actionRipple.backgroundColor =
            if (isFinish) WColor.Tint.color else WColor.GroupedBackground.color
        actionRipple.rippleColor = WColor.BackgroundRipple.color
        actionButton.setTextColor(
            if (isFinish) WColor.TextOnTint.color else WColor.PrimaryText.color
        )
        statusView.updateColors()
    }

    companion object {
        const val HEIGHT = 92
        const val CORNER_RADIUS = 22
        private const val ACTION_MS = 350L
    }
}
