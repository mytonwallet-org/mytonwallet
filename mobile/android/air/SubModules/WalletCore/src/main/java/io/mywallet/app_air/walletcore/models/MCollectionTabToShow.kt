package io.mywallet.app_air.walletcore.models

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcontext.models.ICollectionTab
import io.mywallet.app_air.walletcore.WalletCore
import org.json.JSONObject

@JsonClass(generateAdapter = true)
data class MCollectionTabToShow(
    override val chain: String = "ton",
    override val address: String,
    val name: String
) : ICollectionTab {

    companion object {
        fun fromJson(jsonObject: JSONObject): MCollectionTabToShow? {
            val adapter = WalletCore.moshi.adapter(MCollectionTabToShow::class.java)
            return adapter.fromJson(jsonObject.toString())
        }
    }

    fun toDictionary(): JSONObject {
        val adapter = WalletCore.moshi.adapter(MCollectionTabToShow::class.java)
        return JSONObject(adapter.toJson(this))
    }
}
