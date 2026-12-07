package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.Json
import com.squareup.moshi.JsonClass
import java.math.BigInteger

sealed class ApiParsedPayload {

    @JsonClass(generateAdapter = true)
    data class ApiCommentPayload(val comment: String?, val text: String?) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiEncryptedCommentPayload(val encryptedComment: String) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiNftTransferPayload(
        val queryId: BigInteger,
        val newOwner: String,
        val responseDestination: String,
        val customPayload: String? = null,
        val forwardAmount: BigInteger,
        val forwardPayload: String? = null,
        val nftAddress: String,
        val nftName: String? = null,
        val nft: ApiNft? = null,
        val comment: String? = null
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiNftOwnershipAssignedPayload(
        val queryId: BigInteger,
        val prevOwner: String,
        val nftAddress: String,
        val nft: ApiNft? = null,
        val comment: String? = null,
        val bidAmount: BigInteger? = null,
        val bidTs: Long? = null
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTokensTransferPayload(
        val queryId: BigInteger,
        val amount: BigInteger,
        val destination: String,
        val responseDestination: String,
        val customPayload: String? = null,
        val forwardAmount: BigInteger,
        val forwardPayload: String? = null,
        val tokenId: String
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTokensTransferNonStandardPayload(
        val queryId: BigInteger,
        val amount: BigInteger,
        val destination: String,
        val tokenId: String
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiUnknownPayload(val base64: String) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTokensBurnPayload(
        val queryId: BigInteger,
        val amount: BigInteger,
        val address: String,
        val customPayload: String? = null,
        val tokenId: String,
        val isLiquidUnstakeRequest: Boolean
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiLiquidStakingDepositPayload(
        val queryId: BigInteger,
        val appId: BigInteger? = null
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiLiquidStakingWithdrawalNftPayload(val queryId: BigInteger) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiLiquidStakingWithdrawalPayload(val queryId: BigInteger) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTokenBridgePaySwap(val queryId: BigInteger, val swapId: String) :
        ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiDnsChangeRecord(val queryId: BigInteger, val record: Record, val domain: String) :
        ApiParsedPayload() {
        @JsonClass(generateAdapter = true)
        data class Record(
            val type: DnsCategory? = null,
            val flags: Int? = null,
            val value: String? = null,
            val key: String? = null
        )
    }

    @JsonClass(generateAdapter = true)
    data class ApiVestingAddWhitelistPayload(val queryId: BigInteger, val address: String) :
        ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiSingleNominatorWithdrawPayload(val queryId: BigInteger, val amount: BigInteger) :
        ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiSingleNominatorChangeValidatorPayload(
        val queryId: BigInteger,
        val address: String
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiLiquidStakingVotePayload(
        val queryId: BigInteger,
        val votingAddress: String,
        val expirationDate: Long,
        val vote: Boolean,
        val needConfirmation: Boolean
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTeleitemStartAuctionPayload(
        val queryId: BigInteger,
        val nftAddress: String,
        val nftName: String? = null,
        val nft: ApiNft? = null,
        val beneficiaryAddress: String,
        val initialMinBid: BigInteger,
        val maxBid: BigInteger,
        val minBidStep: Int,
        val minExtendTime: Long,
        val duration: Long
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTeleitemCancelAuctionPayload(
        val queryId: BigInteger,
        val nftAddress: String,
        val nftName: String? = null,
        val nft: ApiNft? = null
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTeleitemDeployPayload(
        val tokenName: String,
        val beneficiaryAddress: String,
        val initialMinBid: BigInteger,
        val maxBid: BigInteger,
        val minBidStep: Int,
        val minExtendTime: Long,
        val duration: Long
    ) : ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTeleitemBidInfoPayload(val amount: BigInteger, val bidTs: Long) :
        ApiParsedPayload()

    @JsonClass(generateAdapter = true)
    data class ApiTeleitemReturnBidPayload(val queryId: BigInteger) : ApiParsedPayload()

    val payloadIsToken
        get() = when (this) {
            is ApiTokensTransferPayload -> true
            is ApiTokensTransferNonStandardPayload -> true
            is ApiTokensBurnPayload -> true
            else -> false
        }
    val payloadTokenId: String?
        get() = when (this) {
            is ApiTokensTransferPayload -> this.tokenId
            is ApiTokensTransferNonStandardPayload -> this.tokenId
            is ApiTokensBurnPayload -> this.tokenId
            else -> null
        }
    val payloadTokenAmount: BigInteger?
        get() = when (this) {
            is ApiTokensTransferPayload -> this.amount
            is ApiTokensTransferNonStandardPayload -> this.amount
            is ApiTokensBurnPayload -> this.amount
            else -> null
        }

    val payloadIsNft
        get() = when (this) {
            is ApiNftTransferPayload -> true
            is ApiNftOwnershipAssignedPayload -> true
            else -> false
        }
    val payloadNft: ApiNft?
        get() = when (this) {
            is ApiNftTransferPayload -> this.nft
            is ApiNftOwnershipAssignedPayload -> this.nft
            else -> null
        }

    val payloadComment: String?
        get() = when (this) {
            is ApiCommentPayload -> this.comment
            is ApiNftTransferPayload -> this.comment
            is ApiNftOwnershipAssignedPayload -> this.comment
            else -> null
        }
}

@JsonClass(generateAdapter = false)
enum class DnsCategory {
    @Json(name = "dns_next_resolver")
    DNS_NEXT_RESOLVER,

    @Json(name = "wallet")
    WALLET,

    @Json(name = "site")
    SITE,

    @Json(name = "storage")
    STORAGE
}
