package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletcore.stores.PerpsStore
import kotlin.math.abs

const val PERPS_CHAIN_HYPERLIQUID = "hyperliquid"

@JsonClass(generateAdapter = false)
enum class MApiPerpsSide(private val labelKey: String) {
    @Json(name = "long")
    LONG("Long"),

    @Json(name = "short")
    SHORT("Short");

    val title: String
        get() = LocaleController.getString(labelKey)
}

@JsonClass(generateAdapter = true)
data class MApiPerpsOpenOrder(
    val oid: String,
    val coin: String,
    val side: String,
    val limitPx: String,
    val sz: String,
    val orderType: String,
    val isTrigger: Boolean,
    val triggerPx: String,
    val reduceOnly: Boolean
)

@JsonClass(generateAdapter = true)
data class MApiPerpsAssetContext(
    val funding: String? = null,
    val openInterest: String? = null,
    val prevDayPx: String? = null,
    val dayNtlVlm: String? = null,
    val markPx: String? = null,
    val midPx: String? = null,
    val oraclePx: String? = null,
    val percentChange24h: Double? = null,
    /** Already a percentage. */
    val fundingPercent: String? = null,
    val fundingIntervalHours: Int? = null,
    val openInterestUsd: String? = null
)

/** The streamed prices of a market, which replace the ones in its context. */
@JsonClass(generateAdapter = true)
data class MApiPerpsLivePrice(
    val markPx: String,
    /** Null for a market without a two-sided book. */
    val midPx: String? = null,
    val percentChange24h: Double? = null,
    val openInterestUsd: String? = null
)

@JsonClass(generateAdapter = true)
data class MApiPerpsListedAsset(
    val id: String,
    val index: Int,
    val name: String,
    val chain: String,
    val provider: String,
    val dex: String = "",
    val symbol: String,
    val image: String? = null,
    val tintColor: String? = null,
    val szDecimals: Int = 0,
    val maxLeverage: Int = 1,
    val onlyIsolated: Boolean? = null,
    val isDelisted: Boolean? = null,
    val context: MApiPerpsAssetContext? = null,
    val displayName: String? = null,
    val label: String? = null,
    val description: String? = null,
    val keywords: List<String>? = null,
    /** Recent prices for a section's chart, when the backend sends them. */
    val sparkline: List<Double>? = null,
    /** Absent in the cached catalogue. */
    val tradingAvailability: MApiPerpsTradingAvailability? = null
) {
    val markPrice: Double?
        get() = context?.markPx?.toDoubleOrNull()

    val isRwaStock: Boolean
        get() = keywords?.contains("rwa") == true

    val isTradingUnavailable: Boolean
        get() = tradingAvailability?.isAvailable == false || isDelisted == true

    /** Change of the mark price over the last 24 hours, in percent. */
    val change24h: Double?
        get() {
            context?.percentChange24h?.let { return it }
            val price = markPrice ?: return null
            val previous = context?.prevDayPx?.toDoubleOrNull()?.takeIf { it > 0 } ?: return null
            return (price / previous - 1) * 100
        }

    val volume24h: Double
        get() = context?.dayNtlVlm?.toDoubleOrNull() ?: 0.0
}

@JsonClass(generateAdapter = true)
data class MApiPerpsLeverage(val type: String, val value: Double)

@JsonClass(generateAdapter = true)
data class MApiPerpsCumFunding(val allTime: String, val sinceOpen: String, val sinceChange: String)

@JsonClass(generateAdapter = true)
data class MApiPerpsPosition(
    val coin: String,
    val cumFunding: MApiPerpsCumFunding? = null,
    val entryPx: String? = null,
    val leverage: MApiPerpsLeverage,
    val liquidationPx: String? = null,
    val marginUsed: String,
    val positionValue: String,
    val returnOnEquity: String,
    val szi: String,
    val unrealizedPnl: String
)

