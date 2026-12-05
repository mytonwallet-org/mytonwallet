package io.mywallet.app_air.walletcore.pushNotifications

import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessaging
import io.mywallet.app_air.walletbasecontext.logger.LogMessage
import io.mywallet.app_air.walletbasecontext.logger.Logger
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcontext.WalletContextManager
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiNotificationAddress
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

object AirPushNotifications {
    const val MAX_PUSH_NOTIFICATIONS_ACCOUNT_COUNT = 3

    /**
     * Keeps FCM notifications posted by this process. `MainActivity` admits a push payload only
     * from a launch this app's own package started, and a tap on a notification delegated to Play
     * services comes from Play services. The manifest meta-data covers fresh installs; this call
     * also clears a delegate set before it. No-op below Android 10.
     */
    @JvmStatic
    fun disableNotificationDelegation(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val notificationManager = context.getSystemService(NotificationManager::class.java)
        if (notificationManager.notificationDelegate == "com.google.android.gms") {
            notificationManager.setNotificationDelegate(null)
        }
    }

    fun register(subscribePreviousAccountsIfEmpty: Boolean) {
        notificationScope.launch {
            val token = try {
                fetchToken()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                Logger.w(
                    Logger.LogTag.AIR_APPLICATION,
                    LogMessage.Builder()
                        .append(
                            "register: Failed to fetch FCM token",
                            LogMessage.MessagePartPrivacy.PUBLIC
                        )
                        .append(error, LogMessage.MessagePartPrivacy.REDACTED)
                        .build()
                )
                return@launch
            }
            updateToken(token, subscribePreviousAccountsIfEmpty)
        }
    }

    internal suspend fun ensureToken(): String = withContext(Dispatchers.Main.immediate) {
        ensureNotificationPermission()
        val token = fetchToken()
        withQueue { updateTokenLocked(token) }
        WalletCore.doOnBridgeReady {
            resubscribeAll(subscribePreviousAccountsIfEmpty = false)
            registerSupportPushToken()
        }
        token
    }

    private suspend fun ensureNotificationPermission() {
        val context = ApplicationContextHolder.applicationContext
        if (NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        val delegate = WalletContextManager.delegate?.get() ?: error("No permission request host")
        val isGranted = suspendCancellableCoroutine { continuation ->
            delegate.requestNotificationPermission { isGranted ->
                if (continuation.isActive) continuation.resume(isGranted)
            }
        }
        if (!isGranted || !NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            throw NewsNotificationPermissionDenied()
        }
    }

    private suspend fun fetchToken(): String {
        FirebaseMessaging.getInstance().isAutoInitEnabled = true
        return suspendCancellableCoroutine { continuation ->
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (!continuation.isActive) return@addOnCompleteListener
                val token = if (task.isSuccessful) task.result else null
                if (token != null) {
                    continuation.resume(token)
                } else {
                    continuation.resumeWithException(
                        task.exception ?: IllegalStateException("No push token")
                    )
                }
            }
        }
    }

    fun refreshNewsSubscription() {
        WalletCore.doOnBridgeReady {
            notificationScope.launch { AgentNewsNotificationSettings.shared.reapplyIfNeeded() }
        }
    }

    private val notificationScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutex = Mutex()

    // Helper function to ensure sequential execution
    private suspend fun <T> withQueue(block: suspend () -> T): T = mutex.withLock {
        block()
    }

    private suspend fun updateToken(newToken: String, subscribePreviousAccountsIfEmpty: Boolean) {
        withQueue { updateTokenLocked(newToken) }
        withContext(Dispatchers.Main.immediate) {
            WalletCore.doOnBridgeReady {
                resubscribeAll(subscribePreviousAccountsIfEmpty)
                refreshNewsSubscription()
                registerSupportPushToken()
            }
        }
    }

    // The SDK keeps the token and gives it to support once a support request of the user is open. Called on the main
    // thread, as the bridge is, so the SDK gets the tokens in the order they were stored and the newest goes last.
    private fun registerSupportPushToken() {
        val token = WGlobalStorage.getPushNotificationsToken() ?: return
        WalletCore.call(ApiMethod.AgentV2.SetSupportPushToken(token)) { _, _ -> }
    }

