package io.mywallet.app_air.uifutures

import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.showAlert
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesEditPositionVC
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.FuturesModifyReviewVC
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.futuresErrorText
import io.mywallet.app_air.uifutures.viewControllers.futuresEdit.prepareFuturesQuote
import io.mywallet.app_air.uifutures.viewControllers.futuresOpen.FuturesOpenPositionVC
import io.mywallet.app_air.uifutures.viewControllers.futuresPosition.closeDraft
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_CLOSE
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_OPEN
import io.mywallet.app_air.walletcore.moshi.PERPS_QUOTE_REDUCE
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import io.mywallet.app_air.walletcore.stores.PerpsStore
import kotlinx.coroutines.CancellationException

/** Opens an editable order or a full-close review for the account bound by the chat SDK. */
suspend fun WViewController.openAgentFuturesTrade(url: String) {
    fun isCurrentScreen(): Boolean {
        val top = window?.topViewController ?: return false
        return !isDisappeared && navigationController?.viewControllers?.lastOrNull() === this &&
            (top === this || top is ITabsVC)
    }

    fun refuse(key: String = "This action is no longer available.") {
        if (isCurrentScreen()) {
            showAlert(
                LocaleController.getString("Error"),
                LocaleController.getString(key)
            )
        }
    }

    try {
        val ticket =
            WalletCore.call(ApiMethod.AgentV2.ResolveFuturesTradeLink(url)) ?: return refuse()
        if (ticket.accountId != AccountStore.activeAccountId ||
            !PerpsStore.canTrade(AccountStore.activeAccount)
        ) {
            return refuse()
        }
        val snapshot = PerpsStore.loadSnapshot()?.await() ?: return refuse("PerpsUnavailable")
        if (snapshot.tradingAvailability?.isAvailable != true ||
            snapshot.unavailableDexs.isNotEmpty()
        ) {
            return refuse("PerpsUnavailable")
        }
        if (!isCurrentScreen()) return
        val asset = PerpsStore.assetsById[ticket.assetId] ?: return refuse()
        if (asset.tradingAvailability?.isAvailable != true ||
            asset.markPrice == null
        ) {
            return refuse("PerpsUnavailable")
        }
        val kind = if (ticket.kind == "edit") PERPS_QUOTE_REDUCE else ticket.kind
        fun canPresent(): Boolean {
            ConfigStore.perpsRegionAccess.tradeRefusalCode(kind)?.let {
                refuse(it)
                return false
            }
            if (!isCurrentScreen()) return false
            if (AccountStore.activeAccountId != ticket.accountId ||
                !PerpsStore.canTrade(AccountStore.activeAccount)
            ) {
                refuse()
                return false
            }
            if (PerpsStore.pendingOperation(ticket.accountId, asset.id, kind) != null) {
                refuse("PerpsOperationPending")
                return false
            }
            return true
        }
        if (!canPresent()) return
        val name = asset.displayName ?: asset.symbol
        val position = snapshot.openPositions.firstOrNull { it.assetId == asset.id }
        if (kind == PERPS_QUOTE_OPEN) {
            if (position != null) return refuse("PerpsPositionExists")
            val side = ticket.side ?: return refuse()
            if (ticket.leverage?.let { it !in 1..asset.maxLeverage } == true) return refuse()
            presentInNavigation(
                FuturesOpenPositionVC(
                    context,
                    asset,
                    side,
                    name,
                    ticket.collateralUsdc,
                    ticket.leverage
                )
            )
            return
        }
        if (position == null ||
            (ticket.side != null && ticket.side != position.side)
        ) {
            return refuse("PerpsPositionChanged")
        }
        when (ticket.kind) {
            "edit" -> presentInNavigation(FuturesEditPositionVC(context, position, name))

            PERPS_QUOTE_CLOSE -> {
                val draft = position.closeDraft()
                val result = prepareFuturesQuote(ticket.accountId, draft, loadsFunding = false)
                if (!canPresent()) return
                val quote = result.quote
                if (quote == null) {
                    showAlert(
                        LocaleController.getString("Error"),
                        futuresErrorText(result.error.orEmpty())
                    )
                    return
                }
                val current = PerpsStore.snapshotFor(ticket.accountId)?.openPositions
                    ?.firstOrNull { it.id == position.id }
                if (PerpsStore.snapshotError(ticket.accountId) != null || current == null ||
                    current.side != position.side || current.size != position.size ||
                    current.raw.entryPx != position.raw.entryPx ||
                    quote.previousSize != current.size ||
                    quote.kind != PERPS_QUOTE_CLOSE || quote.side != current.side ||
                    quote.accountId != ticket.accountId || quote.assetId != asset.id
                ) {
                    return refuse("PerpsPositionChanged")
                }
                presentInNavigation(
                    FuturesModifyReviewVC(context, ticket.accountId, position, name, quote, draft)
                )
            }

            else -> refuse()
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        refuse("PerpsUnavailable")
    }
}
