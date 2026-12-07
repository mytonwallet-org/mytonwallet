package io.mywallet.app_air.uifutures.viewControllers.futuresEdit

import android.content.Context
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.icons.R as IconsR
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
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage

internal class FuturesRiskDisclosureVC(context: Context, private val onAccepted: () -> Unit) :
    WViewController(context) {
    @Suppress("PropertyName")
    override val TAG = "FuturesRiskDisclosure"
    override val shouldDisplayTopBar = false
    override val wrapsContentInCenteredWindow = true

    private val disclosureView = RiskDisclosureView(context) {
        val window = window ?: return@RiskDisclosureView
        if (window.topViewController !== this || navigationController?.isDismissed != false) {
            return@RiskDisclosureView
        }
        WGlobalStorage.acceptFuturesRiskDisclosure()
        window.dismissLastNav(onCompletion = onAccepted)
    }

    override fun setupViews() {
        super.setupViews()
        setupNavBar(true)
        setNavTitle(LocaleController.getString("PerpsRiskDisclosure"))
        navigationBar?.addCloseButton()
        view.addView(disclosureView, ConstraintLayout.LayoutParams(0, WRAP_CONTENT))
        view.setConstraints {
            navigationBar?.let { topToBottom(disclosureView, it) } ?: toTop(disclosureView)
            toCenterX(disclosureView)
            toBottom(disclosureView)
        }
        updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        val bars = navigationController?.getSystemBars()
        disclosureView.setBottomInset(bars?.bottom ?: 0)
        disclosureView.maxContentHeight = (
            (window?.windowView?.height ?: 0) - (bars?.top ?: 0) - 20.dp -
                WNavigationBar.DEFAULT_HEIGHT.dp
            ).coerceAtLeast(0)
        view.setConstraints {
            toStartPx(disclosureView, systemBarStartInset)
            toEndPx(disclosureView, systemBarEndInset)
        }
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color, ViewConstants.BLOCK_RADIUS.dp, 0f)
        disclosureView.updateTheme()
    }

    private class RiskDisclosureView(context: Context, onContinue: () -> Unit) :
        ConsentSheetContentView(context) {
        private val warningIcon = ImageView(context).apply {
            setImageResource(IconsR.drawable.ic_warning_triangle_28)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        private val description = WLabel(context).apply {
            setStyle(16f)
            setLineHeight(22f)
            text = LocaleController.getString("PerpsRiskDisclosureDescription")
        }
        private val warningRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(warningIcon, LayoutParams(28.dp, 28.dp))
            addView(
                description,
                LayoutParams(0, WRAP_CONTENT, 1f).apply { marginStart = 14.dp }
            )
        }
        private val checkboxes = listOf(
            "PerpsRiskDisclosureUnderstand",
            "PerpsRiskDisclosureUSPerson"
        )
            .map { key ->
                CheckboxItemView(context, isEnabledInitially = true).apply {
                    val text = LocaleController.getString(key)
                    setText(text)
                    contentDescription = text
                }
            }

        init {
            setBody(
                LinearLayout(context).apply {
                    orientation = VERTICAL
                    setPadding(actionButtonMargin, 8.dp, actionButtonMargin, 0)
                    addView(warningRow, LayoutParams(MATCH_PARENT, WRAP_CONTENT))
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
            warningIcon.setColorFilter(WColor.Orange.color)
            description.setTextColor(WColor.PrimaryText)
            checkboxes.forEach(CheckboxItemView::updateTheme)
            actionButton.updateTheme()
        }
    }
}
