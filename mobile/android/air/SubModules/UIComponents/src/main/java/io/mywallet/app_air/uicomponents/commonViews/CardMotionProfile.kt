package io.mywallet.app_air.uicomponents.commonViews

import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcore.moshi.ApiMwCardBorderShineType
import io.mywallet.app_air.walletcore.moshi.ApiMwCardTextType
import io.mywallet.app_air.walletcore.moshi.ApiMwCardType
import io.mywallet.app_air.walletcore.moshi.ApiNft

internal data class CardMotionProfile(
    val custom: Boolean,
    val gram: Boolean,
    val material: Int,
    val intensity: Float,
    val black: Boolean,
    val restAngle: Float,
    val contrastLight: Boolean?
) {
    companion object {
        fun from(nft: ApiNft?): CardMotionProfile {
            val custom = nft?.isMwCard == true
            val type = nft?.metadata?.mtwCardType
            val material = when (type) {
                ApiMwCardType.BLACK -> 2
                ApiMwCardType.SILVER, ApiMwCardType.GOLD, ApiMwCardType.PLATINUM -> 1
                else -> 0
            }
            val gram = nft == null && ApplicationContextHolder.isGramApp
            val intensity = when {
                gram -> 0f
                !custom -> .28f
                type == ApiMwCardType.BLACK -> .22f
                type == ApiMwCardType.PLATINUM -> .22f
                type == ApiMwCardType.GOLD -> .48f
                else -> .62f
            }
            val angle = if (material != 0) {
                -45f
            } else {
                when (nft?.metadata?.mtwCardBorderShineType) {
                    ApiMwCardBorderShineType.UP -> -80f
                    ApiMwCardBorderShineType.DOWN -> 70f
                    ApiMwCardBorderShineType.LEFT -> -190f
                    ApiMwCardBorderShineType.RIGHT -> 10f
                    else -> -45f
                }
            }
            return CardMotionProfile(
                custom,
                gram,
                material,
                intensity,
                type == ApiMwCardType.BLACK,
                angle,
                if (custom &&
                    material == 0
                ) {
                    nft?.metadata?.mtwCardTextType == ApiMwCardTextType.DARK
                } else {
                    null
                }
            )
        }
    }
}
