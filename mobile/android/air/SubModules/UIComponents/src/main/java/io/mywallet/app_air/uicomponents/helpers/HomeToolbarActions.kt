package io.mywallet.app_air.uicomponents.helpers

import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.commonViews.HeaderActionsView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.stores.ConfigStore

object HomeToolbarActions {
    fun getIdentifier(item: MToolbarItem): HeaderActionsView.Identifier = when (item) {
        MToolbarItem.BUY -> HeaderActionsView.Identifier.BUY

        MToolbarItem.FUND -> HeaderActionsView.Identifier.RECEIVE

        MToolbarItem.TRADE -> HeaderActionsView.Identifier.SWAP

        MToolbarItem.SELL -> HeaderActionsView.Identifier.SELL

        MToolbarItem.SEND -> HeaderActionsView.Identifier.SEND

        MToolbarItem.EARN -> HeaderActionsView.Identifier.EARN

        MToolbarItem.SCAN -> HeaderActionsView.Identifier.SCAN_QR

        MToolbarItem.SEARCH, MToolbarItem.ACCOUNTS, MToolbarItem.ACTIONS ->
            throw IllegalArgumentException("$item is not an action")
    }

    fun getTitle(item: MToolbarItem): String = LocaleController.getString(
        when (item) {
            MToolbarItem.BUY -> "Buy"

            MToolbarItem.FUND -> "Fund"

            MToolbarItem.TRADE -> "Trade"

            MToolbarItem.SELL -> "Sell"

            MToolbarItem.SEND -> "Send"

            MToolbarItem.EARN -> "Earn"

            MToolbarItem.SCAN -> "Scan"

            MToolbarItem.SEARCH, MToolbarItem.ACCOUNTS, MToolbarItem.ACTIONS ->
                throw IllegalArgumentException("$item is not an action")
        }
    )

    fun getIconRes(item: MToolbarItem): Int = when (item) {
        MToolbarItem.BUY -> R.drawable.ic_action_buy

        MToolbarItem.FUND -> R.drawable.ic_action_fund

        MToolbarItem.TRADE -> R.drawable.ic_action_trade

        MToolbarItem.SELL -> R.drawable.ic_action_sell

        MToolbarItem.SEND -> R.drawable.ic_action_send

        MToolbarItem.EARN -> R.drawable.ic_action_earn

        MToolbarItem.SCAN -> R.drawable.ic_action_scan

        MToolbarItem.SEARCH, MToolbarItem.ACCOUNTS, MToolbarItem.ACTIONS ->
            throw IllegalArgumentException("$item is not an action")
    }

    fun getToolbarIconRes(item: MToolbarItem): Int = when (item) {
        MToolbarItem.BUY -> R.drawable.ic_toolbar_buy

        MToolbarItem.FUND -> R.drawable.ic_toolbar_fund

        MToolbarItem.TRADE -> R.drawable.ic_toolbar_trade

        MToolbarItem.SELL -> R.drawable.ic_toolbar_sell

        MToolbarItem.SEND -> R.drawable.ic_toolbar_send

        MToolbarItem.EARN -> R.drawable.ic_toolbar_earn

        MToolbarItem.SCAN -> R.drawable.ic_toolbar_scan

        MToolbarItem.SEARCH, MToolbarItem.ACCOUNTS, MToolbarItem.ACTIONS ->
            throw IllegalArgumentException("$item is not an action")
    }

    fun getCardIconRes(item: MToolbarItem): Int = when (item) {
        MToolbarItem.BUY -> R.drawable.ic_card_buy

        MToolbarItem.FUND -> R.drawable.ic_card_fund

        MToolbarItem.TRADE -> R.drawable.ic_card_trade

        MToolbarItem.SELL -> R.drawable.ic_card_sell

        MToolbarItem.SEND -> R.drawable.ic_card_send

        MToolbarItem.EARN -> R.drawable.ic_card_earn

        MToolbarItem.SCAN -> R.drawable.ic_card_scan

        MToolbarItem.SEARCH, MToolbarItem.ACCOUNTS, MToolbarItem.ACTIONS ->
            throw IllegalArgumentException("$item is not an action")
    }

    /**
     * The actions under the card that [account] can take, as the row shows them, so that its indices match its
     * buttons. They follow [isAvailable], as the toolbar and the actions sheet do. A view account shows none.
     */
    fun getCardItems(configuration: MToolbarConfiguration, account: MAccount?): List<MToolbarItem> {
        if (account == null || account.isViewOnly) return emptyList()
        return configuration.cardItems.filter { isAvailable(it, account) }
    }

    fun isAvailable(item: MToolbarItem, account: MAccount?): Boolean {
        account ?: return true
        if (account.supportsSend) return isSupported(item, account)
        return when (item) {
            MToolbarItem.FUND -> !account.isTemporary

            // Buying only receives, so it stays while a recovery stops sending
            MToolbarItem.BUY -> isSupported(item, account)

            MToolbarItem.SCAN -> true

            else -> false
        }
    }

    private fun isSupported(item: MToolbarItem, account: MAccount): Boolean {
        val areCardPaymentsAllowed = ConfigStore.isLimited != true
        return when (item) {
            MToolbarItem.FUND -> account.supportsReceiveScreen
            MToolbarItem.BUY -> account.supportsBuyWithCard && areCardPaymentsAllowed
            MToolbarItem.SELL -> account.supportsSellOnCard && areCardPaymentsAllowed
            MToolbarItem.TRADE -> account.supportsSwap
            MToolbarItem.SEND -> account.supportsSend
            MToolbarItem.EARN -> account.supportsEarn
            else -> true
        }
    }
}
