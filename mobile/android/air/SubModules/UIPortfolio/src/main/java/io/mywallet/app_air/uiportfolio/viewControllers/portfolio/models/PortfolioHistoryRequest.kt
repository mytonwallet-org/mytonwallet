package io.mywallet.app_air.uiportfolio.viewControllers.portfolio.models

import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod

data class PortfolioHistoryRequest(
    val accountId: String,
    val wallets: List<String>,
    val baseCurrency: MBaseCurrency,
    val period: MHistoryTimePeriod
)
