package io.mywallet.app_air.walletcore.addons

import io.mywallet.app_air.walletcontext.addons.Addons
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.stores.IStore

/** An optional feature hooked into WalletCore, found through [Addons] */
interface CoreAddon {
    /** Wiped and cleared along with the shared stores */
    val stores: List<IStore> get() = emptyList()

    /** Token ids under these prefixes are the addon's own, not tokens of the chain they settle on */
    val tokenIdPrefixes: List<String> get() = emptyList()

    fun onBridgeReady() {}

    /** Every SDK update as sent, off the main thread; the shared decoder skips the types it doesn't know */
    fun onUpdate(type: String, json: String) {}

    fun onAppLocked() {}

    /** How the addon names a wallet transfer it recognises, as its deposit or withdrawal */
    fun describeTransfer(transaction: MApiTransaction.Transaction): AddonTransfer? = null

    /** False for an operation it could not show if resuming it stopped for the user */
    fun canResumeUnattended(operation: MApiOperation): Boolean = true

    companion object {
        val all: List<CoreAddon> by lazy { Addons.load(CoreAddon::class.java) }

        fun isAddonTokenId(tokenId: String): Boolean =
            all.any { addon -> addon.tokenIdPrefixes.any(tokenId::startsWith) }

        fun describeTransfer(transaction: MApiTransaction.Transaction): AddonTransfer? =
            all.firstNotNullOfOrNull { it.describeTransfer(transaction) }

        fun canResumeUnattended(operation: MApiOperation): Boolean =
            all.all { it.canResumeUnattended(operation) }
    }
}

data class AddonTransfer(val title: String, val isDeposit: Boolean)
