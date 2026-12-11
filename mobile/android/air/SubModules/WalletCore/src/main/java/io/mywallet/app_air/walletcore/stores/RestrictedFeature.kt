package io.mywallet.app_air.walletcore.stores

/** Names the backend uses in `restrictedFeatures`; a name it sends that is not listed here is ignored */
enum class RestrictedFeature(val value: String) {
    DEX_SWAP("dexSwap"),
    CROSS_CHAIN_SWAP("crossChainSwap"),
    CEX_SWAP("cexSwap"),
    CARD_ON_RAMP("cardOnRamp"),
    RUB_ON_RAMP("rubOnRamp"),
    OFF_RAMP("offRamp"),
    NFT_PURCHASE("nftPurchase"),
    EXPLORE_SITES("exploreSites")
}
