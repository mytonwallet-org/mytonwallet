package io.mywallet.app_air.uicomponents.helpers

import io.mywallet.app_air.walletcontext.models.MToolbarConfiguration
import io.mywallet.app_air.walletcontext.models.MToolbarItem
import io.mywallet.app_air.walletcontext.models.MToolbarItem.BUY
import io.mywallet.app_air.walletcontext.models.MToolbarItem.EARN
import io.mywallet.app_air.walletcontext.models.MToolbarItem.FUND
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SCAN
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SELL
import io.mywallet.app_air.walletcontext.models.MToolbarItem.SEND
import io.mywallet.app_air.walletcontext.models.MToolbarItem.TRADE
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MfaRecoveryState
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.stores.ConfigStore
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class HomeToolbarActionsTest {
    @After
    fun resetConfig() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig())
    }

    @Test
    fun aMainnetMnemonicAccountTakesEveryAction() {
        assertEquals(MToolbarItem.ACTION_ITEMS, available(account()))
    }

    @Test
    fun withoutAnAccountEveryActionStays() {
        assertEquals(MToolbarItem.ACTION_ITEMS, available(null))
        // A missing account shows no row under the card, though every action stays available
        assertEquals(
            emptyList<MToolbarItem>(),
            HomeToolbarActions.getCardItems(MToolbarConfiguration.DEFAULT, null)
        )
    }

    @Test
    fun aViewWalletKeepsFundAndScanAndShowsNothingUnderTheCard() {
        val view = account(type = MAccount.AccountType.VIEW)

        assertEquals(listOf(FUND, SCAN), available(view))
        assertEquals(
            emptyList<MToolbarItem>(),
            HomeToolbarActions.getCardItems(MToolbarConfiguration.DEFAULT, view)
        )
    }

    @Test
    fun aTemporaryViewWalletCannotFund() {
        assertEquals(
            listOf(SCAN),
            available(account(type = MAccount.AccountType.VIEW, isTemporary = true))
        )
    }

    @Test
    fun aTemporaryAccountThatSendsKeepsFund() {
        assertEquals(MToolbarItem.ACTION_ITEMS, available(account(isTemporary = true)))
    }

    @Test
    fun aRecoveryThatStopsSendingKeepsBuyFundAndScan() {
        val recovering =
            account(mfaRecovery = MfaRecoveryState(phase = "inProgress", blockedUntil = 0))

        assertEquals(listOf(BUY, FUND, SCAN), available(recovering))
        assertEquals(
            listOf(FUND),
            HomeToolbarActions.getCardItems(MToolbarConfiguration.DEFAULT, recovering)
        )
    }

    @Test
    fun aFinishedRecoveryDoesNotStopSending() {
        val recovered = account(mfaRecovery = MfaRecoveryState(phase = "removed", blockedUntil = 0))

        assertEquals(MToolbarItem.ACTION_ITEMS, available(recovered))
    }

    @Test
    fun aLimitedConfigTakesAwayBuySellAndTrade() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isLimited = true))

        assertEquals(listOf(FUND, SEND, EARN, SCAN), available(account()))
        val recovering =
            account(mfaRecovery = MfaRecoveryState(phase = "readyToFinish", blockedUntil = 0))
        assertEquals(listOf(FUND, SCAN), available(recovering))
    }

    @Test
    fun withRublesAloneOnlyAnAccountOnTonTakesBuy() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(restrictedFeatures = listOf("cardOnRamp")))

        // The ruble ramp buys only on TON, so Buy elsewhere would open a ramp that refuses every currency
        assertEquals(MToolbarItem.ACTION_ITEMS, available(account()))
        assertEquals(MToolbarItem.ACTION_ITEMS - BUY, available(account(chain = "tron")))
    }

    @Test
    fun aTestnetAccountTakesNoBuySellTradeOrEarn() {
        assertEquals(
            listOf(FUND, SEND, SCAN),
            available(account(accountId = "toolbar-actions-testnet"))
        )
    }

    @Test
    fun aHardwareAccountTakesNoTrade() {
        assertEquals(
            listOf(BUY, FUND, SELL, SEND, EARN, SCAN),
            available(account(type = MAccount.AccountType.HARDWARE))
        )
    }

    @Test
    fun theCardRowKeepsItsOrderLessTheActionsTheAccountCannotTake() {
        val configuration = MToolbarConfiguration.DEFAULT
            .withoutCardItem(EARN)
            .withCardItem(BUY, 0)
        assertEquals(listOf(BUY, FUND, SEND, TRADE), configuration.cardItems)

        assertEquals(
            listOf(BUY, FUND, SEND, TRADE),
            HomeToolbarActions.getCardItems(configuration, account())
        )
        assertEquals(
            listOf(FUND, SEND),
            HomeToolbarActions.getCardItems(
                configuration,
                account(accountId = "toolbar-actions-testnet")
            )
        )
    }

    private fun available(account: MAccount?): List<MToolbarItem> =
        MToolbarItem.ACTION_ITEMS.filter { HomeToolbarActions.isAvailable(it, account) }

    private fun account(
        accountId: String = "toolbar-actions-mainnet",
        type: MAccount.AccountType = MAccount.AccountType.MNEMONIC,
        isTemporary: Boolean = false,
        mfaRecovery: MfaRecoveryState? = null,
        chain: String = "ton"
    ) = MAccount(
        accountId = accountId,
        byChain = mapOf(
            chain to MAccount.AccountChain(address = "UQ123", mfaRecovery = mfaRecovery)
        ),
        name = accountId,
        accountType = type,
        importedAt = null,
        isTemporary = isTemporary
    )
}
