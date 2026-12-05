package io.mywallet.app_air.walletcore.models

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.WalletCore
import org.json.JSONObject

@JsonClass(generateAdapter = true)
data class NftCollection(val address: String, val name: String) {
    companion object {
        const val TELEGRAM_GIFTS_SUPER_COLLECTION = "super:telegram-gifts"

        fun fromJson(jsonObject: JSONObject): NftCollection? {
            val adapter = WalletCore.moshi.adapter(NftCollection::class.java)
            return adapter.fromJson(jsonObject.toString())
        }
    }

    fun toDictionary(): JSONObject {
        val adapter = WalletCore.moshi.adapter(NftCollection::class.java)
        return JSONObject(adapter.toJson(this))
    }
}