/** Normalized position of the shared SDK; monetary values are USD decimal strings. */
@JsonClass(generateAdapter = true)
data class MApiPerpsNativePosition(
    val id: String,
    val assetId: String,
    val dex: String = "",
    val side: MApiPerpsSide,
    val size: String,
    val collateral: String,
    val equity: String,
    val isNearLiquidation: Boolean? = null,
    /** A ratio: `0.1` is 10%. */
    val returnOnEquity: String? = null,
    /** Positive when received. */
    val funding: String? = null,
    val raw: MApiPerpsPosition
) {
    val coin: String
        get() = raw.coin

    val asset: MApiPerpsListedAsset?
        get() = PerpsStore.assetsById[assetId]

    val symbol: String
        get() = asset?.symbol ?: coin

    val image: String?
        get() = asset?.image

    val markPrice: Double?
        get() = asset?.markPrice

    val leverage: Int
        get() = raw.leverage.value.toInt()

    val sideText: String
        get() = "${side.title} ${leverage}x"

    val sizeAmount: Double
        get() = size.toDoubleOrNull() ?: 0.0

    /** Invested margin plus unrealized PnL. */
    val value: Double
        get() = equity.toDoubleOrNull() ?: 0.0

    /** Notional value of the position. */
    val positionValue: Double
        get() = raw.positionValue.toDoubleOrNull() ?: 0.0

    val pnl: Double
        get() = raw.unrealizedPnl.toDoubleOrNull() ?: 0.0

    val pnlPercent: Double
        get() = (returnOnEquity?.toDoubleOrNull() ?: 0.0) * 100

    val invested: Double
        get() = collateral.toDoubleOrNull() ?: 0.0

    val entryPrice: Double?
        get() = raw.entryPx?.toDoubleOrNull()

    val liquidationPrice: Double?
        get() = raw.liquidationPx?.toDoubleOrNull()

    val fundingReceived: Double?
        get() = funding?.toDoubleOrNull()
}

/** A backend Futures group; its assets are resolved against the trading catalogue. */
@JsonClass(generateAdapter = true)
data class MApiPerpsMarketSection(
    val id: String,
    val title: String,
    /** `largeHorizontal`, `grid` or `rows`. */
    val layout: String,
    val limit: Int? = null,
    val mobileLimit: Int? = null,
    /** The backend has markets beyond those it sent. */
    val hasMore: Boolean = false,
    val assets: List<MApiPerpsListedAsset> = emptyList()
) {
    /** Markets shown before Show All. */
    val displayLimit: Int
        get() = (mobileLimit ?: limit ?: assets.size).coerceAtLeast(1)

    val visibleAssets: List<MApiPerpsListedAsset>
        get() = assets.take(displayLimit)

    val hasHiddenAssets: Boolean
        get() = assets.size > displayLimit

    val showsSeeAll: Boolean
        get() = hasMore || hasHiddenAssets
}

@JsonClass(generateAdapter = true)
data class MApiPerpsLeverageEstimate(val leverage: Int, val liquidationPrice: String? = null)

/** What a deposit needs on Arbitrum; amounts are decimal strings. */
@JsonClass(generateAdapter = true)
data class MApiPerpsFundingRequirements(
    val requiredUsdc: String,
    /** Paymaster cost in USDC when the deposit is gasless. `"0"` when the wallet pays gas in ETH. */
    val requiredGasUsdc: String = "0",
    val requiredEth: String,
    /** Approximate USD value of [requiredEth]. */
    val requiredEthUsd: String,
    val needsUsdc: Boolean,
    val needsEth: Boolean,
    /** The most a new order can post as margin, after the fees it pays. */
    val availableCollateral: String? = null,
    val usdcBalance: String? = null,
    val ethBalance: String? = null
)

/** `reason` is a localization key. */
@JsonClass(generateAdapter = true)
data class MApiPerpsTradingAvailability(val isAvailable: Boolean, val reason: String? = null)

/** The markets catalogue as cached between launches. */
@JsonClass(generateAdapter = true)
data class MApiPerpsCatalogue(
    val assets: List<MApiPerpsListedAsset> = emptyList(),
    val marketSections: List<MApiPerpsMarketSection>? = null,
    val onboarding: MApiPerpsOnboarding? = null
)

