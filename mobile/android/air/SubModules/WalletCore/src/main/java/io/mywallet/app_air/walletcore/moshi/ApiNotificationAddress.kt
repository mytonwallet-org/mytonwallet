package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain

@JsonClass(generateAdapter = true)
data class ApiNotificationAddress(val title: String?, val address: String, val chain: MBlockchain)
