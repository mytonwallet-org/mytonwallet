package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.moshi.explainedFee.MExplainedTransferFee
import java.math.BigInteger

@JsonClass(generateAdapter = true)
data class MTonTransferParams(
    val toAddress: String,
    val amount: BigInteger,
    val payload: String?,
    val stateInit: String?,
    val isBase64Payload: Boolean?
)

@JsonClass(generateAdapter = true)
data class MApiSubmitMultiTransferResult(
    val messages: List<MTonTransferParams>? = null,
    val amount: String?,
    val seqno: Int?,
    val boc: String?,
    val msgHash: String?,
    val paymentLink: String?,
    val swapId: String? = null,
    val mfaRequestHash: String? = null
)

@JsonClass(generateAdapter = true)
data class MApiCheckTransactionDraftOptions(
    val accountId: String,
    val toAddress: String,
    /** Without an amount the SDK only estimates the fee and does not check the balance against it */
    val amount: BigInteger?,
    val tokenAddress: String?,
    val stateInit: String?,
    val allowGasless: Boolean?,
    val payload: ApiTransferPayload?
)

sealed class ApiTransferPayload {
    @JsonClass(generateAdapter = true)
    data class Comment(val text: String, val shouldEncrypt: Boolean? = null) : ApiTransferPayload()

    @JsonClass(generateAdapter = true)
    data class Binary(val data: ByteArray) : ApiTransferPayload() {
        override fun equals(other: Any?): Boolean {
            if (this === other) return true
            if (other !is Binary) return false
            return data.contentEquals(other.data)
        }

        override fun hashCode(): Int = data.contentHashCode()
    }

    @JsonClass(generateAdapter = true)
    data class Base64(val data: String) : ApiTransferPayload()
}

@JsonClass(generateAdapter = true)
data class MApiCheckTransactionDraftResult(
    val fee: BigInteger?,
    val realFee: BigInteger?,
    val addressName: String?,
    val isScam: Boolean?,
    val resolvedAddress: String?,
    val isToAddressNew: Boolean?,
    val isBounceable: Boolean?,
    val isMemoRequired: Boolean?,
    val error: MApiAnyDisplayError?,
    val diesel: MTransferDiesel?,
    val explainedFee: MExplainedTransferFee?
) {
    val fullNativeFee: BigInteger?
        get() = explainedFee?.fullFee?.nativeSum ?: fee

    val realNativeFee: BigInteger?
        get() = explainedFee?.realFee?.nativeSum ?: realFee ?: fullNativeFee
}

@JsonClass(generateAdapter = true)
data class MApiCheckStakeDraftResult(
    val fee: BigInteger?,
    val realFee: BigInteger?,
    val addressName: String?,
    val isScam: Boolean?,
    val resolvedAddress: String?,
    val isToAddressNew: Boolean?,
    val isBounceable: Boolean?,
    val isMemoRequired: Boolean?,
    val error: MApiAnyDisplayError?,
    val diesel: MTransferDiesel?,
    val tokenAmount: BigInteger
)

@JsonClass(generateAdapter = true)
data class MTransferDiesel(
    override val status: MDieselStatus?,
    override val realFee: BigInteger?,
    override val remainingFee: BigInteger?,
    override val nativeAmount: BigInteger?,
    val amount: BigInteger?,
    val transaction: String? = null
) : IDiesel {
    override val tokenAmount: BigInteger?
        get() = amount

    override val starsAmount: BigInteger?
        get() = null
}

@JsonClass(generateAdapter = true)
data class MSwapDiesel(
    override val status: MDieselStatus?,
    override val realFee: BigInteger?,
    override val remainingFee: BigInteger?,
    override val nativeAmount: BigInteger?,
    val amount: MDieselAmount?
) : IDiesel {
    override val tokenAmount: BigInteger?
        get() = amount?.token

    override val starsAmount: BigInteger?
        get() = amount?.stars
}

interface IDiesel {
    val status: MDieselStatus?
    val realFee: BigInteger?
    val remainingFee: BigInteger?
    val nativeAmount: BigInteger?