@JsonClass(generateAdapter = true)
data class MApiPerpsMarketSnapshot(
    val assets: List<MApiPerpsListedAsset> = emptyList(),
    val marketSections: List<MApiPerpsMarketSection>? = null,
    /** Zero when unknown. */
    val assetsFetchedAt: Long = 0,
    val onboarding: MApiPerpsOnboarding? = null
)

/** Read leniently. */
@JsonClass(generateAdapter = true)
data class MApiPerpsOnboarding(val stories: List<MApiPerpsOnboardingStory> = emptyList())

@JsonClass(generateAdapter = true)
data class MApiPerpsOnboardingStory(
    val id: String,
    /** HEVC. */
    val url: String,
    /** 8-bit H.264 copy of [url]. */
    val h264Url: String? = null,
    /** First frame of [url]. */
    val preview: String,
    /** Seconds. */
    val duration: Double,
    val bytes: Long
)

@JsonClass(generateAdapter = true)
data class MApiPerpsSnapshot(
    val assets: List<MApiPerpsListedAsset> = emptyList(),
    /** Absent on an older backend; an empty list shows no sections. */
    val marketSections: List<MApiPerpsMarketSection>? = null,
    /** Zero when unknown. */
    val assetsFetchedAt: Long = 0,
    val onboarding: MApiPerpsOnboarding? = null,
    val positions: List<MApiPerpsNativePosition> = emptyList(),
    val totalEquity: String = "0",
    val totalPnl: String = "0",
    /** A ratio: `0.1` is 10%. */
    val totalReturnOnEquity: String? = null,
    val timestamp: Long = 0,
    /** Books that failed to load; the totals then miss their positions. */
    val unavailableDexs: List<String> = emptyList(),
    val tradingAvailability: MApiPerpsTradingAvailability? = null,
    /** Free USDC on Hyperliquid. */
    val balanceWithdrawal: MApiPerpsBalanceWithdrawal? = null,
    /** Free USDC in the withdrawal source when it is below the minimum. */
    val belowMinimumWithdrawalBalance: String? = null,
    /** Hyperliquid USDC each book can post as margin; `""` is the native book. */
    val spendableUsdcByDex: Map<String, String>? = null
) {
    /** A closed position can stay listed with zero size. */
    val openPositions: List<MApiPerpsNativePosition>
        get() = positions.filter { it.sizeAmount != 0.0 }

    val totalEquityAmount: Double
        get() = totalEquity.toDoubleOrNull() ?: 0.0

    val totalPnlAmount: Double
        get() = totalPnl.toDoubleOrNull() ?: 0.0

    val totalPnlPercent: Double
        get() = (totalReturnOnEquity?.toDoubleOrNull() ?: 0.0) * 100
}

@JsonClass(generateAdapter = true)
data class MApiPerpsFillLiquidation(val markPx: String? = null, val method: String? = null)

@JsonClass(generateAdapter = true)
data class MApiPerpsActivityDeposit(
    val grossAmount: String,
    val bridgeFee: String? = null,
    val creditedAmount: String? = null,
    /** Chain `txHash` was broadcast on. Arbitrum for a CCTP burn, the origin chain for Near Intents. */
    val chain: String? = null,
    val txHash: String? = null,
    /** 1Click swap id of a Near Intents deposit */
    val correlationId: String? = null,
    /** The address a Near Intents deposit was sent to. The SDK matches the transfer of the wallet by it. */
    val depositAddress: String? = null,
    val depositMemo: String? = null
)

@JsonClass(generateAdapter = true)
data class MApiPerpsActivityWithdrawal(
    val amount: String,
    val bridgeFee: String? = null,
    val receivedAmount: String? = null,
    val status: String? = null,
    val txHash: String? = null
)

/** Fees of one trade; [total] includes the bridge fee. */
@JsonClass(generateAdapter = true)
data class MApiPerpsFees(val trading: String? = null, val total: String)

