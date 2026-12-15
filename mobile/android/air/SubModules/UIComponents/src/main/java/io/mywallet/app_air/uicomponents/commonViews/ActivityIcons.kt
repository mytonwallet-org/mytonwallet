package io.mywallet.app_air.uicomponents.commonViews

import android.graphics.drawable.GradientDrawable
import androidx.annotation.DrawableRes
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.uicomponents.extensions.GradientDrawables
import io.mywallet.app_air.walletcore.addons.CoreAddon
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction

// The icon of an activity row and the gradient behind it
object ActivityIcons {
    @DrawableRes
    fun getIcon(transaction: MApiTransaction.Transaction): Int = quantumIcon(transaction)
        ?: transaction.type?.getIcon()
        // A transfer to or from an addon looks like Futures' deposits and withdrawals, as on iOS
        ?: when (CoreAddon.describeTransfer(transaction)?.isDeposit) {
            true -> R.drawable.ic_act_liquidity_provided

            false -> R.drawable.ic_act_liquidity_withdrawn

            null -> if (transaction.isIncoming) {
                R.drawable.ic_act_received
            } else {
                R.drawable.ic_act_sent
            }
        }

    @DrawableRes
    val swapIcon: Int = R.drawable.ic_act_swap

    /** A perps operation looks like the transfer of the wallet it stands for */
    @DrawableRes
    fun getIcon(perps: MApiTransaction.Perps): Int = if (perps.isDeposit) {
        R.drawable.ic_act_liquidity_provided
    } else {
        R.drawable.ic_act_liquidity_withdrawn
    }

    fun getTransferType(perps: MApiTransaction.Perps): ApiTransactionType =
        if (perps.isDeposit) ApiTransactionType.PERPS_DEPOSIT else ApiTransactionType.PERPS_WITHDRAW

    fun createGradient(transaction: MApiTransaction.Transaction): GradientDrawable =
        if (transaction.status == ApiTransactionStatus.FAILED) {
            GradientDrawables.redDrawable
        } else {
            createGradient(gradientType(transaction), transaction.isIncoming)
        }

    /** The record of reserve keys wears the indigo of staking, as on iOS */
    fun gradientType(transaction: MApiTransaction.Transaction): ApiTransactionType? =
        if (transaction.reserveKeyRegistration != null) {
            ApiTransactionType.STAKE
        } else {
            transaction.type
        }

    private fun quantumIcon(transaction: MApiTransaction.Transaction): Int? =
        R.drawable.ic_act_quantum.takeIf { transaction.reserveKeyRegistration != null }

    fun createGradient(type: ApiTransactionType?, isIncoming: Boolean): GradientDrawable =
        when (type) {
            ApiTransactionType.STAKE -> GradientDrawables.purpleDrawable

            ApiTransactionType.UNSTAKE,
            ApiTransactionType.LIQUIDITY_WITHDRAW,
            ApiTransactionType.PERPS_WITHDRAW,
            ApiTransactionType.MINT,
            ApiTransactionType.EXCESS,
            ApiTransactionType.BOUNCED -> GradientDrawables.greenDrawable

            ApiTransactionType.CONTRACT_DEPLOY,
            ApiTransactionType.CALL_CONTRACT,
            ApiTransactionType.APPROVAL,
            ApiTransactionType.DNS_CHANGE_ADDRESS,
            ApiTransactionType.DNS_CHANGE_SITE,
            ApiTransactionType.DNS_CHANGE_SUBDOMAINS,
            ApiTransactionType.DNS_CHANGE_STORAGE,
            ApiTransactionType.DNS_DELETE,
            ApiTransactionType.DNS_RENEW -> GradientDrawables.grayDrawable

            ApiTransactionType.BURN -> GradientDrawables.redDrawable

            ApiTransactionType.UNSTAKE_REQUEST,
            ApiTransactionType.LIQUIDITY_DEPOSIT,
            ApiTransactionType.PERPS_DEPOSIT,
            ApiTransactionType.AUCTION_BID,
            ApiTransactionType.NFT_AUCTION_START,
            ApiTransactionType.NFT_AUCTION_CANCEL,
            ApiTransactionType.NFT_TRADE -> GradientDrawables.blueDrawable

            null -> if (isIncoming) {
                GradientDrawables.greenDrawable
            } else {
                GradientDrawables.blueDrawable
            }
        }

    fun createGradient(swap: MApiTransaction.Swap): GradientDrawable =
        createGradient(swap.cex?.status?.uiStatus ?: swap.status.uiStatus)

    fun createGradient(uiStatus: MApiTransaction.UIStatus): GradientDrawable = when (uiStatus) {
        MApiTransaction.UIStatus.HOLD -> GradientDrawables.grayDrawable

        MApiTransaction.UIStatus.PENDING,
        MApiTransaction.UIStatus.COMPLETED -> GradientDrawables.blueDrawable

        MApiTransaction.UIStatus.EXPIRED,
        MApiTransaction.UIStatus.FAILED -> GradientDrawables.redDrawable
    }
}
