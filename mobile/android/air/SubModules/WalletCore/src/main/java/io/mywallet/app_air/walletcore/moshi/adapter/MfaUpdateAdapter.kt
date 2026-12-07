package io.mywallet.app_air.walletcore.moshi.adapter

import com.squareup.moshi.FromJson
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.ToJson
import io.mywallet.app_air.walletcore.models.AccountMfa
import io.mywallet.app_air.walletcore.models.MfaRecoveryState
import org.json.JSONObject

/**
 * Represents the `mfa` field of an `updateAccount` push update.
 *
 * The backend sends one of three states (see `ApiUpdateAccount.mfa: ApiTonWallet['mfa'] | false`):
 * - field absent  -> the value did not change (kept as `null`, so it is skipped)
 * - `false`       -> the MFA was removed ([Clear])
 * - object        -> the new MFA value ([Set])
 */
sealed class MfaUpdate {
    data class Set(val value: AccountMfa) : MfaUpdate()
    data object Clear : MfaUpdate()
}

class MfaUpdateAdapter {
    @FromJson
    fun fromJson(reader: JsonReader): MfaUpdate {
        if (reader.peek() == JsonReader.Token.BOOLEAN) {
            reader.nextBoolean()
            return MfaUpdate.Clear
        }
        @Suppress("UNCHECKED_CAST")
        val map = reader.readJsonValue() as? Map<String, Any?> ?: return MfaUpdate.Clear
        return MfaUpdate.Set(AccountMfa.fromJson(JSONObject(map)))
    }

    @ToJson
    fun toJson(writer: JsonWriter, value: MfaUpdate?) {
        when (value) {
            is MfaUpdate.Set -> writer.valueSink().use {
                it.writeUtf8(value.value.jsonObject.toString())
            }

            MfaUpdate.Clear -> writer.value(false)

            null -> writer.nullValue()
        }
    }
}

sealed class MfaRecoveryUpdate {
    data class Set(val value: MfaRecoveryState) : MfaRecoveryUpdate()
    data object Clear : MfaRecoveryUpdate()
}

// No delegate JsonAdapter parameter: R8 strips its generic type and Moshi rejects the method.
class MfaRecoveryUpdateAdapter {
    @FromJson
    fun fromJson(reader: JsonReader): MfaRecoveryUpdate {
        if (reader.peek() == JsonReader.Token.BOOLEAN) {
            require(!reader.nextBoolean())
            return MfaRecoveryUpdate.Clear
        }
        @Suppress("UNCHECKED_CAST")
        val map = requireNotNull(reader.readJsonValue() as? Map<String, Any?>)
        return MfaRecoveryUpdate.Set(MfaRecoveryState.fromJson(JSONObject(map)))
    }

    @ToJson
    fun toJson(writer: JsonWriter, value: MfaRecoveryUpdate?) {
        when (value) {
            is MfaRecoveryUpdate.Set -> writer.valueSink().use {
                it.writeUtf8(value.value.jsonObject.toString())
            }

            MfaRecoveryUpdate.Clear -> writer.value(false)

            null -> writer.nullValue()
        }
    }
}
