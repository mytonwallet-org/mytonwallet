package io.mywallet.app_air.uistake.staking.views

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ImageSpan
import androidx.core.content.ContextCompat
import androidx.core.view.isGone
import io.mywallet.app_air.uicomponents.commonViews.KeyValueRowView
import io.mywallet.app_air.uicomponents.widgets.WLinearLayout
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.utils.VerticalImageSpan
import io.mywallet.app_air.walletcore.moshi.StakingState

@SuppressLint("ViewConstructor")
class UnstakeDetailView(context: Context) :
    WLinearLayout(context),
    WThemedView {

    private var updateHandler: Handler? = null
    private var updateRunnable: Runnable? = null
    private var currentStakingState: StakingState? = null

    private val receivingRow = KeyValueRowView(
        context,
        LocaleController.getString("Receiving"),
        "",
        KeyValueRowView.Mode.SECONDARY,
        false
    )

    private val instantWithdrawalRow = KeyValueRowView(
        context,
        LocaleController.getString("Instant Withdrawal"),
        "",
        KeyValueRowView.Mode.SECONDARY,
        true
    )

    init {
        addView(receivingRow)
        addView(instantWithdrawalRow)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        super.onLayout(changed, l, t, r, b)
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
    }

    override fun updateTheme() {
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (currentStakingState != null) {
            updateReceivingRow()
            startUpdateTimer()
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        stopUpdateTimer()
    }

    fun setInstantWithdrawDetails(instantlyAvailableAmount: String?) {
        currentStakingState = null
        stopUpdateTimer()
        val ssb = SpannableStringBuilder(" ")
        ssb.setSpan(
            ImageSpan(
                context,
                io.mywallet.app_air.icons.R.drawable.ic_bolt,
                ImageSpan.ALIGN_BASELINE
            ),
            0,
            1,
            Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        )
        ssb.append(" ${LocaleController.getString("Instantly")}")
        receivingRow.setValue(ssb)
        setInstantLimit(instantlyAvailableAmount)
    }

    fun setWithdrawTime(state: StakingState, instantlyAvailableAmount: String? = null) {
        currentStakingState = state
        receivingRow.setValue(state.getRemainingToEndTimeString())
        setInstantLimit(instantlyAvailableAmount)
        startUpdateTimer()
    }

    private fun setInstantLimit(instantlyAvailableAmount: String?) {
        instantlyAvailableAmount?.let {
            instantWithdrawalRow.isGone = false
            instantWithdrawalRow.setValue(
                LocaleController.getStringWithKeyValues(
                    "Up to %amount%",
                    listOf("%amount%" to instantlyAvailableAmount)
                )
            )
            receivingRow.setLast(false)
        } ?: run {
            instantWithdrawalRow.isGone = true
            receivingRow.setLast(true)
        }
    }

    fun setWithdrawTime(text: String) {
        currentStakingState = null
        stopUpdateTimer()
        receivingRow.setValue(text)
        setInstantLimit(null)
    }

    private fun startUpdateTimer() {
        stopUpdateTimer()

        val handler = Handler(Looper.getMainLooper())
        val runnable = object : Runnable {
            override fun run() {
                updateReceivingRow()
                updateHandler?.postDelayed(this, 1000)
            }
        }
        updateHandler = handler
        updateRunnable = runnable
        handler.postDelayed(runnable, 1000)
    }

    private fun stopUpdateTimer() {
        updateRunnable?.let { updateHandler?.removeCallbacks(it) }
        updateHandler = null
        updateRunnable = null
    }

    private fun updateReceivingRow() {
        currentStakingState?.let { state ->
            receivingRow.setValue(state.getRemainingToEndTimeString())
        }
    }
}
