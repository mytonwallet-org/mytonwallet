package io.mywallet.app_air.walletcore

import io.mywallet.app_air.walletcore.models.MBridgeError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeCallbackRegistryTest {
    @Test
    fun apiErrorsAreRecoverableExceptionsWithoutRawResponseInMessage() {
        val rawResponse = "sensitive bridge response"
        val throwable: Throwable = JSWebViewBridge.ApiError(
            methodName = "submitTransfer",
            raw = rawResponse,
            parsed = MBridgeError.Type.UNKNOWN
        )

        assertTrue(throwable is Exception)
        assertFalse(throwable is Error)
        assertFalse(throwable.message.orEmpty().contains(rawResponse))
    }

    @Test
    fun completesSuccessfulResponseAndRemovesCallback() {
        val registry = BridgeCallbackRegistry()
        var callbackResult: String? = null
        var callbackError: MBridgeError? = MBridgeError.Type.UNKNOWN
        registry.register(1) { result, error ->
            callbackResult = result
            callbackError = error
        }

        registry.complete(1, success = true, result = "{\"ok\":true}")

        assertEquals("{\"ok\":true}", callbackResult)
        assertNull(callbackError)
        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun parsesKnownErrorAndRemovesCallback() {
        val registry = BridgeCallbackRegistry()
        var callbackError: MBridgeError? = null
        registry.register(1) { _, error -> callbackError = error }

        registry.complete(
            1,
            success = false,
            result = "{\"error\":{\"name\":\"InvalidAmount\"}}"
        )

        assertSame(MBridgeError.Type.INVALID_AMOUNT, callbackError)
        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun parsesUnresolvedDomainAsBridgeError() {
        val registry = BridgeCallbackRegistry()
        var callbackError: MBridgeError? = null
        registry.register(1) { _, error -> callbackError = error }

        registry.complete(1, success = false, result = "{\"error\":\"DomainNotResolved\"}")

        assertSame(MBridgeError.Type.DOMAIN_NOT_RESOLVED, callbackError)
    }

    @Test
    fun parsesEvmGasErrorsAsBridgeErrors() {
        val types = mapOf(
            "EvmBundlerNotConfigured" to MBridgeError.Type.EVM_BUNDLER_NOT_CONFIGURED,
            "EvmUserOperationFailed" to MBridgeError.Type.EVM_USER_OPERATION_FAILED,
            "EvmUserOperationMismatch" to MBridgeError.Type.EVM_USER_OPERATION_MISMATCH,
            "EvmUserOperationPending" to MBridgeError.Type.EVM_USER_OPERATION_PENDING,
            "EvmGaslessFeeAboveLimit" to MBridgeError.Type.EVM_GASLESS_FEE_ABOVE_LIMIT
        )
        val registry = BridgeCallbackRegistry()

        types.entries.forEachIndexed { index, (errorName, type) ->
            var callbackError: MBridgeError? = null
            registry.register(index) { _, error -> callbackError = error }

            registry.complete(index, success = false, result = "{\"error\":\"$errorName\"}")

            assertSame(type, callbackError)
        }
    }

    @Test
    fun parsesThrownApiBaseErrorWithInsufficientBalance() {
        val registry = BridgeCallbackRegistry()
        var callbackError: MBridgeError? = null
        registry.register(1) { _, error -> callbackError = error }

        registry.complete(
            1,
            success = false,
            result = "{\"displayError\":\"InsufficientBalance\",\"name\":\"ApiBaseError\"}"
        )

        assertSame(MBridgeError.Type.INSUFFICIENT_BALANCE, callbackError)
        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun preservesExistingErrorPayloadsWhenRootDisplayErrorIsPresent() {
        val payloads = listOf(
            """{"error":{"name":"InvalidAmount"},"displayError":"InsufficientBalance"}""" to
                MBridgeError.Type.INVALID_AMOUNT,
            """{"err":{"name":"InvalidPassword"},"displayError":"InsufficientBalance"}""" to
                MBridgeError.Type.INVALID_PASSWORD,
            """{"name":"DomainNotResolved","displayError":"InsufficientBalance"}""" to
                MBridgeError.Type.DOMAIN_NOT_RESOLVED
        )

        for ((payload, expectedError) in payloads) {
            val registry = BridgeCallbackRegistry()
            var callbackError: MBridgeError? = null
            registry.register(1) { _, error -> callbackError = error }

            registry.complete(1, success = false, result = payload)

            assertSame(expectedError, callbackError)
        }
    }

    @Test
    fun mapsUnknownErrorWithoutMutatingSharedValue() {
        val registry = BridgeCallbackRegistry()
        var callbackError: MBridgeError? = null
        registry.register(1) { _, error -> callbackError = error }

        registry.complete(
            1,
            success = false,
            result =
                """
                {"error":{"name":"UnrecognizedBridgeErrorForTest","displayError":"Request-specific message"},"displayError":"InsufficientBalance"}
                """.trimIndent()
        )

        assertEquals(MBridgeError.Type.UNKNOWN, callbackError?.type)
        assertEquals("Request-specific message", callbackError?.customMessage)
        assertNull(MBridgeError.Type.UNKNOWN.customMessage)
        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun mapsMalformedResponseToUnknownAndRemovesCallback() {
        val registry = BridgeCallbackRegistry()
        var callbackError: MBridgeError? = null
        registry.register(1) { _, error -> callbackError = error }

        registry.complete(1, success = false, result = "not-json")

        assertEquals(MBridgeError.Type.UNKNOWN, callbackError)
        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun completesOutstandingResponsesOutOfOrderWithoutSharingMessages() {
        val registry = BridgeCallbackRegistry()
        val errors = mutableMapOf<Int, MBridgeError?>()
        registry.register(1) { _, error -> errors[1] = error }
        registry.register(2) { _, error -> errors[2] = error }

        registry.complete(
            2,
            success = false,
            result = "{\"error\":{\"displayError\":\"Second request\"}}"
        )
        registry.complete(
            1,
            success = false,
            result = "{\"error\":{\"displayError\":\"First request\"}}"
        )

        assertEquals("First request", errors[1]?.customMessage)
        assertEquals("Second request", errors[2]?.customMessage)
        assertNull(MBridgeError.Type.UNKNOWN.customMessage)
        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun removesCallbackBeforeInvokingIt() {
        val registry = BridgeCallbackRegistry()
        registry.register(1) { _, _ -> throw IllegalStateException("Callback failed") }

        assertThrows(IllegalStateException::class.java) {
            registry.complete(1, success = true, result = "null")
        }

        assertEquals(0, registry.pendingCount)
    }

    @Test
    fun failsAllCallbacksWithProvidedError() {
        val registry = BridgeCallbackRegistry()
        val errors = mutableListOf<MBridgeError?>()
        registry.register(1) { _, error -> errors.add(error) }
        registry.register(2) { _, error -> errors.add(error) }

        registry.failAll(MBridgeError.Type.BRIDGE_INTERRUPTED)

        assertEquals(2, errors.size)
        assertTrue(errors.all { it === MBridgeError.Type.BRIDGE_INTERRUPTED })
        assertEquals(0, registry.pendingCount)
    }
}
