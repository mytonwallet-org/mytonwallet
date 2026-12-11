package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiNftMetadata
import io.mywallet.app_air.walletcore.moshi.ApiNftSpamInfo
import io.mywallet.app_air.walletcore.moshi.ApiTransactionStatus
import io.mywallet.app_air.walletcore.moshi.ApiTransactionType
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import java.math.BigInteger
import org.junit.Assert.assertEquals
import org.junit.Test

class ActivityStoreNftTest {
    @Test
    fun movesTheNftsOfNewConfirmedTransfersFromOldestToNewest() {
        val first = nft("first")
        val second = nft("second")
        // The update lists the newest first: the second NFT came in and went out again
        val activities = listOf(
            transfer("second-out", second, isIncoming = false, timestamp = 3),
            transfer("second-in", second, isIncoming = true, timestamp = 2),
            transfer("first-in", first, isIncoming = true, timestamp = 1),
            transfer("failed-out", first, isIncoming = false, timestamp = 4)
                .copy(status = ApiTransactionStatus.FAILED),
            transfer("pending-out", first, isIncoming = false, timestamp = 5)
                .copy(status = ApiTransactionStatus.PENDING),
            // The stream repeats a transfer applied before, and the NFT may have come back since
            transfer("old-out", first, isIncoming = false, timestamp = 0)
        )
        val held = listOf(
            transfer("old-out", first, isIncoming = false, timestamp = 0),
            transfer("second-in", second, isIncoming = true, timestamp = 2)
                .copy(status = ApiTransactionStatus.PENDING)
        ).associateBy { it.id }

        assertEquals(
            listOf(
                NftMove.Received(first, isBought = false),
                NftMove.Received(second, isBought = false),
                NftMove.Sent(second)
            ),
            planNftMoves(activities, held) { null }
        )
    }

    @Test
    fun keepsTheNftsOnSaleWhichOnlyATradeSells() {
        val listed = nft("listed", isOnSale = true)
        val auctioned = nft("auctioned")
        val sold = nft("sold", isOnSale = true)
        val bought = nft("bought")
        val domain = nft("domain")
        val stored = listOf(listed, auctioned, sold, domain).associateBy { it.address }
        val activities = listOf(
            // Taking an NFT to its sale contract looks like a send
            transfer("listed-out", listed, isIncoming = false, timestamp = 1),
            transfer(
                "auction",
                auctioned,
                isIncoming = false,
                timestamp = 2,
                type = ApiTransactionType.NFT_AUCTION_START
            ),
            transfer("auctioned-out", auctioned, isIncoming = false, timestamp = 3),
            // A trade carries the direction of the coins
            transfer(
                "sale",
                sold,
                isIncoming = true,
                timestamp = 4,
                type = ApiTransactionType.NFT_TRADE
            ),
            transfer(
                "purchase",
                bought,
                isIncoming = false,
                timestamp = 5,
                type = ApiTransactionType.NFT_TRADE
            ),
            transfer(
                "renewal",
                domain,
                isIncoming = false,
                timestamp = 6,
                type = ApiTransactionType.DNS_RENEW
            )
        )

        assertEquals(
            listOf(
                NftMove.SaleChanged(auctioned.copy(isOnSale = true)),
                NftMove.Sent(sold),
                NftMove.Received(bought, isBought = true)
            ),
            planNftMoves(activities, emptyMap()) { stored[it] }
        )
    }

    @Test
    fun keepsWhatTheAccountHoldsOfAnNftThatASparseActivityReports() {
        val stored = nft("evm").copy(
            name = "Gallery name",
            image = "https://image",
            spamInfo = ApiNftSpamInfo(provider = "zerion", isSpam = false)
        )
        val reported = nft(
            "evm"
        ).copy(spamInfo = ApiNftSpamInfo(provider = "zerion", isSpam = true))

        val move = planNftMoves(
            listOf(transfer("in", reported, isIncoming = true, timestamp = 1)),
            emptyMap()
        ) { stored.takeIf { nft -> nft.address == it } }.single() as NftMove.Received

        assertEquals("Gallery name", move.nft.name)
        assertEquals("https://image", move.nft.image)
        // An explicit spam verdict wins from either side
        assertEquals(true, move.nft.spamInfo?.isSpam)
    }

    private fun nft(address: String, isOnSale: Boolean = false) = ApiNft(
        chain = MBlockchain.ton,
        address = address,
        thumbnail = null,
        image = null,
        isOnSale = isOnSale,
        metadata = ApiNftMetadata(fragmentUrl = "")
    )

    private fun transfer(
        id: String,
        nft: ApiNft,
        isIncoming: Boolean,
        timestamp: Long,
        type: ApiTransactionType? = null
    ) = MApiTransaction.Transaction(
        id = id,
        externalMsgHashNorm = null,
        timestamp = timestamp,
        amount = BigInteger.ZERO,
        fromAddress = "from",
        toAddress = "to",
        fee = BigInteger.ZERO,
        tokenId = "ton:native",
        isIncoming = isIncoming,
        normalizedAddress = "to",
        type = type,
        nft = nft
    )
}
