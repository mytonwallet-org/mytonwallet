package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.JsonClass
import java.util.concurrent.ConcurrentHashMap

private val NO_FIELD = Any()

const val OPERATION_RUNNING = "running"

/** Waiting outside the app, such as for a deposit */
const val OPERATION_WAITING = "waiting"

/** The next step signs, so resuming needs authorization */
const val OPERATION_NEEDS_AUTHORIZATION = "needsAuthorization"

/** Stopped; `error` says why */
const val OPERATION_NEEDS_ATTENTION = "needsAttention"
const val OPERATION_COMPLETED = "completed"

/** Stopped before anything was spent */
const val OPERATION_FAILED = "failed"
const val OPERATION_CANCELLED = "cancelled"

/** A Futures order that moves funds between the wallet and the Futures balance */
const val OPERATION_KIND_PERPS_ORDER = "perpsOrder"

/** A multi-step operation the SDK records and can resume after a restart */
@JsonClass(generateAdapter = true)
data class MApiOperation(
    val id: String,
    val kind: String,
    val accountId: String,
    val state: String,
    val steps: List<Step> = emptyList(),
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val error: Failure? = null,
    /** Of a [OPERATION_KIND_PERPS_ORDER], whose id is also its [MApiPerpsOperation]'s */
    val order: Order? = null,
    /** The operation as sent, so an addon decodes the fields of its own kinds */
    @Transient val fields: Map<String, Any?> = emptyMap()
) {
    @Transient
    private val decodedFields = ConcurrentHashMap<String, Any>()

    /** [decode] of the field [name], run once for this version of the operation */
    @Suppress("UNCHECKED_CAST")
    fun <T : Any> decodedField(name: String, decode: (Any) -> T?): T? {
        val decoded = decodedFields.getOrPut(name) { fields[name]?.let(decode) ?: NO_FIELD }
        return if (decoded === NO_FIELD) null else decoded as T
    }

    @JsonClass(generateAdapter = true)
    data class Step(
        val id: String,
        /** `pending`, `running`, `done` or `failed` */
        val state: String
    )

    @JsonClass(generateAdapter = true)
    data class Failure(val code: String, val message: String = "")

    @JsonClass(generateAdapter = true)
    data class Order(
        /** An [MApiPerpsOperation] kind, such as `open` or `withdraw` */
        val kind: String,
        val assetId: String,
        val side: MApiPerpsSide? = null,
        val leverage: Int? = null,
        /** The backend activity that places a deposit-funded order */
        val activityId: String? = null,
        /** USDC put into the position, or expected to reach the wallet */
        val amount: String,
        val deposit: Deposit? = null,
        val withdrawalAmount: String? = null,
        val result: Result? = null
    ) {
        @JsonClass(generateAdapter = true)
        data class Result(val orderId: Long? = null)

        @JsonClass(generateAdapter = true)
        data class Deposit(val tokenId: String, val symbol: String, val amount: String)
    }

    val isFinished: Boolean
        get() = state == OPERATION_COMPLETED || state == OPERATION_FAILED ||
            state == OPERATION_CANCELLED

    val canContinueUnattended: Boolean
        get() = state == OPERATION_RUNNING || state == OPERATION_WAITING

    fun stepState(id: String): String? = steps.firstOrNull { it.id == id }?.state
}
