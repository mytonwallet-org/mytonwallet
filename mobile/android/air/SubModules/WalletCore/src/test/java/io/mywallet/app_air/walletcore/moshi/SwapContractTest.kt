package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.Types
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod
import io.mywallet.app_air.walletcore.parseBridgeResult
import java.math.BigDecimal
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SwapContractTest {
    private val moshi = MoshiBuilder.build()

    @Test
    fun swapClockFollowsStatusInsteadOfLocalId() {
        val swap = MApiTransaction.Swap(
            id = "swap-id:local",
            externalMsgHashNorm = null,
            timestamp = 1,
            from = "solana-spyx",
            fromAmount = 0.001,
            to = "solana-usdt",
            toAmount = 0.77,
            status = ApiSwapStatus.PENDING
        )

        for (status in ApiSwapStatus.entries) {
            val expected =
                status == ApiSwapStatus.PENDING || status == ApiSwapStatus.PENDING_TRUSTED
            assertEquals(expected, swap.copy(status = status).isInProgress)
            assertEquals(
                expected,
                swap.copy(id = "swap-id:backend-swap", status = status).isInProgress
            )
        }

        val cex = ApiSwapCexTransaction(
            payinAddress = "payin",
            payoutAddress = "payout",
            status = MApiSwapCexTransactionStatus.EXCHANGING,
            transactionId = "provider-id"
        )
        val completed = swap.copy(status = ApiSwapStatus.COMPLETED, cex = cex)
        assertTrue(completed.isInProgress)
        assertFalse(
            completed.copy(
                cex = cex.copy(status = MApiSwapCexTransactionStatus.FINISHED)
            ).isInProgress
        )
    }

    @Test
    fun completedCexRefreshDefaultsMissingHashesToEmptyList() {
        val swapJson = """
            {
              "id": "swap-id:backend-swap", "kind": "swap", "timestamp": 1,
              "from": "litecoin:native", "to": "usdtbsc", "fromAmount": "1", "toAmount": "100",
              "status": "completed", "transactionIds": {},
              "cex": {
                "payinAddress": "payin", "payoutAddress": "payout",
                "status": "finished", "transactionId": "provider-id"
              }
            }
        """.trimIndent()
        val result = requireNotNull(
            moshi.adapter(MApiFetchSwapsResult::class.java).fromJson(
                """
                {
                  "nonExistentIds": [], "swaps": [$swapJson],
                  "patch": {
                    "accountId": "account", "upsert": [$swapJson],
                    "removeIds": [], "replacedIds": {}
                  }
                }
                """.trimIndent()
            )
        )
        val swap = result.swaps.single()
        assertEquals(ApiSwapStatus.COMPLETED, swap.status)
        assertEquals(MApiSwapCexTransactionStatus.FINISHED, swap.cex?.status)
        assertEquals(emptyList<String>(), swap.hashes)
        assertEquals(swap, requireNotNull(result.patch).upsert.single())
        assertEquals("swap-id", swap.getTxIdentifier())
        assertEquals(false, swap.isChanged(swap.copy(hashes = emptyList())))
    }

    @Test
    fun uniswapQuotePreservesRouterAndApprovalWithoutTonVenue() {
        val quote = requireNotNull(
            moshi.adapter(MApiSwapEstimateResponse::class.java).fromJson(
                """
                {
                  "route": "dex", "chain": "ethereum", "dexRouterLabel": "uniswap",
                  "from": "ethereum:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "to": "ethereum:native",
                  "fromAmount": "20", "toAmount": "0.01", "toMinAmount": "0.0099",
                  "slippage": 1, "impact": 0.1, "dieselStatus": "not-available",
                  "networkFee": "0.0001", "realNetworkFee": "0.0001",
                  "swapFee": "0", "swapFeePercent": 0, "ourFee": "0.00008", "ourFeePercent": 0.8,
                  "needsBatch": true, "other": []
                }
                """.trimIndent()
            )
        )
        assertEquals("uniswap", quote.dexRouterLabel)
        assertEquals(true, quote.needsBatch)
        assertNull(quote.dexLabel)
    }

    @Test
    fun evmBuildPreservesBatchCallsAndTransactionWithoutTonTransfers() {
        val build = requireNotNull(
            moshi.adapter(MApiSwapBuildResponse::class.java).fromJson(
                """
                {
                  "id": "swap-id", "chain": "ethereum", "transaction": "uniswap-payload",
                  "calls": [{"to": "0x1111111111111111111111111111111111111111", "value": "0", "data": "0x1234"}],
                  "isBatchTx": true
                }
                """.trimIndent()
            )
        )
        assertEquals(MBlockchain.ethereum, build.chain)
        assertEquals("uniswap-payload", build.transaction)
        assertNull(build.transfers)
        assertEquals(
            listOf(MApiEvmSwapCall("0x1111111111111111111111111111111111111111", "0", "0x1234")),
            build.calls
        )
    }

    @Test
    fun evmBuildRequestReachesSubmitWithoutShiftingBatchArgument() {
        val build = requireNotNull(
            moshi.adapter(MApiSwapBuildResponse::class.java).fromJson(
                """
            {
              "id": "swap-id", "chain": "base",
              "transactionRequest": {
                "from": "0x1111111111111111111111111111111111111111",
                "to": "0x2222222222222222222222222222222222222222",
                "chainId": 8453, "data": "0x1234", "value": "30000000000000",
                "gasPrice": "9007199254740993", "gasLimit": "210000", "maxFeePerGas": "2",
                "maxPriorityFeePerGas": "1"
              }
            }
                """.trimIndent()
            )
        )
        assertNull(build.transaction)
        val request = requireNotNull(build.transactionRequest)

        val history = MApiSwapHistoryItem(
            id = "swap-id", timestamp = 1L, from = "base", fromAmount = BigDecimal("0.00003"),
            to = "base-0x833589fc", toAmount = BigDecimal("0.08"), networkFee = 0.0,
            swapFee = BigDecimal.ZERO, status = MApiSwapHistoryItemStatus.PENDING, isCanceled = null
        )
        val submit = ApiMethod.Swap.SwapSubmit(
            MBlockchain.base, "account", "enclave", null, history, false,
            build.transaction, build.calls, request, false, moshi
        )
        val argsType = Types.newParameterizedType(List::class.java, Any::class.java)
        val args = requireNotNull(moshi.adapter<List<Any?>>(argsType).fromJson(submit.arguments))
        assertNull(args[6])
        val encodedRequest = args[8] as Map<*, *>
        assertEquals("0x1234", encodedRequest["data"])
        assertEquals(8453.0, encodedRequest["chainId"])
        assertEquals("30000000000000", encodedRequest["value"])
        assertEquals("9007199254740993", encodedRequest["gasPrice"])
        assertEquals(false, args[9])

        val legacySubmit = ApiMethod.Swap.SwapSubmit(
            MBlockchain.base, "account", "enclave", null, history, false,
            "uniswap-payload", null, null, true, moshi
        )
        val legacyArgs = requireNotNull(
            moshi.adapter<List<Any?>>(argsType).fromJson(legacySubmit.arguments)
        )
        assertEquals("uniswap-payload", legacyArgs[6])
        assertNull(legacyArgs[8])
        assertEquals(true, legacyArgs[9])
    }

    @Test
    fun cexDepositSubmitNamesTheDieselFeeCapOnlyForAGaslessDeposit() {
        val options = MApiSubmitTransferOptions(
            accountId = "account",
            toAddress = "UQpayin",
            enclaveToken = "enclave",
            amount = BigInteger.valueOf(10_000_000),
            tokenAddress = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"
        )
        val argsType = Types.newParameterizedType(List::class.java, Any::class.java)

        fun args(dieselFeeCap: BigInteger?) = requireNotNull(
            moshi.adapter<List<Any?>>(argsType).fromJson(
                ApiMethod.Swap.SwapCexSubmit(
                    MBlockchain.ton,
                    options,
                    "cex-swap",
                    dieselFeeCap,
                    moshi
                ).arguments
            )
        )

        // The relayer may take up to 0.18 USDT
        val gaslessArgs = args(BigInteger.valueOf(180_000))
        assertEquals("ton", gaslessArgs[0])
        assertEquals("cex-swap", gaslessArgs[2])
        assertEquals("bigint:180000", gaslessArgs[3])
        // The SDK takes any fourth argument, `null` included, for a cap
        assertEquals(3, args(null).size)
    }

    @Test
    fun gaslessCexDepositCheckAsksAboutTheDepositUnderTheFeeTheQuoteShowed() {
        val method = ApiMethod.Swap.SwapCexCheckGaslessDeposit(
            MBlockchain.ton,
            MApiGaslessCexDepositOptions(
                accountId = "account",
                amount = BigInteger.valueOf(36_450_000),
                tokenAddress = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"
            ),
            // The quote showed a relayer fee of 0.18 USDT
            BigInteger.valueOf(180_000),
            moshi
        )
        val argsType = Types.newParameterizedType(List::class.java, Any::class.java)

        assertEquals("swapCexCheckGaslessDeposit", method.name)
        assertEquals(
            listOf(
                "ton",
                mapOf(
                    "accountId" to "account",
                    "amount" to "bigint:36450000",
                    "tokenAddress" to "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"
                ),
                "bigint:180000"
            ),
            moshi.adapter<List<Any?>>(argsType).fromJson(method.arguments)
        )
    }

    @Test
    fun gaslessCexDepositEstimateReadsTheFeeCapTheSdkReserves() {
        val method = ApiMethod.Swap.SwapCexEstimateGaslessDeposit(
            MBlockchain.solana,
            MApiGaslessCexDepositOptions(
                accountId = "account",
                amount = BigInteger.valueOf(40_000_000),
                tokenAddress = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
            ),
            moshi
        )
        val argsType = Types.newParameterizedType(List::class.java, Any::class.java)
        val args = requireNotNull(moshi.adapter<List<Any?>>(argsType).fromJson(method.arguments))

        assertEquals("swapCexEstimateGaslessDeposit", method.name)
        assertEquals("solana", args[0])
        assertEquals(
            mapOf(
                "accountId" to "account",
                "amount" to "bigint:40000000",
                "tokenAddress" to "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
            ),
            args[1]
        )
        // 0.407945 USDT quoted, 0.489534 USDT reserved
        assertEquals(
            MApiGaslessCexDepositEstimate(
                status = MDieselStatus.AVAILABLE,
                amount = BigInteger.valueOf(407_945),
                feeCap = BigInteger.valueOf(489_534)
            ),
            parseBridgeResult<MApiGaslessCexDepositEstimate?>(
                method.name,
                """{"status":"available","amount":"bigint:407945","feeCap":"bigint:489534"}""",
                method.type,
                moshi
            )
        )
        // A relayer without a price leaves the deposit on the native fee
        assertNull(
            parseBridgeResult<MApiGaslessCexDepositEstimate?>(
                method.name,
                "undefined",
                method.type,
                moshi
            )
        )
    }

    @Test
    fun crossChainDexBuildForwardsRecipientAddress() {
        val request = MApiSwapBuildRequest(
            from = "base", to = "arbitrum", fromAddress = "0xsender",
            toAddress = "0xrecipient", historyAddress = "ton-history",
            fromAmount = BigDecimal("0.00003"), toAmount = BigDecimal("0.000029"),
            toMinAmount = BigDecimal("0.000028"), networkFee = "0.000001",
            swapFee = BigDecimal.ZERO, dexLabel = null, slippage = 1f,
            swapVersion = 3, ourFee = null, dieselFee = null,
            shouldTryDiesel = false, routes = null
        )
        val json = moshi.adapter(MApiSwapBuildRequest::class.java).toJson(request)
        val payload = requireNotNull(
            moshi.adapter(Map::class.java).fromJson(json)
        )

        assertEquals("0xrecipient", payload["toAddress"])
        assertEquals("ton-history", payload["historyAddress"])
    }

    @Test
    fun layerZeroBuildEchoesConfirmedQuoteStringsByteForByte() {
        val estimateRequest = MApiSwapEstimateRequest(
            from = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
            to = "0xaf88d065e77c8cc2239327c5edb3a432268e5831", slippage = 0.3f,
            fromAmount = BigDecimal("100.5"), toAmount = null, fromAddress = "0xsender",
            toAddress = "0xrecipient", shouldTryDiesel = false, walletVersion = null,
            isFromAmountMax = false, toncoinBalance = null
        )
        val adapter = moshi.adapter(MApiSwapEstimateResponse::class.java)
        val estimateJson = """
            {
              "route": "dex", "chain": "base", "dexRouterLabel": "layerzero",
              "from": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
              "to": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
              "fromAmount": "100.5", "toAmount": "100.39", "toMinAmount": "100.293751",
              "slippage": 0.3, "impact": 0, "dieselStatus": "not-available",
              "networkFee": "0.00130000", "realNetworkFee": "0.00129000",
              "swapFee": "0", "swapFeePercent": 0, "ourFee": "0.0804", "ourFeePercent": 0.08
            }
        """.trimIndent()

        fun buildPayload(estimate: MApiSwapEstimateResponse): Map<*, *> {
            val request = MApiSwapBuildRequest.fromEstimate(
                dex = estimate,
                fromAddress = "0xsender",
                historyAddress = "ton-history",
                toAddress = "0xrecipient",
                slippage = estimateRequest.slippage!!,
                shouldTryDiesel = false,
                swapVersion = 3,
                swapMode = MApiSwapMode.EXACT_IN
            )
            val json = moshi.adapter(MApiSwapBuildRequest::class.java).toJson(request)
            return requireNotNull(moshi.adapter(Map::class.java).fromJson(json))
        }

        val estimate = requireNotNull(adapter.fromJson(estimateJson))
        val payload = buildPayload(estimate)
        assertEquals("0.00129000", payload["networkFee"])
        assertEquals("100.5", payload["fromAmount"])
        assertEquals("100.293751", payload["toMinAmount"])
        assertEquals("0.0804", payload["ourFee"])
        assertEquals("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payload["from"])
        assertEquals("layerzero", payload["dexRouterLabel"])
        assertEquals("exact_in", payload["swapMode"])
        val estimatePayload = requireNotNull(
            moshi.adapter(Map::class.java).fromJson(
                moshi.adapter(MApiSwapEstimateRequest::class.java).toJson(estimateRequest)
            )
        )
        assertEquals(estimatePayload["fromAmount"], payload["fromAmount"])
        assertEquals(0.0013, estimate.networkFeeValue, 0.0)
        assertEquals(0.00129, estimate.realNetworkFeeValue!!, 0.0)

        val withoutRealFee = requireNotNull(
            adapter.fromJson(estimateJson.replace(", \"realNetworkFee\": \"0.00129000\"", ""))
        )
        assertNull(withoutRealFee.realNetworkFee)
        assertEquals("0.00130000", buildPayload(withoutRealFee)["networkFee"])
    }
}
