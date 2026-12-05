package io.mywallet.app_air.uistake.staking

import io.mywallet.app_air.walletbasecontext.localization.LocaleController

data class StakeViewState(
    val buttonState: StakeButtonState,
    val isInputTextRed: Boolean,
    val estimatedEarning: String,
    val currentApy: String,
    val currentFee: String,
    val isFeeShort: Boolean,
    val maxAmountString: String,
    val tvl: Double? = null,
    val totalStakers: Long? = null
) {
    fun emptyInput(): StakeViewState = copy(
        buttonState = StakeButtonState.EmptyAmount,
        isInputTextRed = false,
        estimatedEarning = ""
    )

    companion object {
        fun initialState() = StakeViewState(
            buttonState = StakeButtonState.EmptyAmount,
            isInputTextRed = false,
            estimatedEarning = "",
            currentApy = "",
            currentFee = "",
            isFeeShort = false,
            maxAmountString = ""
        )
    }
}

sealed class StakeButtonState {

    abstract val isEnabled: Boolean

    object LowerThanMinAmount : StakeButtonState() {

        fun getText(minAmount: String, symbol: String) = LocaleController.getStringWithKeyValues(
            "Minimum amount",
            listOf(
                Pair("%value%", "$minAmount $symbol")
            )
        )

        override val isEnabled = false
    }

    object InsufficientBalance : StakeButtonState() {
        fun getText(symbol: String): String = LocaleController.getStringWithKeyValues(
            "Insufficient %symbol% Balance",
            listOf("%symbol%" to symbol)
        )

        override val isEnabled = false
    }

    object InsufficientFeeAmount : StakeButtonState() {
        fun getText(): String = LocaleController.getString("Insufficient fee")

        override val isEnabled = false
    }

    // Enabled to keep the ordinary colours of a wait, not the disabled ones of a refusal;
    // `WButton` refuses clicks while it shows the spinner.
    object AwaitingBalance : StakeButtonState() {
        fun getText(symbol: String, mode: StakingViewModel.Mode): String =
            if (mode == StakingViewModel.Mode.STAKE) {
                LocaleController.getString("\$stake_asset").replace("%symbol%", symbol)
            } else {
                LocaleController.getString("\$unstake_asset").replace("%symbol%", symbol)
            }

        override val isEnabled = true
    }

    object EmptyAmount : StakeButtonState() {
        fun getText(symbol: String, mode: StakingViewModel.Mode): String =
            if (mode == StakingViewModel.Mode.STAKE) {
                LocaleController.getString("\$stake_asset").replace("%symbol%", symbol)
            } else {
                LocaleController.getString("\$unstake_asset").replace("%symbol%", symbol)
            }

        override val isEnabled = false
    }

    object ValidAmount : StakeButtonState() {
        fun getText(symbol: String, mode: StakingViewModel.Mode): String =
            if (mode == StakingViewModel.Mode.STAKE) {
                LocaleController.getString("\$stake_asset").replace("%symbol%", symbol)
            } else {
                LocaleController.getString("\$unstake_asset").replace("%symbol%", symbol)
            }

        override val isEnabled = true
    }
}
