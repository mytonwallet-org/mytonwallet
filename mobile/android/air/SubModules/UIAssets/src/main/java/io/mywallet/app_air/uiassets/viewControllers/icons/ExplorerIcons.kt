package io.mywallet.app_air.uiassets.viewControllers.icons

import io.mywallet.app_air.icons.R
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchainExplorer

val MBlockchainExplorer.menuIconRes: Int?
    get() = when (this) {
        MBlockchainExplorer.TONSCAN -> R.drawable.ic_tonscan
        else -> null
    }
