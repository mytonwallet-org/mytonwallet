package io.mywallet.app_air.walletsdk

import com.squareup.moshi.Moshi
import io.mywallet.app_air.walletsdk.methods.SDKMoshiBuilder

object WalletSDK {
    val moshi: Moshi by lazy {
        SDKMoshiBuilder.build()
    }
}