enum class MApiPerpsActivityType(
    val titleKey: String,
    val detailsTitleKey: String,
    val paymentKey: String?
) {
    OPENED("\$perps_activity_opened", "Position Opened", "You Pay"),
    INCREASED("\$perps_activity_increased", "Position Increased", "You Paid"),
    REDUCED("\$perps_activity_reduced", "Position Reduced", "You Received"),
    CLOSED("\$perps_activity_closed", "Position Closed", "You Receive"),
    LIQUIDATED("\$perps_activity_liquidated", "Position Liquidated", null)
}

/** A backend trade activity, or a Hyperliquid fill the SDK classified. */
@JsonClass(generateAdapter = true)
data class MApiPerpsFill(
    val activityId: String? = null,
    val coin: String,
    val tid: Long? = null,
    val oid: Long? = null,
    val time: Long,
    val px: String? = null,
    /** SDK trade size; Hyperliquid venue fills use [sz]. */
    val size: String? = null,
    val sz: String? = null,
    val side: String? = null,
    val dir: String? = null,
    val startPosition: String? = null,
    val closedPnl: String? = null,
    val fee: String? = null,
    val feeToken: String = "USDC",
    val leverage: Int? = null,
    /** Margin before and after this trade; backend activities only. */
    val collateralBefore: String? = null,
    val collateralAfter: String? = null,
    val receiptFees: MApiPerpsFees? = null,
    val deposit: MApiPerpsActivityDeposit? = null,
    val withdrawal: MApiPerpsActivityWithdrawal? = null,
    /** `opened`, `increased`, `reduced`, `closed` or `liquidated`. */
    val eventKind: String? = null,
    /** A reduction that a liquidation forced. The rest of the position stays open, unlike after `liquidated`. */
    val isPartialLiquidation: Boolean? = null,
    val positionSide: MApiPerpsSide? = null,
    val netPnl: String? = null,
    /** Executed size × price, not margin. */
    val notional: String? = null,
    val sizeBefore: String? = null,
    val sizeAfter: String? = null,
    val notionalBefore: String? = null,
    val notionalAfter: String? = null,
    val previousNotional: String? = null,
    val positionNotional: String? = null,
    val entryPrice: String? = null,
    /** Only when the fills reach back to the position's open. */
    val positionOpenedAt: Long? = null,
    /** A journal row that failed and has no Hyperliquid fill. A venue fill leaves this unset. */
    val status: String? = null,
    val liquidation: MApiPerpsFillLiquidation? = null
) {
    /** `tid` alone is not unique across coins and times. */
    val identity: String
        get() = activityId ?: "$time:$coin:$tid"

    val isFailed: Boolean
        get() = status == "failed"

    val asset: MApiPerpsListedAsset?
        get() = PerpsStore.assetsByCoin[coin]

    val symbol: String
        get() = asset?.symbol ?: coin

    val name: String
        get() = asset?.displayName ?: asset?.symbol ?: coin

    val resolvedSide: MApiPerpsSide
        get() = positionSide ?: if (dir.orEmpty().substringAfter(" > ").contains("Short")) {
            MApiPerpsSide.SHORT
        } else {
            MApiPerpsSide.LONG
        }

    val price: Double?
        get() = px?.toDoubleOrNull()

    private fun sizeAmount(): Double = size?.toDoubleOrNull() ?: sz?.toDoubleOrNull() ?: 0.0

    private fun startSize(): Double = abs(startPosition?.toDoubleOrNull() ?: 0.0)

    /** The SDK classifies fills whose history proves it; the rest follow Hyperliquid's `dir`. */
    val activityType: MApiPerpsActivityType
        get() = when (eventKind) {
            "opened" -> MApiPerpsActivityType.OPENED

            "increased" -> MApiPerpsActivityType.INCREASED

            "reduced" -> MApiPerpsActivityType.REDUCED

            "closed" -> MApiPerpsActivityType.CLOSED

            "liquidated" -> MApiPerpsActivityType.LIQUIDATED

            else -> when {
                liquidation != null -> MApiPerpsActivityType.LIQUIDATED

                dir.orEmpty().contains(" > ") || dir.orEmpty().startsWith("Open") ->
                    if (startSize() == 0.0 || dir.orEmpty().contains(" > ")) {
                        MApiPerpsActivityType.OPENED
                    } else {
                        MApiPerpsActivityType.INCREASED
                    }

                sizeAmount() >= startSize() -> MApiPerpsActivityType.CLOSED

                else -> MApiPerpsActivityType.REDUCED
            }
        }

    /** Closes and liquidations show their profit or loss rather than an amount. */
    val isResult: Boolean
        get() = activityType == MApiPerpsActivityType.CLOSED ||
            activityType == MApiPerpsActivityType.LIQUIDATED

    private fun fillNotional(): Double =
        notional?.toDoubleOrNull() ?: price?.let { sizeAmount() * it } ?: 0.0

    private fun previousNotionalAmount(): Double? = notionalBefore?.toDoubleOrNull()
        ?: previousNotional?.toDoubleOrNull()
        ?: startPosition?.toDoubleOrNull()?.let { start -> price?.let { abs(start) * it } }

    private fun positionNotionalAmount(): Double? = notionalAfter?.toDoubleOrNull()
        ?: positionNotional?.toDoubleOrNull()

    /** The position's notional after the trade, or the profit or loss of a [isResult] one. */
    val amount: Double
        get() {
            val previous = previousNotionalAmount()
            return when (activityType) {
                MApiPerpsActivityType.OPENED -> fillNotional()

                MApiPerpsActivityType.INCREASED -> if (previous == null) {
                    fillNotional()
                } else {
                    positionNotionalAmount() ?: (previous + fillNotional())
                }

                MApiPerpsActivityType.REDUCED -> if (previous == null) {
                    fillNotional()
                } else {
                    positionNotionalAmount() ?: (previous - fillNotional())
                }

                MApiPerpsActivityType.CLOSED, MApiPerpsActivityType.LIQUIDATED ->
                    netPnl?.toDoubleOrNull() ?: closedPnl?.toDoubleOrNull() ?: 0.0
            }
        }

    val previousAmount: Double?
        get() = when (activityType) {
            MApiPerpsActivityType.INCREASED, MApiPerpsActivityType.REDUCED ->
                previousNotionalAmount()

            else -> null
        }

    val positionSize: Double?
        get() = if (isResult) {
            notionalBefore ?: previousNotional
        } else {
            notionalAfter ?: positionNotional
        }?.toDoubleOrNull()

    /** Executed size × price, shown as "Trade Size" where the position size is unknown. */
    val tradeSize: Double?
        get() = notional?.toDoubleOrNull()?.takeIf { it >= 0 }

    /** Margin after the trade, when the backend states it. */
    val margin: Double?
        get() = collateralAfter?.toDoubleOrNull()

    val previousMargin: Double?
        get() = collateralBefore?.toDoubleOrNull()
            ?.takeIf { activityType != MApiPerpsActivityType.OPENED }

    val payment: String?
        get() {
            val amount = deposit?.grossAmount ?: withdrawal?.let {
                if (it.status == WITHDRAWAL_COMPLETED) it.receivedAmount else return "—"
            }
            return amount?.toDoubleOrNull()?.toString(
                PAYMENT_DECIMALS,
                "USDC",
                PAYMENT_DECIMALS,
                smartDecimals = true,
                forceCurrencyToRight = true
            )
        }

    /** Profit or loss realized by a reduction, close or liquidation, after trading fees when known. */
    val realizedPnl: Double?
        get() = netPnl?.toDoubleOrNull() ?: closedPnl?.toDoubleOrNull()

    val closingValue: Double?
        get() = withdrawal?.takeIf {
            isResult && it.status == WITHDRAWAL_COMPLETED
        }?.receivedAmount?.toDoubleOrNull()

    val feeAmount: Double?
        get() = receiptFees?.total?.toDoubleOrNull() ?: fee?.toDoubleOrNull()

    val transferId: String?
        get() = deposit?.txHash ?: withdrawal?.txHash

    /** Chain of a deposit hash. A withdrawal stays on Arbitrum. */
    val transferChain: String?
        get() = deposit?.chain.takeIf { !deposit?.txHash.isNullOrEmpty() }

    val entryPriceAmount: Double?
        get() = entryPrice?.toDoubleOrNull()

    val badgeText: String
        get() = leverage?.let { "${it}x ${resolvedSide.title}" } ?: resolvedSide.title

    /** The trade size in the header of a trade whose margin is unknown. */
    val headerTradeSize: Double?
        get() = tradeSize?.takeIf { !isResult && margin == null }

    /**
     * Whether the venue's numbers of the trade are here. A fill built from a row of the wallet feed
     * ([PerpsStore.fillOf]) has none until the history brings the trade itself.
     */
    internal val isReported: Boolean
        get() = px != null || notional != null || netPnl != null || closedPnl != null

    /**
     * Margin after the trade, the closing value of a close, or the profit or loss of a [isResult] one. Nothing for a
     * trade the venue has not reported.
     */
    val headerAmount: Double?
        get() = when {
            !isResult -> margin ?: headerTradeSize ?: amount.takeIf { isReported }

            activityType == MApiPerpsActivityType.CLOSED ->
                closingValue
                    ?: amount.takeIf { isReported }

            else -> amount.takeIf { isReported }
        }

    val title: String
        get() = LocaleController.getStringWithKeyValues(
            if (isPartialLiquidation == true) {
                "\$perps_activity_partially_liquidated"
            } else {
                activityType.titleKey
            },
            listOf("%asset%" to symbol)
        )

    val detailsTitle: String
        get() = LocaleController.getString(
            if (isPartialLiquidation == true) {
                "Position Partially Liquidated"
            } else {
                activityType.detailsTitleKey
            }
        )

    private companion object {
        const val PAYMENT_DECIMALS = 4
        const val WITHDRAWAL_COMPLETED = "completed"
    }
}