    val tokenAmount: BigInteger?
    val starsAmount: BigInteger?
}

data class MDieselAmount(val token: BigInteger?, val stars: BigInteger?)

@JsonClass(generateAdapter = true)
data class MApiSubmitTransferOptions(
    val accountId: String,
    val toAddress: String,
    val comment: String? = null,
    val payload: ApiTransferPayload? = null,
    val stateInit: String? = null,
    val tokenAddress: String? = null,

    /** Required only for mnemonic accounts */
    val enclaveToken: String,
    val amount: BigInteger,
    /** To cap the fee in TRON transfers */
    val fee: BigInteger? = null,
    val noFeeCheck: Boolean? = false,

    val realFee: BigInteger? = null,
    val isGasless: Boolean? = null,
    val dieselAmount: BigInteger? = null,
    val isGaslessWithStars: Boolean? = null,
    val gaslessTransaction: String? = null,
    val mintCardType: ApiMwCardType? = null
)

@JsonClass(generateAdapter = false)
enum class MDieselStatus {
    @Json(name = "not-available")
    NOT_AVAILABLE,

    @Json(name = "not-authorized")
    NOT_AUTHORIZED,

    @Json(name = "pending-previous")
    PENDING_PREVIOUS,

    @Json(name = "available")
    AVAILABLE,

    @Json(name = "stars-fee")
    STARS_FEE
}

@JsonClass(generateAdapter = false)
enum class MApiAnyDisplayError {
    @Json(name = "Unexpected")
    UNEXPECTED,

    @Json(name = "ServerError")
    SERVER_ERROR,

    @Json(name = "DebugError")
    DEBUG_ERROR,

    @Json(name = "UnsupportedVersion")
    UNSUPPORTED_VERSION,

    @Json(name = "InvalidMnemonic")
    INVALID_MNEMONIC,

    @Json(name = "InvalidPassword")
    INVALID_PASSWORD,

    @Json(name = "InvalidAddress")
    INVALID_ADDRESS,

    @Json(name = "InvalidAmount")
    INVALID_AMOUNT,

    @Json(name = "InvalidToAddress")
    INVALID_TO_ADDRESS,

    @Json(name = "InsufficientBalance")
    INSUFFICIENT_BALANCE,

    @Json(name = "InvalidStateInit")
    INVALID_STATE_INIT,

    @Json(name = "StateInitWithoutBin")
    STATE_INIT_WITHOUT_BIN,

    @Json(name = "DomainNotResolved")
    DOMAIN_NOT_RESOLVED,

    @Json(name = "WalletNotInitialized")
    WALLET_NOT_INITIALIZED,

    @Json(name = "InvalidAddressFormat")
    INVALID_ADDRESS_FORMAT,

    @Json(name = "InactiveContract")
    INACTIVE_CONTRACT,

    @Json(name = "MfaNftBatchLimit")
    MFA_NFT_BATCH_LIMIT,

    @Json(name = "PartialTransactionFailure")
    PARTIAL_TRANSACTION_FAILURE,

    @Json(name = "IncorrectDeviceTime")
    INCORRECT_DEVICE_TIME,

    @Json(name = "MintCardQuoteExpired")
    MINT_CARD_QUOTE_EXPIRED,

    @Json(name = "UnsuccesfulTransfer")
    UNSUCCESSFUL_TRANSFER,

    @Json(name = "MfaRecoveryNotConfirmed")
    MFA_RECOVERY_NOT_CONFIRMED,

    @Json(name = "ConcurrentTransaction")
    CONCURRENT_TRANSACTION,

    @Json(name = "NotSupportedHardwareOperation")
    NOT_SUPPORTED_HARDWARE_OPERATION,

    @Json(name = "BlindSigningNotEnabled")
    HARDWARE_BLIND_SIGNING_NOT_ENABLED,

    @Json(name = "RejectedByUser")
    REJECTED_BY_USER,

    @Json(name = "ProofTooLarge")
    PROOF_TOO_LARGE,

    @Json(name = "ConnectionBroken")
    CONNECTION_BROKEN,

