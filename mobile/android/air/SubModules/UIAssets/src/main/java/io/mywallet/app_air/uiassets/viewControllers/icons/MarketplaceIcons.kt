package io.mywallet.app_air.uiassets.viewControllers.icons

import io.mywallet.app_air.icons.R
import io.mywallet.app_air.walletcore.models.MMarketplace

val MMarketplace.menuIconRes: Int?
    get() = when (this) {
        MMarketplace.Fragment -> R.drawable.ic_fragment
        MMarketplace.Getgems -> R.drawable.ic_getgems
        else -> null
    }
