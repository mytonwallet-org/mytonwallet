package io.mywallet.app_air.walletcore.moshi.api

import com.squareup.moshi.JsonDataException
import com.squareup.moshi.Types
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiConnectionType
import io.mywallet.app_air.walletcore.moshi.MoshiBuilder
import io.mywallet.app_air.walletcore.moshi.adapter.MfaRecoveryUpdate
import java.math.BigInteger
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ApiUpdateDecodingTest {
    private val moshi = MoshiBuilder.build()

    private inline fun <reified T : ApiUpdate> decode(json: String): T? =
        moshi.adapter(T::class.java).fromJson(json)

    @Test
    fun persistedRecoveryRestoresSendingRestrictionsAndCancellation() {
        for (phase in listOf("inProgress", "readyToFinish", "cooldown")) {
            val update = decode<ApiUpdate.ApiUpdateUpdateAccount>(
                """{"accountId":"0-mainnet","chain":"ton","mfaRecovery":{
                    "phase":"$phase","blockedUntil":4000000000}}"""
            )!!
            val recovery = (update.mfaRecovery as MfaRecoveryUpdate.Set).value
            val byChain = mapOf("ton" to MAccount.AccountChain("EQwallet", mfaRecovery = recovery))
            val persisted = JSONObject().put("title", "Recovery")
                .put("type", "mnemonic").put("byChain", MAccount.byChainToJson(byChain))
            val restored = MAccount("0-mainnet", JSONObject(persisted.toString()))
            assertEquals(phase, restored.byChain["ton"]?.mfaRecovery?.phase)
            assertEquals(phase == "cooldown", restored.supportsSend)
            assertEquals(phase != "cooldown", restored.byChain["ton"]?.mfaRecovery?.isRunning)
        }
    }

    @Test
    fun unknownTopLevelFieldsAreIgnored() {
        val update = decode<ApiUpdate.ApiUpdateUpdatingStatus>(
            """{"kind":"balance","accountId":"0-ton","isUpdating":true,"futureField":{"nested":[1,2]}}"""
        )
        assertEquals("balance", update?.kind)
        assertEquals("0-ton", update?.accountId)
        assertEquals(true, update?.isUpdating)
    }

    @Test
    fun dappCloseLoadingCarriesTheConnectionType() {
        val update = decode<ApiUpdate.ApiUpdateDappCloseLoading>(
            """{"type":"dappCloseLoading","connectionType":"signData"}"""
        )
        assertEquals(ApiConnectionType.SIGN_DATA, update?.connectionType)
    }

    @Test
    fun dappConnectAcceptsMissingOrNullIcon() {
        for (iconField in listOf("", """, "iconUrl": null""")) {
            val update = decode<ApiUpdate>(
                """
                {
                    "type": "dappConnect",
                    "promiseId": "connect-ens",
                    "accountId": "0-mainnet",
                    "dapp": {
                        "protocolType": "walletConnect",
                        "url": "https://app.ens.domains",
                        "name": "ENS"$iconField
                    },
                    "permissions": {"address": true, "proof": false}
                }
                """.trimIndent()
            ) as ApiUpdate.ApiUpdateDappConnect

            assertEquals("ENS", update.dapp.name)
            assertNull(update.dapp.iconUrl)
        }
    }

    @Test
    fun optionalFieldsMayBeAbsent() {
        assertEquals(
            null,
            decode<ApiUpdate.ApiUpdateUpdatingStatus>("""{"kind":"activities"}""")?.isUpdating
        )
        assertNull(decode<ApiUpdate.ApiUpdateShowError>("""{}""")?.error)
        assertEquals(
            null,
            decode<ApiUpdate.ApiUpdateOpenUrl>("""{"url":"https://a.b"}""")?.isExternal
        )
    }

    @Test
    fun walletVersionsDecodeWithoutCurrentVersion() {
        val update = decode<ApiUpdate.ApiUpdateWalletVersions>(
            """{"accountId":"0-ton","versions":[{"address":"EQ1","balance":"bigint:0","isInitialized":false,"version":"v4R2"}]}"""
        )
        assertNull(update?.currentVersion)
        assertEquals("v4R2", update?.versions?.single()?.version)
    }

    @Test
    fun updateAccountDecodesAccountLevelTypeWithoutChain() {
        val update = decode<ApiUpdate.ApiUpdateUpdateAccount>(
            """{"accountId":"0-mainnet","accountType":"view"}"""
        )

        assertEquals("0-mainnet", update?.accountId)
        assertNull(update?.chain)
        assertEquals("view", update?.accountType)
    }

    @Test
    fun updateAccountStillDecodesChainLevelUpdates() {
        val update = decode<ApiUpdate.ApiUpdateUpdateAccount>(
            """{"accountId":"0-mainnet","chain":"ton","address":"EQ1"}"""
        )

        assertEquals(MBlockchain.ton, update?.chain)
        assertEquals("EQ1", update?.address)
        assertNull(update?.accountType)
    }

    @Test
    fun recoveryUpdatesDistinguishUnchangedClearedAndStartedElsewhere() {
        val unchanged =
            decode<ApiUpdate.ApiUpdateUpdateAccount>("""{"accountId":"0-mainnet","chain":"ton"}""")
        assertNull(unchanged?.mfaRecovery)
        val cleared =
            decode<ApiUpdate.ApiUpdateUpdateAccount>(
                """{"accountId":"0-mainnet","chain":"ton","mfaRecovery":false}"""
            )
        assertEquals(
            MfaRecoveryUpdate.Clear,
            cleared?.mfaRecovery
        )
        val started =
            decode<ApiUpdate.ApiUpdateUpdateAccount>(
                """{"accountId":"0-mainnet","chain":"ton","mfaRecovery":{
                    "phase":"inProgress","blockedUntil":1810000000}}"""
            )
        val state = (started?.mfaRecovery as MfaRecoveryUpdate.Set).value
        assertEquals(false, state.isStartedHere)
        assertEquals(1810000000L, state.blockedUntil)
    }

    @Test
    fun missingRequiredFieldRejectsOnlyThatUpdate() {
        assertThrows(JsonDataException::class.java) {
            decode<ApiUpdate.ApiUpdateUpdatingStatus>("""{"accountId":"0-ton","isUpdating":true}""")
        }
        assertThrows(JsonDataException::class.java) {
            decode<ApiUpdate.ApiUpdateNftSent>("""{"accountId":"0-ton"}""")
        }
    }

    @Test
    fun extraFieldsDeclaredInTsButUnusedNativelyAreIgnored() {
        val sent = decode<ApiUpdate.ApiUpdateNftSent>(
            """{"accountId":"0-ton","chain":"ton","nftAddress":"EQ1","newOwnerAddress":"EQ2"}"""
        )
        assertEquals("EQ1", sent?.nftAddress)
        val url = decode<ApiUpdate.ApiUpdateOpenUrl>(
            """{"url":"https://a.b","isExternal":false,"title":"t","subtitle":"s"}"""
        )
        assertEquals("https://a.b", url?.url)
    }

    @Test
    fun nftChangedDecodesThroughPolymorphicAdapter() {
        val update = decode<ApiUpdate>(
            """
            {
                "type": "nftChanged",
                "accountId": "0-mainnet",
                "chain": "ton",
                "nft": {
                    "chain": "ton",
                    "address": "EQ1",
                    "name": "Updated NFT",
                    "thumbnail": "https://example.com/thumbnail.png",
                    "image": "https://example.com/image.png",
                    "description": "Updated description",
                    "isOnSale": true,
                    "metadata": {"fragmentUrl": "", "imageUrl": "https://example.com/metadata.png"}
                }
            }
            """.trimIndent()
        ) as ApiUpdate.ApiUpdateNftChanged

        assertEquals("0-mainnet", update.accountId)
        assertEquals(MBlockchain.ton, update.chain)
        assertEquals(MBlockchain.ton, update.nft.chain)
        assertEquals("EQ1", update.nft.address)
        assertEquals("Updated NFT", update.nft.name)
        assertEquals("Updated description", update.nft.description)
        assertEquals(true, update.nft.isOnSale)
        assertEquals("https://example.com/metadata.png", update.nft.metadata?.imageUrl)
    }

    @Test
    fun unknownUpdatesDoNotInterruptKnownUpdates() {
        val type = Types.newParameterizedType(List::class.java, ApiUpdate::class.java)
        val updates = moshi.adapter<List<ApiUpdate?>>(type).fromJson(
            """
            [
                {"type": "futureUpdate", "payload": {"nested": [1, 2]}},
                {"type": "nftSent", "accountId": "0-mainnet", "nftAddress": "EQ1"}
            ]
            """.trimIndent()
        )!!

        assertEquals(2, updates.size)
        assertNull(updates[0])
        assertEquals("EQ1", (updates[1] as ApiUpdate.ApiUpdateNftSent).nftAddress)
    }

    @Test
    fun balancesDecodeBridgeBigintEncoding() {
        val update = decode<ApiUpdate.ApiUpdateBalances>(
            """{"accountId":"0-ton","chain":"ton","balances":{"toncoin":"bigint:123456789012345678901234567890","usdt":"bigint:0"}}"""
        )
        assertEquals(BigInteger("123456789012345678901234567890"), update?.balances?.get("toncoin"))
        assertEquals(BigInteger.ZERO, update?.balances?.get("usdt"))
    }

    @Test
    fun domainDataDecodesMapsAndIgnoresNfts() {
        val update = decode<ApiUpdate.ApiUpdateAccountDomainData>(
            """{"accountId":"0-ton","expirationByAddress":{"EQ1":1700000000000},"linkedAddressByAddress":{"EQ1":"EQ9"},"nfts":{"EQ1":{"address":"EQ1","whatever":true}}}"""
        )
        assertEquals(1700000000000L, update?.expirationByAddress?.get("EQ1"))
        assertEquals("EQ9", update?.linkedAddressByAddress?.get("EQ1"))
    }

    @Test
    fun accountBannersDecodeThroughBridgeAdapter() {
        val update = decode<ApiUpdate>(
            """{"type":"updateAccountBanners","accountId":"0-mainnet","homeBanners":[{"id":"foreign-staking:ton","kind":"infoBanner","infoBanner":{"title":"Higher-yield staking available","textValues":{"%symbol%":"GRAM"},"description":"Tap **Earn** to restake your %symbol% with **higher returns**.","actionButton":{"title":"Restake Now","onClickAction":"openEarn"}}}],"stakingBanners":[{"id":"foreign-staking:ton:tonstakers","kind":"foreignStaking","foreignStaking":{"chain":"ton","providerName":"tonstakers","amount":"1","symbol":"GRAM","apy":3,"stakingApy":5},"infoBanner":{"title":"%amount% %symbol% staked elsewhere","textValues":{"%amount%":"1","%symbol%":"GRAM"},"description":"Unlock your %symbol% to access higher-yield staking.","actionButton":{"title":"Unstake","onClickAction":"unstakeForeign","chain":"ton","providerName":"tonstakers"}},"linkedBannerId":"foreign-staking:ton"}]}"""
        ) as ApiUpdate.ApiUpdateAccountBanners

        assertEquals("0-mainnet", update.accountId)
        assertEquals("foreign-staking:ton", update.homeBanners.single().id)
        val stakingBanner = update.stakingBanners.single()
        assertEquals("foreign-staking:ton", stakingBanner.linkedBannerId)
        val action = checkNotNull(stakingBanner.infoBanner?.actionButton)
        assertEquals("unstakeForeign", action.onClickAction)
        assertEquals("ton", action.chain)
        assertEquals("tonstakers", action.providerName)
    }

    @Test
    fun accountConfigKeepsRawBlob() {
        val update = decode<ApiUpdate.ApiUpdateAccountConfig>(
            """{"accountId":"0-ton","accountConfig":{"isMfaEnabled":true,"newKey":"v"}}"""
        )
        assertNotNull(update?.accountConfig)
    }

    @Test
    fun configToleratesUnknownAndAbsentFields() {
        val update = decode<ApiUpdate.ApiUpdateConfig>(
            """{"isLimited":false,"isCopyStorageEnabled":true,"isAppUpdateRequired":false,"seasonalTheme":"newYear","knowledgeBaseVersion":"3","agentProtocolVersion":2,"preferredAgent":"hybrid","swapVersion":3}"""
        )
        assertEquals(3, update?.swapVersion)
        assertEquals("newYear", update?.seasonalTheme)
        assertNull(update?.countryCode)
        assertNull(update?.isAgentSupportEnabled)
        assertNull(update?.isFuturesEnabled)
    }

    @Test
    fun configDecodesFuturesFlagThroughBridgeAdapter() {
        val enabled = decode<ApiUpdate>(
            """{"type":"updateConfig","isFuturesEnabled":true}"""
        ) as ApiUpdate.ApiUpdateConfig
        assertEquals(true, enabled.isFuturesEnabled)
    }

    @Test
    fun configDecodesAgentSupportFlagThroughBridgeAdapter() {
        val enabled = decode<ApiUpdate>(
            """{"type":"updateConfig","isAgentSupportEnabled":true}"""
        ) as ApiUpdate.ApiUpdateConfig
        val disabled = decode<ApiUpdate>(
            """{"type":"updateConfig","isAgentSupportEnabled":false}"""
        ) as ApiUpdate.ApiUpdateConfig

        assertEquals(true, enabled.isAgentSupportEnabled)
        assertEquals(false, disabled.isAgentSupportEnabled)
    }
}