    @Json(name = "WrongDevice")
    WRONG_DEVICE,

    @Json(name = "AddressDoesNotExist")
    ADDRESS_DOES_NOT_EXIST,

    @Json(name = "NotATokenAddress")
    NOT_A_TOKEN_ADDRESS,

    @Json(name = "SlippageError")
    SLIPPAGE_ERROR,

    @Json(name = "WrongAddress")
    WRONG_ADDRESS,

    @Json(name = "WrongNetwork")
    WRONG_NETWORK;

    val toErrorDialogMessage: String?
        get() {
            return LocaleController.getStringOrNull(
                when (this) {
                    UNEXPECTED -> "Unexpected"

                    // SERVER_ERROR -> if (WalletCore.isConnected())
                    //         "An error on the server side. Please try again."
                    //     else
                    //         "No internet connection. Please check your connection and try again."
                    DEBUG_ERROR -> "Unexpected error. Please let the support know."

                    // UNSUPPORTED_VERSION -> null
                    INVALID_MNEMONIC -> "InvalidMnemonic"

                    INVALID_PASSWORD -> "Wrong password, please try again."

                    // INVALID_ADDRESS -> "Invalid address"
                    INVALID_AMOUNT -> "Invalid amount"

                    // INVALID_TO_ADDRESS -> "Invalid address"
                    // INSUFFICIENT_BALANCE -> "Insufficient balance"
                    INVALID_STATE_INIT -> "\$state_init_invalid"

                    STATE_INIT_WITHOUT_BIN -> "State init supplied without message body"

                    // likely?
                    // DOMAIN_NOT_RESOLVED -> "Domain is not connected to a wallet"
                    WALLET_NOT_INITIALIZED ->
                        "Encryption is not possible. The recipient is " +
                            "not a wallet or has no outgoing transactions."

                    INVALID_ADDRESS_FORMAT ->
                        "Invalid address format. Only URL Safe Base64 " +
                            "format is allowed."

                    INACTIVE_CONTRACT -> "\$transfer_inactive_contract_error"

                    PARTIAL_TRANSACTION_FAILURE -> "Not all transactions were sent successfully"

                    INCORRECT_DEVICE_TIME ->
                        "The time on your device is incorrect, sync it " +
                            "and try again."

                    MINT_CARD_QUOTE_EXPIRED -> "MintCardQuoteExpired"

                    UNSUCCESSFUL_TRANSFER -> "\$action_status_unknown_description"

                    MFA_NFT_BATCH_LIMIT -> "MFA NFT transfers support up to 4 NFTs at a time."

                    CONCURRENT_TRANSACTION ->
                        "Another transaction was sent from this wallet " +
                            "simultaneously. Please try again."

                    NOT_SUPPORTED_HARDWARE_OPERATION -> "\$ledger_outdated"

                    // most likely
                    HARDWARE_BLIND_SIGNING_NOT_ENABLED -> "\$hardware_blind_sign_not_enabled"

                    REJECTED_BY_USER -> "Canceled by the user"

                    PROOF_TOO_LARGE -> "The proof for signing provided by the Dapp is too large"

                    CONNECTION_BROKEN -> "\$ledger_connection_broken"

                    WRONG_DEVICE -> "\$ledger_wrong_device"

                    // ADDRESS_DOES_NOT_EXIST -> "Address doesn't exist"
                    NOT_A_TOKEN_ADDRESS -> "The address is not a token minter address"

                    SLIPPAGE_ERROR -> "\$swap_slippage_violation"

                    WRONG_ADDRESS -> "WrongAddress"

                    WRONG_NETWORK -> "WrongNetwork"

                    else -> null
                }
            )
        }
}

@JsonClass(generateAdapter = true)
data class ApiForeignUnstakeDraft(
    val amountNative: BigInteger,
    val transfers: List<Transfer>,
    val fee: BigInteger,
    val realFee: BigInteger,
    val isInstant: Boolean = false
) {
    @JsonClass(generateAdapter = true)
    data class Transfer(val toAddress: String, val amount: BigInteger, val payload: String? = null)
}