/** One page of the account's activity, newest first. */
@JsonClass(generateAdapter = true)
data class MApiPerpsActivityHistory(
    val fills: List<MApiPerpsFill> = emptyList(),
    /** Continues with older activity; absent on the last page. */
    val nextCursor: String? = null,
    /** Any trade exists, rendered or not. */
    val hasActivity: Boolean = false
)

@JsonClass(generateAdapter = true)
data class MApiPerpsAssetDetail(val history: MApiPerpsActivityHistory)

/** What the user entered; the SDK resolves it into a quote. */
@JsonClass(generateAdapter = true)
data class MApiPerpsDraftRequest(
    val assetId: String,
    val side: MApiPerpsSide,
    val amount: String,
    /** `currency` for USD collateral, `asset` for the leveraged asset quantity. */
    val unit: String,
    val leverage: Int,
    /** The amount is the target total collateral of the existing position. */
    val editing: Boolean? = null,
    val close: Boolean? = null,
    val fraction: Int? = null,
    val reset: Boolean? = null,
    /**
     * [PERPS_FUNDING_BALANCE] pays from Hyperliquid.
     * Absent and [PERPS_FUNDING_BRIDGE] pay by a CCTP deposit.
     */
    val funding: String? = null,
    /** Origin token of a Near Intents open or increase. `amount` stays the USDC collateral. */
    val depositFrom: MApiPerpsNearDeposit? = null,
    /** Changes leverage at the current position size. */
    val leverageOnly: Boolean? = null
)

