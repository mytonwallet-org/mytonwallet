package io.mywallet.app_air.uifutures.viewControllers.futures.cells

import android.annotation.SuppressLint
import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresErrorText
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOrderFeedback
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.futuresOperationMessage
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.futuresOperationTitle
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.hasOrderFeedback
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.isFeedbackFailure
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.PERPS_OPERATION_RUNNING

/** Opens the status of an order that blocks new ones. */
@SuppressLint("ViewConstructor")
class FuturesOperationStatusCell(context: Context, private val onSelect: () -> Unit) :
    WCell(context, RecyclerView.LayoutParams(MATCH_PARENT, WRAP_CONTENT)),
    WThemedView {

    private val titleLabel = WLabel(context).apply {
        setStyle(16f, WFont.Medium)
    }

    private val messageLabel = WLabel(context).apply {
        setStyle(14f)
    }

    private val cardView = WView(context).apply {
        addView(titleLabel, LayoutParams(0, WRAP_CONTENT))
        addView(messageLabel, LayoutParams(0, WRAP_CONTENT))
        setConstraints {
            toTop(titleLabel, 14f)
            toCenterX(titleLabel, 20f)
            topToBottom(messageLabel, titleLabel, 4f)
            toCenterX(messageLabel, 20f)
            toBottom(messageLabel, 14f)
        }
        setOnClickListener { onSelect() }
    }

    init {
        addView(cardView, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        setConstraints {
            allEdges(cardView)
        }
        updateTheme()
    }

    fun configure(operation: MApiPerpsOperation) {
        setCardPadding(ViewConstants.GAP.dp)
        val stage = when {
            operation.isFeedbackFailure -> FuturesOrderFeedback.Stage.FAILURE

            operation.hasOrderFeedback && operation.state == PERPS_OPERATION_RUNNING &&
                operation.stage == "trade" -> FuturesOrderFeedback.Stage.PROGRESS

            else -> null
        }
        titleLabel.text = stage?.let { FuturesOrderFeedback.label(operation, it) }
            ?: futuresOperationTitle(operation)
        messageLabel.text = if (operation.isFeedbackFailure) {
            futuresErrorText(operation.error.orEmpty())
        } else {
            futuresOperationMessage(operation)
        }
        updateTheme()
    }

    override fun updateTheme() {
        cardView.setPositionsCardBackground(isFirst = true, isLast = true)
        titleLabel.setTextColor(WColor.PrimaryText.color)
        messageLabel.setTextColor(WColor.SecondaryText.color)
    }
}
