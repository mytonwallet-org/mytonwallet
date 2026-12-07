package io.mywallet.app_air.uifutures.viewControllers.futures.helpers

import io.mywallet.app_air.uimarket.viewControllers.market.MarketSection
import io.mywallet.app_air.uimarket.viewControllers.market.MarketToken
import io.mywallet.app_air.walletcore.moshi.MApiMarketAsset
import io.mywallet.app_air.walletcore.moshi.MApiMarketSection
import io.mywallet.app_air.walletcore.moshi.MApiMarketSectionLayout
import io.mywallet.app_air.walletcore.moshi.MApiPerpsListedAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsMarketSection
import io.mywallet.app_air.walletcore.moshi.PERPS_LAYOUT_GRID
import io.mywallet.app_air.walletcore.moshi.PERPS_LAYOUT_LARGE_HORIZONTAL
import java.math.BigDecimal
import java.math.RoundingMode

private const val MARKET_TOKEN_ID_PREFIX = "perps:"
private const val CHANGE_DECIMALS = 2

/** The section in the Market screen's format, for its card and grid layouts. */
internal val MApiPerpsMarketSection.marketSection: MarketSection
    get() {
        val marketAssets = assets.map { it.toMarketAsset() }
        return MarketSection(
            MApiMarketSection(
                id = id,
                title = title,
                layout = when (layout) {
                    PERPS_LAYOUT_LARGE_HORIZONTAL -> MApiMarketSectionLayout.LARGE_HORIZONTAL
                    PERPS_LAYOUT_GRID -> MApiMarketSectionLayout.GRID
                    else -> MApiMarketSectionLayout.ROWS
                },
                limit = displayLimit,
                hasMore = hasMore,
                assets = marketAssets
            ),
            marketAssets.map { MarketToken(it, it, isPricedInUsd = true) }
        )
    }

/** The coin of a market shown as a Market screen token. */
internal val MarketToken.futuresCoin: String?
    get() = id.takeIf {
        it.startsWith(MARKET_TOKEN_ID_PREFIX)
    }?.removePrefix(MARKET_TOKEN_ID_PREFIX)

/** Priced in USD, as every Futures amount is. */
private fun MApiPerpsListedAsset.toMarketAsset() = MApiMarketAsset(
    tokenId = MARKET_TOKEN_ID_PREFIX + name,
    name = displayName ?: symbol,
    symbol = symbol,
    image = image,
    keywords = keywords,
    price = markPrice,
    percentChange24h = change24h?.let {
        BigDecimal.valueOf(it).setScale(CHANGE_DECIMALS, RoundingMode.HALF_UP).toDouble()
    },
    sparkline = sparkline?.takeIf { it.size > 1 },
    tintColor = tintColor
)
