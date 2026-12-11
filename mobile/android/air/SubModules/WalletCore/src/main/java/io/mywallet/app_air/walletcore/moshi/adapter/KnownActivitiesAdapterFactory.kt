package io.mywallet.app_air.walletcore.moshi.adapter

import com.squareup.moshi.JsonAdapter
import com.squareup.moshi.JsonReader
import com.squareup.moshi.JsonWriter
import com.squareup.moshi.Moshi
import com.squareup.moshi.Types
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.lang.reflect.Type

/**
 * Reads a list of activities without the ones of a kind this build does not know. The adapter of an activity reads
 * such a kind as `null`, and a list that kept it would hand a `null` to code that expects an activity.
 */
object KnownActivitiesAdapterFactory : JsonAdapter.Factory {
    private val activitiesType: Type =
        Types.newParameterizedType(List::class.java, MApiTransaction::class.java)

    override fun create(type: Type, annotations: Set<Annotation>, moshi: Moshi): JsonAdapter<*>? {
        if (annotations.isNotEmpty() || !Types.equals(type, activitiesType)) return null
        val delegate = moshi.nextAdapter<List<MApiTransaction?>>(this, type, annotations)
        return object : JsonAdapter<List<MApiTransaction>>() {
            override fun fromJson(reader: JsonReader): List<MApiTransaction>? =
                delegate.fromJson(reader)?.filterNotNull()

            override fun toJson(writer: JsonWriter, value: List<MApiTransaction>?) {
                delegate.toJson(writer, value)
            }
        }
    }
}
