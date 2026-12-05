package io.mywallet.app_air.uifutures.viewControllers.operations

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import androidx.transition.ChangeBounds
import androidx.transition.Fade
import androidx.transition.TransitionManager
import androidx.transition.TransitionSet
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import kotlin.math.min

/** The In Progress section: a row of cards that keep their views by operation, so a change animates in place */
@SuppressLint("ViewConstructor")
class OperationsCarouselView(
    context: Context,
    private val onTap: (String) -> Unit,
    private val onAction: (String) -> Unit,
    /** Where the host's other cards start, so the cards and title line up with the sections around them */
    private val contentInset: () -> Int = { ViewConstants.HORIZONTAL_PADDINGS.dp }
) : LinearLayout(context),
    WThemedView {
    private val titleLabel = WLabel(context).apply {
        setStyle(16f, WFont.Medium)
        text = LocaleController.getString("In Progress")
    }
    private val cardsView = LinearLayout(context).apply { orientation = HORIZONTAL }
    private val scrollView = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        clipToPadding = false
        addView(cardsView, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
    }
    private val cards = mutableMapOf<String, OperationCardView>()

    init {
        orientation = VERTICAL
        addView(
            titleLabel,
            LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                bottomMargin = 8.dp
            }
        )
        addView(scrollView, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        updateTheme()
    }

    fun configure(operations: List<OperationDisplayData>) {
        val ids = operations.map { it.id }
        val isStructureChanged =
            ids != cardsView.children().mapNotNull { (it as? OperationCardView)?.operationId }
        // A card that goes fades out quickly, before the others slide over the room it leaves, since its fading
        // copy is drawn above them
        if (isStructureChanged && isAttachedToWindow && isOperationMotionAllowed) {
            TransitionManager.beginDelayedTransition(
                cardsView,
                TransitionSet()
                    .addTransition(Fade(Fade.OUT).setDuration(LEAVE_MS))
                    .addTransition(
                        ChangeBounds().setStartDelay(MOVE_DELAY_MS).setDuration(MOVE_MS)
                            .setInterpolator(SpringInterpolator(0.85))
                    )
                    .addTransition(
                        Fade(Fade.IN).setStartDelay(MOVE_DELAY_MS).setDuration(ENTER_MS)
                    )
            )
        }
        for (id in cards.keys - ids.toSet()) {
            cards.remove(id)?.let { cardsView.removeView(it) }
        }
        val width = cardWidth()
        operations.forEachIndexed { index, data ->
            val card = cards.getOrPut(data.id) { OperationCardView(context, onTap, onAction) }
            card.configure(data)
            val params = LayoutParams(width, OperationCardView.HEIGHT.dp).apply {
                marginStart = if (index == 0) 0 else SPACING.dp
            }
            if (card.parent == null) {
                cardsView.addView(card, index, params)
            } else {
                if (cardsView.indexOfChild(card) != index) {
                    cardsView.removeView(card)
                    cardsView.addView(card, index, params)
                } else {
                    card.layoutParams = params
                }
            }
        }
    }

    // A second card peeks in from the edge
    private fun cardWidth(container: Int = width): Int {
        val available = container.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
        return min(available - PEEK.dp, MAXIMUM_CARD_WIDTH.dp)
    }

    // Sized while measured: a resize from onSizeChanged lands inside a layout pass, which drops it,
    // so a carousel that is briefly narrow (as on tablets) kept its cards narrow
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val inset = contentInset()
        if (scrollView.paddingStart != inset) scrollView.setPaddingRelative(inset, 0, inset, 0)
        val titleStart = inset + TITLE_INSET.dp
        if (titleLabel.paddingStart !=
            titleStart
        ) {
            titleLabel.setPaddingRelative(titleStart, 0, 0, 0)
        }
        val width = cardWidth(MeasureSpec.getSize(widthMeasureSpec))
        cards.values.forEach { card ->
            val params = card.layoutParams as LayoutParams
            if (params.width != width) params.width = width
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    override fun updateTheme() {
        titleLabel.setTextColor(WColor.PrimaryText.color)
        cards.values.forEach { it.updateTheme() }
    }

    private fun LinearLayout.children() = (0 until childCount).map { getChildAt(it) }

    private companion object {
        const val TITLE_INSET = 16
        const val SPACING = 10
        const val PEEK = 88
        const val MAXIMUM_CARD_WIDTH = 280
        const val LEAVE_MS = 150L
        const val MOVE_DELAY_MS = 60L
        const val MOVE_MS = 400L
        const val ENTER_MS = 250L
    }
}