    private suspend fun updateTokenLocked(newToken: String) {
        val prevToken = WGlobalStorage.getPushNotificationsToken()
        if (newToken == prevToken) return
        WGlobalStorage.setPushNotificationsToken(newToken)

        val prevAccounts = WGlobalStorage.getPushNotificationsEnabledAccounts()
        val prevAccountsAddresses = prevAccounts?.mapNotNull {
            WGlobalStorage.getAccountTonAddress(it)
        } ?: emptyList()
        if (!prevToken.isNullOrEmpty() && prevAccountsAddresses.isNotEmpty()) {
            try {
                WalletCore.call(
                    ApiMethod.Notifications.UnsubscribeNotifications(
                        ApiMethod.Notifications.UnsubscribeNotifications.Props(
                            prevToken,
                            prevAccountsAddresses.map {
                                ApiNotificationAddress(
                                    title = null,
                                    address = it,
                                    chain = MBlockchain.ton
                                )
                            }
                        )
                    )
                )
            } catch (_: Throwable) {
            }
        }
    }

    private fun resubscribeAll(subscribePreviousAccountsIfEmpty: Boolean) {
        notificationScope.launch {
            withQueue {
                val token = WGlobalStorage.getPushNotificationsToken() ?: return@withQueue
                val allAccounts = WalletCore.getAllAccounts()
                val activeAccountId = WGlobalStorage.getActiveAccountId() ?: return@withQueue
                val activeAccount =
                    allAccounts.find { it.accountId == activeAccountId } ?: return@withQueue
                val prevAccounts = WGlobalStorage.getPushNotificationsEnabledAccounts()
                var newAccounts: List<MAccount>
                if (prevAccounts.isNullOrEmpty() && subscribePreviousAccountsIfEmpty) {
                    // It's first time, choose accounts
                    newAccounts =
                        allAccounts.filter { it.tonAddress != null }
                            .take(MAX_PUSH_NOTIFICATIONS_ACCOUNT_COUNT)

                    // Make sure we subscribe active account if contains ton address
                    if (activeAccount.tonAddress != null &&
                        newAccounts.find { it.accountId == activeAccountId } == null
                    ) {
                        newAccounts =
                            newAccounts.take(MAX_PUSH_NOTIFICATIONS_ACCOUNT_COUNT - 1) +
                            activeAccount
                    }
                } else {
                    // Some accounts already exist, resubscribe those
                    newAccounts =
                        prevAccounts?.mapNotNull { acc ->
                            allAccounts.find {
                                it.accountId == acc &&
                                    it.tonAddress != null
                            }
                        }
                            ?: emptyList()
                }
                try {
                    val res = WalletCore.call(
                        ApiMethod.Notifications.SubscribeNotifications(
                            ApiMethod.Notifications.SubscribeNotifications.Props(
                                token,
                                newAccounts.mapNotNull { account ->
                                    account.tonAddress?.let { address ->
                                        ApiNotificationAddress(
                                            account.name,
                                            address,
                                            MBlockchain.ton
                                        )
                                    }
                                },
                                WGlobalStorage.getLangCode()
                            )
                        )
                    )
                    val resAddressKeys = res.optJSONObject("addressKeys") ?: return@withQueue
                    WGlobalStorage.setPushNotificationAccounts(
                        newAccounts.filter {
                            resAddressKeys.optJSONObject(
                                it.tonAddress
                            ) != null
                        }.map { it.accountId }
                    )
                } catch (err: Throwable) {
                    err.printStackTrace()
                }
            }
        }
    }

    fun refreshSubscriptions() {
        resubscribeAll(subscribePreviousAccountsIfEmpty = false)
    }

    fun subscribe(accountId: String, ignoreIfLimitReached: Boolean) {
        WGlobalStorage.getAccount(accountId)?.let { accountObj ->
            subscribe(
                MAccount(accountId, accountObj),
                ignoreIfLimitReached = ignoreIfLimitReached
            )
        }
    }