/** Origin token sent to `from` on a Near Intents perps deposit. */
@JsonClass(generateAdapter = true)
data class MApiPerpsNearDeposit(
    val tokenId: String,
    val symbol: String,
    val decimals: Int,
    val blockchain: String,
    val contract: String? = null
)

/** A token from `perpsGetDepositAssets`. */
@JsonClass(generateAdapter = true)
data class MApiPerpsDepositAsset(
    val tokenId: String,
    val symbol: String,
    val name: String,
    val decimals: Int,
    val blockchain: String,
    val contract: String? = null,
    val image: String = "",
    val priceUsd: Double = 0.0
) {
    fun toNearDeposit() = MApiPerpsNearDeposit(tokenId, symbol, decimals, blockchain, contract)
}

/** Origin amount of a Near Intents quote. `amountOut` is the USDC credited. */
@JsonClass(generateAdapter = true)
data class MApiPerpsNearIntents(
    val tokenId: String,
    val symbol: String,
    val decimals: Int,
    val blockchain: String,
    val contract: String? = null,
    val amountIn: String,
    val amountOut: String
)

/** A reviewed order, held by the SDK for 60 seconds. */
@JsonClass(generateAdapter = true)
data class MApiPerpsQuote(
    val id: String,
    val accountId: String,
    val assetId: String,
    /** `open`, `increase`, `reduce`, `close`, `leverage` or `unchanged`. */
    val kind: String,
    val side: MApiPerpsSide,
    val leverage: Int,
    val isCross: Boolean = false,
    val inputAmount: String,
    val collateral: String,
    val previousCollateral: String? = null,
    val previousLeverage: Double? = null,
    val estimatedCollateral: String? = null,
    /** Deposit left free on Hyperliquid after margin and fees. */
    val estimatedRemainingCollateral: String? = null,
    val equity: String? = null,
    val profitLoss: String? = null,
    val returnOnEquity: String? = null,
    val size: String,
    val previousSize: String? = null,
    val notional: String,
    val previousNotional: String? = null,
    val markPrice: String,
    val entryPrice: String? = null,
    /** The current position's, not the reviewed target's. */
    val liquidationPrice: String? = null,
    val estimatedLiquidationPrice: String? = null,
    /** Gross Arbitrum USDC paid with the bridge fee, or the margin taken from Hyperliquid. */
    val paymentAmount: String,
    val estimatedBalanceCharge: String? = null,
    /** `pending` until the released margin of a reduce or close is known. */
    val receiveStatus: String? = null,
    val estimatedReceiveAmount: String? = null,
    /** Set when the order deposits; `needsUsdc`/`needsEth` are false on a prepared quote. */
    val fundingRequirements: MApiPerpsFundingRequirements? = null,
    val bridgeFee: String,
    /** Absent when rates are unavailable; fees are then known at execution. */
    val estimatedFees: MApiPerpsFees? = null,
    /** Arbitrum gas of a wallet deposit, apart from [estimatedFees]. */
    val estimatedNetworkFeeEth: String? = null,
    val estimatedNetworkFeeUsd: String? = null,
    val switchesToUnified: Boolean? = null,
    /**
     * [PERPS_FUNDING_BALANCE] from Hyperliquid. [PERPS_FUNDING_NEAR] from an origin-token swap.
     * A CCTP deposit leaves this absent; [PERPS_FUNDING_BRIDGE] is not a quote value.
     */
    val funding: String? = null,
    val nearIntents: MApiPerpsNearIntents? = null,
    val expiresAt: Long,
    val createdAt: Long
) {
    val chargedAmount: String
        get() = estimatedBalanceCharge ?: paymentAmount
}

