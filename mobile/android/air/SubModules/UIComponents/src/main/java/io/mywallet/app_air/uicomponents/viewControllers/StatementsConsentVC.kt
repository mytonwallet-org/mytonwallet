package io.mywallet.app_air.uicomponents.viewControllers

import android.content.Context
import android.graphics.Color
import android.text.method.LinkMovementMethod
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.CheckboxItemView
import io.mywallet.app_air.uicomponents.commonViews.ConsentSheetContentView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.setBackgroundColor
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color

/**
 * A sheet of statements that the user ticks, every one of them, before Continue. [onAccept] runs on Continue and
 * records the consent, then [onAccepted] runs once the sheet is gone. Closing it any other way records nothing and
 * runs [onCancel], and the next sheet starts with every statement unticked.
 */
class StatementsConsentVC(
    context: Context,
    title: String,
    description: Description,
    statements: List<String>,
    private val onAccept: () -> Unit,
    private val onAccepted: () -> Unit,
    private val onCancel: () -> Unit = {}
) : WViewController(context) {
    /** The text above the statements, whose links open, after an optional [iconRes] tinted in [iconColor] */
    class Description(
        val text: CharSequence,
        val iconRes: Int? = null,
        val iconColor: WColor = WColor.Orange
    )

    @Suppress("PropertyName")
    override val TAG = "StatementsConsent"
    override val shouldDisplayTopBar = false
    override val wrapsContentInCenteredWindow = true

    private var isAccepted = false

    init {
        this.title = title
    }

    private val consentView = ConsentView(context, description, statements) {
        val window = window ?: return@ConsentView
        if (window.topViewController !== this || navigationController?.isDismissed != false) {
            return@ConsentView
        }
        isAccepted = true
        onAccept()
        window.dismissLastNav(onCompletion = onAccepted)
    }

    override fun setupViews() {
        super.setupViews()
        setupNavBar(true)
        setNavTitle(title.orEmpty())
        navigationBar?.addCloseButton()
        view.addView(consentView, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        view.setConstraints {
            navigationBar?.let { topToBottom(consentView, it) } ?: toTop(consentView)
            toCenterX(consentView)
            toBottom(consentView)
        }
        updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bars = navigationController?.getSystemBars()
        consentView.setBottomInset(bars?.bottom ?: 0)
        consentView.maxContentHeight = (
            (window?.windowView?.height ?: 0) - (bars?.top ?: 0) - 20.dp -
                WNavigationBar.DEFAULT_HEIGHT.dp
            ).coerceAtLeast(0)
        view.setConstraints {
            toStartPx(consentView, systemBarStartInset)
            toEndPx(consentView, systemBarEndInset)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!isAccepted) onCancel()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color, ViewConstants.BLOCK_RADIUS.dp, 0f)
        consentView.updateTheme()
    }

    private class ConsentView(
        context: Context,
        private val description: Description,
        statements: List<String>,
        onContinue: () -> Unit
    ) : ConsentSheetContentView(context) {
        private val icon = description.iconRes?.let { iconRes ->
            ImageView(context).apply {
                setImageResource(iconRes)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
        }
        private val descriptionLabel = WLabel(context).apply {
            setStyle(16f)
            setLineHeight(22f)
            text = description.text
            movementMethod = LinkMovementMethod.getInstance()
            highlightColor = Color.TRANSPARENT
        }
        private val descriptionRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            icon?.let { addView(it, LayoutParams(28.dp, 28.dp)) }
            addView(
                descriptionLabel,
                LayoutParams(0, WRAP_CONTENT, 1f).apply {
                    if (icon != null) marginStart = 14.dp
                }
            )
        }
        private val checkboxes = statements.map { text ->
            CheckboxItemView(context, isEnabledInitially = true).apply {
                setText(text)
                contentDescription = text
            }
        }

        init {
            setBody(
                LinearLayout(context).apply {
                    orientation = VERTICAL
                    setPadding(actionButtonMargin, 8.dp, actionButtonMargin, 0)
                    addView(descriptionRow, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
                    checkboxes.forEach { checkbox ->
                        checkbox.setOnClickListener {
                            checkbox.isChecked = !checkbox.isChecked
                            actionButton.isEnabled = checkboxesAreChecked()
                        }
                        addView(
                            checkbox,
                            LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                                topMargin =
                                    12.dp
                            }
                        )
                    }
                }
            )
            actionButton.text = LocaleController.getString("Continue")
            actionButton.isEnabled = false
            actionButton.setOnClickListener {
                if (checkboxesAreChecked()) onContinue()
            }
        }

        private fun checkboxesAreChecked() = checkboxes.all { it.isChecked }

        fun updateTheme() {
            icon?.setColorFilter(description.iconColor.color)
            descriptionLabel.setTextColor(WColor.PrimaryText)
            descriptionLabel.setLinkTextColor(WColor.Tint.color)
            checkboxes.forEach(CheckboxItemView::updateTheme)
            actionButton.updateTheme()
        }
    }
}
