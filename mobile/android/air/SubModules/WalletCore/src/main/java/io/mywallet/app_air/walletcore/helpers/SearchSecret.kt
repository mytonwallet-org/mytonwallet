package io.mywallet.app_air.walletcore.helpers

import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import kotlinx.coroutines.CancellationException

/**
 * Finds a private key or a part of a recovery phrase in text typed into a search, which may then go
 * to no request, link or chat. The SDK decides, so every platform finds the same secrets.
 */
object SearchSecret {
    // The length of 6 words of 3 letters with the characters between them. The SDK finds no secret
    // in a shorter text, so an ordinary query doesn't wait for it.
    private const val MINIMUM_LENGTH = 23

    fun canBeIn(text: String): Boolean = text.length >= MINIMUM_LENGTH

    /** A text the SDK can't check counts as one with a secret */
    suspend fun isIn(text: String): Boolean {
        if (!canBeIn(text)) return false
        return try {
            WalletCore.call(ApiMethod.Other.GetHasSentSecret(text))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            true
        }
    }
}