/** A snapshot preview, or a prepared review with [id]. */
@JsonClass(generateAdapter = true)
data class MApiPerpsBalanceWithdrawal(
    val balance: String,
    /** Includes the bridge fee. */
    val amount: String,
    val bridgeFee: String,
    val firstTransferFee: String? = null,
    val receiveAmount: String,
    val id: String? = null,
    val accountId: String? = null,
    val destination: String? = null,
    val expiresAt: Long? = null
)

/** Progress of a reviewed order; clients persist it to recover after a restart. */
@JsonClass(generateAdapter = true)
data class MApiPerpsOperation(
    val id: String,
    val accountId: String,
    val assetId: String,
    val kind: String,
    /** `running`, `completed`, `partial`, `unknown` or `failed`. */
    val state: String,
    /** `preparing`, `deposit`, `trade`, `withdrawal` or `finished`. */
    val stage: String,
    val createdAt: Long,
    val depositTxHash: String? = null,
    /** Chain of [depositTxHash]. Arbitrum for CCTP, the origin chain for Near Intents. */
    val depositChain: String? = null,
    val acknowledgedAt: Long? = null,
    val orderId: Long? = null,
    /** Kept so that reconciling a restored record can tell a partial fill. */
    val submittedOrderSize: String? = null,
    val orderStatus: String? = null,
    val filledSize: String? = null,
    val positionSize: String? = null,
    val averagePrice: String? = null,
    val withdrawalAmount: String? = null,
    val withdrawalRequestedAmount: String? = null,
    val error: String? = null,
    val balanceWithdrawal: MApiPerpsBalanceWithdrawal? = null,
    /** Journal activity of a balance withdrawal, whose bridge status the SDK reads. */
    val bridgeActivityId: String? = null,
    /** The reviewed values a restored reduce needs; kept when SDK progress replaces this record. */
    val reviewedQuote: MApiPerpsQuote? = null,
    /** Bridge status of a balance withdrawal: `pending`, `completed` or [PERPS_BRIDGE_UNTRACKED]. Kept by the client. */
    val bridgeStatus: String? = null,
    /** When a balance withdrawal arrived or failed, for hiding its banner a day later. Kept by the client. */
    val finishedAt: Long? = null
) {
    /** Still saved for recovery and reconciled. */
    val isUnresolved: Boolean
        get() = state != PERPS_OPERATION_COMPLETED && state != PERPS_OPERATION_FAILED

    val isUnseenPartialFill: Boolean
        get() = state == PERPS_OPERATION_COMPLETED && error == PERPS_PARTIAL_FILL_ERROR

    /** A withdrawal Hyperliquid refused, so its USDC stayed on Futures. */
    val isRejectedWithdrawal: Boolean
        get() = state == PERPS_OPERATION_FAILED &&
            error?.startsWith(PERPS_WITHDRAWAL_REJECTED_ERROR) == true

    /** An order this process is still sending, or a withdrawal that can still be retried. */
    val blocksTrading: Boolean
        get() = state == PERPS_OPERATION_RUNNING || state == PERPS_OPERATION_PARTIAL
}

