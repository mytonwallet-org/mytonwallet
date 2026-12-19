package io.mywallet.app_air.uisettings.viewControllers.quantumProtection

import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.stores.AccountStore
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The publishing transfer is valid for ten minutes, so an older submission can never land
private const val SUBMISSION_LIFETIME_MS = 11 * 60_000L

private const val SETTLE_INTERVAL_MS = 15_000L

private val settleScope = CoroutineScope(Dispatchers.Main + SupervisorJob())
private val settlingAccountIds = mutableSetOf<String>()
private val expiredAccountIds = ConcurrentHashMap.newKeySet<String>()

// Whichever lookup finds a record expired, the screen learns it from this mark
fun takeReserveKeyExpiry(accountId: String) = expiredAccountIds.remove(accountId)

/** Records whose transfer the SDK still holds, queued or on its way out */
private val pendingTransfers = ConcurrentHashMap<String, Int>()

suspend fun <T> trackReserveKeyTransfer(bodyHash: String, send: suspend () -> T): T {
    pendingTransfers.merge(bodyHash, 1, Int::plus)
    try {
        return send()
    } finally {
        pendingTransfers.computeIfPresent(bodyHash) { _, senders ->
            (senders - 1).takeIf { it > 0 }
        }
    }
}

fun isReserveKeyTransferPending(bodyHash: String) = pendingTransfers.containsKey(bodyHash)

/**
 * The final check before sending can find a legacy publication with a different body hash.
 */
suspend fun findReserveKeyPublication(
    accountId: String,
    bodyHash: String,
    isAwaitedByUser: Boolean = false
): Boolean {
    val result = WalletCore.call(
        ApiMethod.ReserveKeys.FindPublication(accountId, bodyHash, isAwaitedByUser)
    )
    if (result == false) return false
    check(result is Map<*, *>)
    val address = result["address"]
    val publishedHash = result["bodyHash"]
    val txHash = result["txHash"]
    check(address is String && publishedHash is String && txHash is String)
    check(publishedHash.isNotEmpty() && txHash.isNotEmpty())
    check(address == AccountStore.accountById(accountId)?.addressByChain?.get(MBlockchain.ton.name))
    check(isAwaitedByUser || publishedHash == bodyHash)
    WGlobalStorage.rememberReserveKeyRegistration(
        accountId,
        address,
        publishedHash,
        txHash,
        preparedBodyHash = bodyHash.takeIf { isAwaitedByUser }
    )
    val saved = WGlobalStorage.getReserveKeyRegistration(accountId)
    check(saved?.optString("bodyHash") == publishedHash && saved.optString("txHash") == txHash)
    WalletCore.notifyEvent(WalletEvent.ByChainUpdated(accountId))
    return true
}

/**
 * Looks a sent record up until it lands or expires, whatever the wallet can do now and whatever
 * screen is open, as Home and Settings show the stored status. One lookup loop runs per wallet.
 */
fun settleReserveKeySubmission(accountId: String) {
    if (!isReserveKeyPending(accountId)) return
    expiredAccountIds.remove(accountId)
    if (!settlingAccountIds.add(accountId)) return
    settleScope.launch {
        try {
            while (AccountStore.accountById(accountId) != null && isReserveKeyPending(accountId)) {
                if (WalletCore.isBridgeReady) {
                    try {
                        refreshReserveKeySubmission(accountId)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                    }
                }
                delay(SETTLE_INTERVAL_MS)
            }
        } finally {
            settlingAccountIds.remove(accountId)
        }
    }
}

private fun isReserveKeyPending(accountId: String) =
    WGlobalStorage.getReserveKeyStatus(accountId) == WGlobalStorage.ReserveKeyStatus.PENDING

/**
 * Looks the stored submission up once and answers whether it has just expired.
 * A failed lookup throws and leaves the stored submission as it is.
 */
suspend fun refreshReserveKeySubmission(accountId: String): Boolean {
    val submittedAt = WGlobalStorage.getReserveKeySubmittedAt(accountId) ?: return false
    val bodyHash = WGlobalStorage.getReserveKeyRegistration(accountId)?.optString("bodyHash")
    if (bodyHash.isNullOrEmpty()) return false
    if (findReserveKeyPublication(accountId, bodyHash)) return false
    // A transfer still queued in the SDK has not started its lifetime yet
    if (isReserveKeyTransferPending(bodyHash)) return false
    if (System.currentTimeMillis() - submittedAt <= SUBMISSION_LIFETIME_MS) return false
    if (WGlobalStorage.getReserveKeySubmittedAt(accountId) != submittedAt) return false
    WGlobalStorage.clearReserveKeySubmission(accountId, bodyHash)
    expiredAccountIds.add(accountId)
    WalletCore.notifyEvent(WalletEvent.ByChainUpdated(accountId))
    return true
}
