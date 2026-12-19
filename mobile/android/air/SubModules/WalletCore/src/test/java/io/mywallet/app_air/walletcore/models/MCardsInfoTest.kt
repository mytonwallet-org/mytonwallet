package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletcore.TON_USDT_TOKEN_ID
import io.mywallet.app_air.walletcore.api.ArgumentsBuilder
import io.mywallet.app_air.walletcore.models.MintCardPaymentToken.USDT
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType
import io.mywallet.app_air.walletcore.moshi.ApiTokenWithPrice
import io.mywallet.app_air.walletcore.moshi.MApiAnyDisplayError
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MDieselStatus
import io.mywallet.app_air.walletcore.moshi.MTransferDiesel
import io.mywallet.app_air.walletcore.moshi.MoshiBuilder
import io.mywallet.app_air.walletcore.moshi.explainedFee.MExplainedTransferFee
import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MCardsInfoTest {
    @Test
    fun mintStartAcceptsIsoUtcFractionalSecondsAndOffsets() {
        assertEquals(
            1735689600000L,
            MCardInfo(10, 0, 1.0, "2025-01-01T00:00:00Z", paymentToken = USDT).mintStartsAtMillis
        )
        assertEquals(
            1735689600123L,
            MCardInfo(10, 0, 1.0, "2025-01-01T03:30:00.1234+03:30", paymentToken = USDT)
                .mintStartsAtMillis
        )
    }

    @Test
    fun invalidStartAndAvailableSupplyDoNotShowCountdown() {
        assertNull(MCardInfo(10, 0, 1.0, "invalid", paymentToken = USDT).mintStartsAtMillis)
        assertNull(
            MCardInfo(10, 1, 1.0, "2025-01-01T00:00:00Z", paymentToken = USDT).mintStartsAtMillis
        )
    }

    @Test
    fun anAddressAloneCanOnlyNameUsdt() {
        val expectedByTokenAddressJson = mapOf(
            "\"$USDT_ADDRESS\"" to MintCardPaymentToken.USDT,
            // No token, null or MY, which older app versions pay in
            null to null,
            "null" to null,
            "\"$MY_ADDRESS\"" to null,
            "\"\"" to null,
            // USDe, a jetton the card is not sold for
            "\"EQAIb6KmdfdDR7CN1GBqVJuP25iCnLKCvBlJ07Evuu2dzP5f\"" to null,
            // USDT in its non-bounceable and raw forms
            "\"UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_p0p\"" to null,
            "\"0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe\"" to null,
            "\"ton:$USDT_ADDRESS\"" to null,
            "123" to null,
            "{}" to null
        )
        for ((tokenAddressJson, expected) in expectedByTokenAddressJson) {
            assertEquals(
                "tokenAddress $tokenAddressJson",
                expected,
                goldCard(price = 19.99, tokenAddressJson = tokenAddressJson).paymentToken
            )
        }
    }

    @Test
    fun nativePriceUsesNanoAndOmitsTheJettonAddress() {
        val json =
            """{"gold":{"all":10,"notMinted":5,"price":1.250000001,"paymentTokenId":"ton:native"}}"""
        val card =
            checkNotNull(MCardsInfo.fromJson(JSONObject(json))?.get(ApiMwCardType.GOLD))
        val gram = token("ton:native", "GRAM", 9)
        val payment = payment(card)
        assertEquals(BigInteger.valueOf(1_250_000_001L), payment.amount)
        assertEquals(BigInteger.valueOf(1_265_000_001L), payment.requiredTonBalance)
        assertEquals("1.250000001 GRAM", payment.priceText)
        val options = payment.transferOptions("0-mainnet", ApiMwCardType.GOLD, "")
        val args = ArgumentsBuilder(MoshiBuilder.build())
            .jsObject(options, MApiSubmitTransferOptions::class.java)
            .build()
        val wire = JSONArray(args).getJSONObject(0)
        assertFalse(wire.has("tokenAddress"))
        assertFalse(wire.optBoolean("isGasless"))
        assertEquals("gold", wire.getString("mintCardType"))
        assertEquals("bigint:1250000001", wire.getString("amount"))
        assertEquals("Mint card", wire.getJSONObject("payload").getString("text"))
        assertNull(MintCardPayment.resolve(card, SEEDED_USDT))
        assertNull(MintCardPayment.resolve(card, gram.copy(decimals = 6)))
    }

    @Test
    fun anUnknownOrConflictingPaymentTokenCannotFallBackToUsdtOrNative() {
        for (fields in listOf(
            """"paymentTokenId":"eth:native"""",
            """"paymentTokenId":"ton:native","tokenAddress":null""",
            """"paymentTokenId":"ton:native","tokenAddress":"$USDT_ADDRESS"""",
            """"paymentTokenId":"eth:native","tokenAddress":"$USDT_ADDRESS"""",
            """"paymentTokenId":null,"tokenAddress":"$USDT_ADDRESS""""
        )) {
            val json = """{"gold":{"all":10,"notMinted":5,"price":1.25,$fields}}"""
            val card =
                checkNotNull(MCardsInfo.fromJson(JSONObject(json))?.get(ApiMwCardType.GOLD))
            assertNull(fields, card.paymentToken)
        }
    }

    @Test
    fun paymentAmountRoundsPriceToTheTokenDecimals() {
        val expectedUsdtAmounts = mapOf(
            19.99 to 19_990_000L,
            29.99 to 29_990_000L,
            0.29 to 290_000L,
            1799.0 to 1_799_000_000L,
            16.99 to 16_990_000L,
            // Rounds half-up at the token's last decimal
            9.9999995 to 10_000_000L
        )
        for ((price, expected) in expectedUsdtAmounts) {
            assertEquals(
                "$price USDT",
                BigInteger.valueOf(expected),
                payment(goldCard(price, "\"$USDT_ADDRESS\"")).amount
            )
        }
    }

    @Test
    fun paymentNamesTheTierTokenAndItsJettonAddress() {
        // The seeded entry carries no address, which would otherwise make the transfer send TON
        val usdt = payment(goldCard(price = 1799.0, tokenAddressJson = "\"$USDT_ADDRESS\""))
        assertEquals(TON_USDT_TOKEN_ID, usdt.token.tokenId)
        assertEquals(
            USDT_ADDRESS,
            usdt.transferOptions("0-mainnet", ApiMwCardType.GOLD, "token").tokenAddress
        )
        assertEquals(BigInteger.valueOf(33_000_000L), usdt.requiredTonBalance)
        assertEquals("1\u2006799 USD₮", usdt.priceText)

        val usdtCard = goldCard(price = 19.99, tokenAddressJson = "\"$USDT_ADDRESS\"")
        assertNull(MintCardPayment.resolve(usdtCard, SEEDED_MY))
        assertNull(MintCardPayment.resolve<ApiTokenWithPrice>(usdtCard, null))
        val myCard = goldCard(price = 19.99, tokenAddressJson = null)
        assertNull(MintCardPayment.resolve(myCard, SEEDED_MY))
        assertNull(MintCardPayment.resolve(myCard, SEEDED_USDT))
    }

    @Test
    fun paymentIsNullWhenTheStoreEntryDisagreesWithThePinnedTokenOrTheAmountIsZero() {
        val usdtCard = goldCard(price = 19.99, tokenAddressJson = "\"$USDT_ADDRESS\"")
        // 19.99 at 0 decimals would pay 20 base units and label them "20 USD₮"
        assertNull(MintCardPayment.resolve(usdtCard, SEEDED_USDT.copy(decimals = 0)))
        assertNull(
            MintCardPayment.resolve(usdtCard, SEEDED_USDT.copy(tokenAddress = MY_ADDRESS))
        )
        assertEquals(
            USDT_ADDRESS,
            MintCardPayment.resolve(usdtCard, SEEDED_USDT.copy(tokenAddress = USDT_ADDRESS))
                ?.tokenAddress
        )

        val dustCard = goldCard(price = 0.0000001, tokenAddressJson = "\"$USDT_ADDRESS\"")
        assertNull(MintCardPayment.resolve(dustCard, SEEDED_USDT))
    }

    @Test
    fun swapAmountOutIsTheShortfallPlusFivePercentInThePaymentToken() {
        val usdt = payment(goldCard(price = 10.0, tokenAddressJson = "\"$USDT_ADDRESS\""))
        assertEquals(
            BigInteger.valueOf(6_300_000L),
            usdt.swapAmountOut(BigInteger.valueOf(4_000_000L))
        )
        assertEquals(BigInteger.ZERO, usdt.swapAmountOut(BigInteger.valueOf(10_000_000L)))
    }

    private fun goldCard(price: Double, tokenAddressJson: String?): MCardInfo {
        val tokenAddressField = tokenAddressJson?.let { ""","tokenAddress":$it""" } ?: ""
        val json = """{"gold":{"all":10,"notMinted":5,"price":$price$tokenAddressField}}"""
        return checkNotNull(MCardsInfo.fromJson(JSONObject(json))?.get(ApiMwCardType.GOLD))
    }

    private fun payment(cardInfo: MCardInfo): MintCardPayment<ApiTokenWithPrice> {
        val token = when (cardInfo.paymentToken) {
            MintCardPaymentToken.USDT -> SEEDED_USDT
            MintCardPaymentToken.GRAM -> token("ton:native", "GRAM", 9)
            null -> null
        }
        return checkNotNull(MintCardPayment.resolve(cardInfo, token))
    }

    private companion object {
        const val MY_ADDRESS = "EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w"
        const val USDT_ADDRESS = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs"

        // As `DefaultTokens` seeds the store: without an address
        val SEEDED_MY = token("ton:$MY_ADDRESS", "MY", 9)
        val SEEDED_USDT = token(TON_USDT_TOKEN_ID, "USD₮", 6)

        fun token(tokenId: String, symbol: String, decimals: Int) = ApiTokenWithPrice(
            name = symbol,
            symbol = symbol,
            tokenId = tokenId,
            decimals = decimals,
            chain = "ton",
            priceUsd = null,
            percentChange24h = null
        )
    }

    // 0.03 USD₮ is what `/diesel/estimate` quotes for a jetton transfer
    private val availableDiesel = MTransferDiesel(
        status = MDieselStatus.AVAILABLE,
        realFee = BigInteger.valueOf(3_000_000),
        remainingFee = BigInteger.ZERO,
        nativeAmount = BigInteger.valueOf(18_000_000),
        amount = BigInteger.valueOf(30_000)
    )
    private val gaslessFee = MExplainedTransferFee(
        isGasless = true,
        fullFee = null,
        realFee = null,
        canTransferFullBalance = false
    )

    private fun step(
        diesel: MTransferDiesel?,
        explainedFee: MExplainedTransferFee? = null,
        error: MApiAnyDisplayError? = null
    ) = MintCardGaslessStep.from(
        MApiCheckTransactionDraftResult(
            fee = null, realFee = null, addressName = null, isScam = null, resolvedAddress = null,
            isToAddressNew = null, isBounceable = null, isMemoRequired = null,
            error = error, diesel = diesel, explainedFee = explainedFee
        )
    )

    @Test
    fun aWalletShortOfTonPaysTheFeeInTheTokenWhenTheDieselIsAvailable() {
        assertEquals(
            MintCardGaslessStep.SubmitGasless(availableDiesel, gaslessFee),
            step(availableDiesel, gaslessFee)
        )
        val usdt = payment(goldCard(price = 19.99, tokenAddressJson = "\"$USDT_ADDRESS\""))
        val options = usdt.transferOptions(
            "0-mainnet",
            ApiMwCardType.GOLD,
            "token",
            MintCardGaslessStep.SubmitGasless(availableDiesel, gaslessFee)
        )
        assertEquals(ApiMwCardType.GOLD, options.mintCardType)
        assertEquals(USDT_ADDRESS, options.tokenAddress)
        assertEquals(BigInteger.valueOf(19_990_000), options.amount)
        assertEquals(BigInteger.valueOf(30_000), options.dieselAmount)
        assertEquals(true, options.isGasless)
        val stars = availableDiesel.copy(status = MDieselStatus.STARS_FEE, amount = BigInteger.TWO)
        assertTrue(step(stars, gaslessFee) is MintCardGaslessStep.SubmitGasless)
    }

    @Test
    fun aWalletShortOfTonIsToldWhatStopsTheGaslessMint() {
        val short = MApiAnyDisplayError.INSUFFICIENT_BALANCE
        assertEquals(
            MintCardGaslessStep.InsufficientForGaslessFee(BigInteger.valueOf(30_000)),
            step(availableDiesel, gaslessFee, short)
        )
        assertEquals(
            MintCardGaslessStep.InsufficientFee,
            step(availableDiesel.copy(status = MDieselStatus.NOT_AVAILABLE), error = short)
        )
        assertEquals(
            MintCardGaslessStep.AuthorizeDiesel,
            step(availableDiesel.copy(status = MDieselStatus.NOT_AUTHORIZED), error = short)
        )
        assertEquals(
            MintCardGaslessStep.AwaitingPreviousDiesel,
            step(availableDiesel.copy(status = MDieselStatus.PENDING_PREVIOUS), error = short)
        )
        assertEquals(
            MintCardGaslessStep.Error(MApiAnyDisplayError.SERVER_ERROR),
            step(null, error = MApiAnyDisplayError.SERVER_ERROR)
        )
    }

    @Test
    fun aStarsFeeThatLeavesTheTokenShortNamesNoFee() {
        val stars = availableDiesel.copy(status = MDieselStatus.STARS_FEE, amount = BigInteger.TWO)
        assertEquals(
            MintCardGaslessStep.InsufficientForGaslessFee(null),
            step(stars, gaslessFee, MApiAnyDisplayError.INSUFFICIENT_BALANCE)
        )
    }

    @Test
    fun aWalletShortOfTonGoesOnWithTonWhenTheEmulationFindsItEnough() {
        assertEquals(
            MintCardGaslessStep.Submit,
            step(availableDiesel.copy(status = MDieselStatus.NOT_AVAILABLE))
        )
    }
}