const val PERPS_OPERATION_COMPLETED = "completed"
const val PERPS_OPERATION_FAILED = "failed"
const val PERPS_OPERATION_PARTIAL = "partial"
const val PERPS_OPERATION_RUNNING = "running"
const val PERPS_OPERATION_UNKNOWN = "unknown"
const val PERPS_BRIDGE_COMPLETED = "completed"
const val PERPS_BRIDGE_PENDING = "pending"

/** The backend does not track this withdrawal's bridge, like [PERPS_BRIDGE_UNTRACKED]. */
const val PERPS_BRIDGE_UNAVAILABLE = "unavailable"

/** Client-side: the backend answered without a bridge status, so it does not track this withdrawal. */
const val PERPS_BRIDGE_UNTRACKED = "untracked"
const val PERPS_PARTIAL_FILL_ERROR = "PerpsPartialFill"
const val PERPS_WITHDRAWAL_REJECTED_ERROR = "PerpsWithdrawalRejected"

const val PERPS_QUOTE_OPEN = "open"
const val PERPS_QUOTE_INCREASE = "increase"
const val PERPS_QUOTE_REDUCE = "reduce"
const val PERPS_QUOTE_CLOSE = "close"
const val PERPS_QUOTE_LEVERAGE = "leverage"
const val PERPS_QUOTE_UNCHANGED = "unchanged"
const val PERPS_QUOTE_WITHDRAW = "withdraw"
const val PERPS_BALANCE_WITHDRAWAL_ASSET_ID = "USDC"

const val PERPS_LAYOUT_LARGE_HORIZONTAL = "largeHorizontal"
const val PERPS_LAYOUT_GRID = "grid"
const val PERPS_LAYOUT_ROWS = "rows"

const val PERPS_UNIT_CURRENCY = "currency"
const val PERPS_FUNDING_BRIDGE = "bridge"
const val PERPS_FUNDING_BALANCE = "balance"
const val PERPS_FUNDING_NEAR = "nearIntents"

/** Token that funds perps and receives their payouts: USDC on Arbitrum, bridged to Hyperliquid. */
const val PERPS_PAYMENT_TOKEN_ID = "arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831"
