package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.addons.CoreAddon
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.OPERATION_COMPLETED
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** The SDK's operations per account; those needing no signature continue while the app is active */
object OperationsStore : IStore, WalletCore.EventObserver {
    private val operations = mutableMapOf<String, List<MApiOperation>>()
    private val loadedAccountIds = mutableSetOf<String>()
    private val loads = mutableMapOf<String, Job>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    // Operations seen completing while the app ran, for a moment after, so what shows them can say they are done
    private val recentlyCompletedIds = mutableSetOf<String>()

    fun operations(accountId: String?): List<MApiOperation> = operations[accountId].orEmpty()

    fun isRecentlyCompleted(id: String): Boolean = id in recentlyCompletedIds

    /** Every loaded account's operations */
    fun allOperations(): List<MApiOperation> = operations.values.flatten()

    fun operation(id: String): MApiOperation? =
        operations.values.asSequence().flatten().firstOrNull { it.id == id }

    /** A bridge rebuild drops observers, and the SDK's runners leave with the old WebView */
    fun onBridgeReady() {
        WalletCore.unregisterObserver(this)
        WalletCore.registerObserver(this)
        // Reading again continues the operations that need no signature
        val accountIds = loadedAccountIds.toList()
        loads.values.toList().forEach { it.cancel() }
        loads.clear()
        loadedAccountIds.clear()
        accountIds.forEach(::load)
    }

    /** Reads once, then follows `updateOperations` */
    fun load(accountId: String) {
        if (!loadedAccountIds.add(accountId)) return
        val job = scope.launch {
            try {
                replace(accountId, WalletCore.call(ApiMethod.Operations.GetAll(accountId)))
                continueUnattended()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Logger.w(Logger.LogTag.ACCOUNT, "operationsGetAll: ${e.message}")
                loadedAccountIds.remove(accountId)
            }
        }
        loads[accountId] = job
        job.invokeOnCompletion { if (loads[accountId] === job) loads.remove(accountId) }
    }

    /** A step that signs needs [enclaveToken] */
    suspend fun resume(operation: MApiOperation, enclaveToken: String?): MApiOperation =
        WalletCore.call(ApiMethod.Operations.Resume(operation.id, enclaveToken)).also(::apply)

    /** Stops an unfinished operation, or forgets a finished one */
    suspend fun dismiss(operation: MApiOperation) {
        WalletCore.call(ApiMethod.Operations.Dismiss(operation.id))
    }

    fun receive(update: ApiUpdate.ApiUpdateOperations) {
        replace(update.accountId, update.operations)
    }

    private fun replace(accountId: String, list: List<MApiOperation>) {
        val previous = operations[accountId].orEmpty().associateBy { it.id }
        operations[accountId] = list
        for (operation in list) {
            val wasUnfinished = previous[operation.id]?.state?.let { it != OPERATION_COMPLETED }
            if (operation.state == OPERATION_COMPLETED && wasUnfinished == true) {
                markRecentlyCompleted(operation.id)
            }
        }
        WalletCore.notifyEvent(WalletEvent.OperationsUpdated)
    }

    private fun markRecentlyCompleted(id: String) {
        if (!recentlyCompletedIds.add(id)) return
        scope.launch {
            delay(RECENTLY_COMPLETED_MS)
            recentlyCompletedIds.remove(id)
            WalletCore.notifyEvent(WalletEvent.OperationsUpdated)
        }
    }

    // Asking again for a running operation is harmless
    private fun continueUnattended() {
        for (operation in operations.values.flatten().filter(::isUnattended)) {
            scope.launch {
                try {
                    WalletCore.call(ApiMethod.Operations.Resume(operation.id, null))
                } catch (e: Exception) {
                    Logger.w(Logger.LogTag.ACCOUNT, "operationsResume: ${e.message}")
                }
            }
        }
    }

    private fun isUnattended(operation: MApiOperation) =
        operation.canContinueUnattended && CoreAddon.canResumeUnattended(operation)

    private fun apply(operation: MApiOperation) {
        val list = operations[operation.accountId].orEmpty()
        replace(
            operation.accountId,
            if (list.any { it.id == operation.id }) {
                list.map { if (it.id == operation.id) operation else it }
            } else {
                listOf(operation) + list
            }
        )
    }

    override fun onWalletEvent(walletEvent: WalletEvent) {
        when (walletEvent) {
            WalletEvent.AppForeground -> continueUnattended()

            is WalletEvent.AccountRemoved -> {
                loads.remove(walletEvent.accountId)?.cancel()
                loadedAccountIds.remove(walletEvent.accountId)
                // The SDK sends no update for the operations it deletes with the account
                if (operations.remove(walletEvent.accountId) != null) {
                    WalletCore.notifyEvent(WalletEvent.OperationsUpdated)
                }
            }

            else -> {}
        }
    }

    override fun wipeData() {
        clearCache()
    }

    override fun clearCache() {
        loads.values.toList().forEach { it.cancel() }
        loads.clear()
        operations.clear()
        loadedAccountIds.clear()
        recentlyCompletedIds.clear()
    }

    private const val RECENTLY_COMPLETED_MS = 3_000L
}
