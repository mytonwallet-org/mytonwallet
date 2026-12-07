package io.mywallet.app_air.walletcore.moshi.adapter

import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.Moshi
import com.squareup.moshi.Types
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import java.lang.reflect.Type

/** Reads an [MApiOperation] together with its [MApiOperation.fields] */
object OperationFieldsAdapterFactory : JsonAdapter.Factory {
    override fun create(type: Type, annotations: Set<Annotation>, moshi: Moshi): JsonAdapter<*>? {
        if (annotations.isNotEmpty() ||
            Types.getRawType(type) != MApiOperation::class.java
        ) {
            return null
        }
        val delegate = moshi.nextAdapter<MApiOperation>(this, type, annotations)
        return object : JsonAdapter<MApiOperation>() {
            override fun fromJson(reader: JsonReader): MApiOperation? {
                val value = reader.readJsonValue() ?: return null
                val operation = delegate.fromJsonValue(value) ?: return null
                @Suppress("UNCHECKED_CAST")
                return operation.copy(fields = value as Map<String, Any?>)
            }

            override fun toJson(writer: JsonWriter, value: MApiOperation?) {
                delegate.toJson(writer, value)
            }
        }
    }
}
