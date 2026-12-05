package io.mywallet.app_air.uicomponents.viewControllers

import android.content.Context
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import androidx.constraintlayout.widget.ConstraintLayout
import androidx.core.view.doOnNextLayout
import androidx.core.view.isGone
import androidx.core.widget.NestedScrollView
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WFrameLayout
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.requireDrawableCompat

/**
 * An activity's details in a bottom sheet that opens half way, as the transaction screen shows them: a card on top,
 * a row of actions led by Details, which expands the sheet, and the details under them, which fade in as it expands.
 * A centered window or a short wide one opens expanded, without Details.
 */
abstract class ActivityDetailsVC(context: Context) : WViewController(context) {
    override val isSwipeBackAllowed = false

    /** The card's content, shown however far the sheet is open */
    protected abstract val headerView: View

    /** What Details reveals */
    protected abstract val detailsView: View

    /** The actions after Details */
    protected open fun actions(): List<HeaderActionsView.Item> = emptyList()

    protected open fun onAction(identifier: HeaderActionsView.Identifier) {}

    private val isDetailsExpandedByDefault: Boolean
        get() = navigationController?.isCenteredWindow == true ||
            navigationController?.isShortWideWindow == true

    private val effectiveExpandProgress: Float
        get() = if (isDetailsExpandedByDefault) 1f else (modalExpandProgress ?: 0f)

    // Draws the card, so the container's padding insets it as the sheet expands
    private val headerCardView: WFrameLayout by lazy {
        WFrameLayout(context).apply {
            addView(headerView, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
    }
    private val headerViewContainer: WFrameLayout by lazy {
        WFrameLayout(context).apply {
            addView(headerCardView, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        }
    }

    private fun generateActions(): List<HeaderActionsView.Item> = listOfNotNull(
        if (!isDetailsExpandedByDefault) {
            HeaderActionsView.Item(
                HeaderActionsView.Identifier.DETAILS,
                context.requireDrawableCompat(R.drawable.ic_act_details_outline),
                LocaleController.getString("Details")
            )
        } else {
            null
        }
    ) + actions()

    private val actionsView: HeaderActionsView by lazy {
        HeaderActionsView(context, generateActions()) { identifier ->
            if (identifier == HeaderActionsView.Identifier.DETAILS) {
                toggleModalState()
            } else {
                onAction(identifier)
            }
        }
    }

    private val innerContentView: WView by lazy {
        if (detailsView.id == View.NO_ID) detailsView.id = View.generateViewId()
        WView(context).apply {
            addView(headerViewContainer, ConstraintLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
            addView(
                actionsView,
                ConstraintLayout.LayoutParams(MATCH_PARENT, HeaderActionsView.HEIGHT.dp)
            )
            addView(detailsView, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
            setConstraints {
                toTop(headerViewContainer)
                toCenterX(headerViewContainer)
                topToBottom(actionsView, headerViewContainer, ViewConstants.GAP.toFloat())
                topToBottom(detailsView, actionsView, ViewConstants.GAP.toFloat())
                toCenterX(detailsView, ViewConstants.HORIZONTAL_PADDINGS.toFloat())
                toBottomPx(detailsView, navigationController?.getSystemBars()?.bottom ?: 0)
                setVerticalBias(detailsView.id, 0f)
            }
        }
    }

    private val scrollingContentView: WView by lazy {
        WView(context).apply {
            addView(innerContentView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }.also(::layoutScrollingContent)
    }

    private fun layoutScrollingContent(scrollingContentView: WView) {
        val topInset = navigationBar?.calculatedMinHeight ?: WNavigationBar.DEFAULT_HEIGHT.dp
        scrollingContentView.setConstraints {
            toTopPx(innerContentView, topInset)
            constrainMinHeight(innerContentView.id, (window?.windowView?.height ?: 0) - topInset)
        }
    }

    private val scrollView: NestedScrollView by lazy {
        NestedScrollView(context).apply {
            id = View.generateViewId()
            addView(scrollingContentView, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
    }

    override fun setupViews() {
        super.setupViews()

        setupNavBar(true, showsCollapsedSheetHeader = true)
        navigationBar?.addCloseButton()

        actionsView.setPadding(0, 0, 0, 16.dp)
        actionsView.isGone = actionsView.tabs.isEmpty()

        view.addView(scrollView, ConstraintLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.setConstraints {
            allEdges(scrollView)
        }

        updateTheme()
        applyExpandPresentation()
    }

    private var appliedDetailsExpandedByDefault: Boolean? = null
    override fun insetsUpdated() {
        super.insetsUpdated()
        innerContentView.setConstraints {
            toBottomPx(detailsView, navigationController?.getSystemBars()?.bottom ?: 0)
            toStartPx(detailsView, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarStartInset)
            toEndPx(detailsView, ViewConstants.HORIZONTAL_PADDINGS.dp + systemBarEndInset)
        }
        layoutScrollingContent(scrollingContentView)
        if (appliedDetailsExpandedByDefault != isDetailsExpandedByDefault) {
            appliedDetailsExpandedByDefault = isDetailsExpandedByDefault
            actionsView.resetTabs(generateActions())
            actionsView.isGone = actionsView.tabs.isEmpty()
        }
        applyExpandPresentation()
    }

    override fun updateTheme() {
        super.updateTheme()
        updateBackground()
    }

    /** Half open, the sheet shows the card and the actions; call this once the card's height changes */
    protected fun headerHeightChanged() {
        if (!isViewConfigured) return
        view.doOnNextLayout { navigationController?.updateHalfExpandedRatio() }
    }

    private fun updateBackground() {
        val expandProgress = 10f / 3f * ((effectiveExpandProgress - 0.7f).coerceIn(0f, 1f))
        val halfExpandedRadius =
            if (ViewConstants.BLOCK_RADIUS == 0f) 24f.dp else ViewConstants.BLOCK_RADIUS.dp
        val currentRadius = (1 - expandProgress) * halfExpandedRadius
        view.setBackgroundColor(WColor.SecondaryBackground.color, currentRadius, 0f)
        if (ViewConstants.BLOCK_RADIUS == 0f) {
            headerCardView.setBackgroundColor(WColor.Background.color, currentRadius, 0f)
        } else {
            headerCardView.setBackgroundColor(
                WColor.Background.color,
                ViewConstants.BLOCK_RADIUS.dp
            )
        }
    }

    override fun getModalHalfExpandedHeight(): Int =
        (navigationBar?.collapsedHeaderHeight ?: innerContentView.top) + actionsView.bottom + 36.dp

    override fun onModalSlide(expandOffset: Int, expandProgress: Float) {
        val previousHeaderHeight = navigationBar?.calculatedMinHeight
        super.onModalSlide(expandOffset, expandProgress)
        if (previousHeaderHeight != navigationBar?.calculatedMinHeight) {
            layoutScrollingContent(scrollingContentView)
        }
        applyExpandPresentation()
    }

    private fun applyExpandPresentation() {
        val progress = effectiveExpandProgress
        updateBackground()
        detailsView.alpha = progress
        val padding = ViewConstants.HORIZONTAL_PADDINGS.dp
        headerViewContainer.setPaddingRelative(
            padding + systemBarStartInset,
            0,
            padding + systemBarEndInset,
            0
        )
        if (isDetailsExpandedByDefault) {
            navigationBar?.expansionValue = 1f
            view.translationY = 0f
            scrollingContentView.translationY = 0f
        }
        topReversedCornerView?.translationZ = navigationBar?.translationZ ?: 0f
    }
}
