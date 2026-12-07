package io.mywallet.app_air.walletcore.models

import com.squareup.moshi.JsonClass
import org.json.JSONObject

@JsonClass(generateAdapter = true)
data class AccountMfa(val address: String, val user: User? = null) {
    @JsonClass(generateAdapter = true)
    data class User(
        val id: String? = null,
        val name: String,
        val username: String? = null,
        val avatarUrl: String? = null
    ) {
        val jsonObject: JSONObject
            get() = JSONObject().apply {
                id?.let { put("id", it) }
                put("name", name)
                username?.let { put("username", it) }
                avatarUrl?.let { put("avatarUrl", it) }
            }

        companion object {
            fun fromJson(json: JSONObject): User = User(
                id = json.optString("id").takeIf { it.isNotEmpty() },
                name = json.optString("name"),
                username = json.optString("username").takeIf { it.isNotEmpty() },
                avatarUrl = json.optString("avatarUrl").takeIf { it.isNotEmpty() }
            )
        }
    }

    val jsonObject: JSONObject
        get() = JSONObject().apply {
            put("address", address)
            user?.let { put("user", it.jsonObject) }
        }

    companion object {
        fun fromJson(json: JSONObject): AccountMfa = AccountMfa(
            address = json.getString("address"),
            user = json.optJSONObject("user")?.let { User.fromJson(it) }
        )
    }
}

const val MFA_RECOVERY_CLOCK_SKEW_SECONDS = 60L

@JsonClass(generateAdapter = true)
data class MfaRecoveryState(
    val phase: String,
    val blockedUntil: Long,
    val isStartedHere: Boolean = false
) {
    val isRunning: Boolean get() = phase == "inProgress" || phase == "readyToFinish"
    val livePhase: String get() {
        val now = System.currentTimeMillis() / 1000
        return when {
            isRunning -> if (now >=
                blockedUntil + MFA_RECOVERY_CLOCK_SKEW_SECONDS
            ) {
                "readyToFinish"
            } else {
                "inProgress"
            }

            phase == "idle" || phase == "cooldown" ->
                if (blockedUntil != 0L && blockedUntil >= now) "cooldown" else "idle"

            else -> phase
        }
    }
    val jsonObject: JSONObject get() = JSONObject().apply {
        put("phase", phase)
        put("blockedUntil", blockedUntil)
        put("isStartedHere", isStartedHere)
    }
    companion object {
        fun fromJson(json: JSONObject) = MfaRecoveryState(
            json.getString("phase"),
            json.getLong("blockedUntil"),
            json.optBoolean("isStartedHere")
        )
    }
}
