package io.mywallet.app_air.walletcore.models

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.WalletCore
import org.json.JSONObject

@JsonClass(generateAdapter = true)
data class MSavedAddress(
    val address: String,
    var name: String,
    val chain: String,
    val domain: String? = null,
    @Transient val accountId: String? = null
) {

    companion object {
        fun fromJson(jsonObject: JSONObject): MSavedAddress? {
            val adapter = WalletCore.moshi.adapter(MSavedAddress::class.java)
            return adapter.fromJson(jsonObject.toString())
        }
    }

    fun toDictionary(): JSONObject {
        val adapter = WalletCore.moshi.adapter(MSavedAddress::class.java)
        return JSONObject(adapter.toJson(this))
    }

    val isAccountAddress: Boolean
        get() {
            return accountId != null
        }
}