    fun subscribe(account: MAccount, ignoreIfLimitReached: Boolean) {
        notificationScope.launch {
            withQueue {
                val token = WGlobalStorage.getPushNotificationsToken() ?: return@withQueue
                val tonAddress = account.tonAddress ?: return@withQueue
                val enabledAccounts =
                    WGlobalStorage.getPushNotificationsEnabledAccounts().orEmpty()
                if (enabledAccounts.contains(account.accountId)) return@withQueue
                if (enabledAccounts.size >= MAX_PUSH_NOTIFICATIONS_ACCOUNT_COUNT) {
                    if (ignoreIfLimitReached) return@withQueue
                    val removingAccount = enabledAccounts.last()
                    val removingTonAddress =
                        WGlobalStorage.getAccountTonAddress(removingAccount)
                    if (removingTonAddress == null) {
                        // This only happens if that account is removed and unsubscribe failed that time
                        // (TODO:: Should fix this known issue later)
                        // For now, we can just drop it and continue
                        WGlobalStorage.removePushNotificationAccount(removingAccount)
                    } else {
                        unsubscribeAsync(token, removingAccount, removingTonAddress)
                    }
                }
                subscribeAsync(token, account.accountId, tonAddress, account.name)
            }
        }
    }

    fun accountNameChanged(account: MAccount) {
        notificationScope.launch {
            withQueue {
                val token = WGlobalStorage.getPushNotificationsToken() ?: return@withQueue
                val tonAddress = account.tonAddress ?: return@withQueue
                val enabledAccounts = WGlobalStorage.getPushNotificationsEnabledAccounts()
                if (enabledAccounts?.contains(account.accountId) != true) return@withQueue
                subscribeAsync(token, account.accountId, tonAddress, account.name)
            }
        }
    }

    fun unsubscribe(account: MAccount, onCompletion: ((success: Boolean) -> Unit)? = null) {
        notificationScope.launch {
            withQueue {
                val token = WGlobalStorage.getPushNotificationsToken() ?: return@withQueue
                val tonAddress = account.tonAddress
                if (tonAddress == null) {
                    onCompletion?.invoke(true)
                    return@withQueue
                }
                val success = unsubscribeAsync(token, account.accountId, tonAddress)
                onCompletion?.invoke(success)
            }
        }
    }

    fun unsubscribeAll(shouldResetNews: Boolean = false) {
        val addresses = WGlobalStorage.accountIds().mapNotNull { accountId ->
            WGlobalStorage.getAccountTonAddress(accountId)?.let { accountId to it }
        }
        notificationScope.launch {
            if (shouldResetNews) AgentNewsNotificationSettings.shared.reset()
            withQueue {
                val token = WGlobalStorage.getPushNotificationsToken() ?: return@withQueue
                for ((accountId, address) in addresses) {
                    unsubscribeAsync(token, accountId, address)
                }
            }
        }
    }

    suspend fun subscribeAsync(
        token: String,
        accountId: String,
        tonAddress: String,
        accountName: String
    ) {
        try {
            WalletCore.call(
                ApiMethod.Notifications.SubscribeNotifications(
                    ApiMethod.Notifications.SubscribeNotifications.Props(
                        token,
                        listOf(
                            ApiNotificationAddress(
                                title = accountName,
                                address = tonAddress,
                                chain = MBlockchain.ton
                            )
                        ),
                        WGlobalStorage.getLangCode()
                    )
                )
            )
            WGlobalStorage.setPushNotificationAccount(accountId)
        } catch (err: Throwable) {
            err.printStackTrace()
        }
    }

    suspend fun unsubscribeAsync(token: String, accountId: String, tonAddress: String): Boolean {
        try {
            WalletCore.call(
                ApiMethod.Notifications.UnsubscribeNotifications(
                    ApiMethod.Notifications.UnsubscribeNotifications.Props(
                        token,
                        listOf(
                            ApiNotificationAddress(
                                title = null,
                                address = tonAddress,
                                chain = MBlockchain.ton
                            )
                        )
                    )
                )
            )
            WGlobalStorage.removePushNotificationAccount(accountId)
            return true
        } catch (_: Throwable) {
        }
        return false
    }
}
