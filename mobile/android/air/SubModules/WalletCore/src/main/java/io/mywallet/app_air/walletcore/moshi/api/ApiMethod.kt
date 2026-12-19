package io.mywallet.app_air.walletcore.moshi.api

import com.squareup.moshi.JsonClass
import com.squareup.moshi.Moshi
import com.squareup.moshi.Types
import io.mywallet.app_air.walletbasecontext.utils.MHistoryTimePeriod
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.api.ArgumentsBuilder
import io.mywallet.app_air.walletcore.models.AccountMfa
import io.mywallet.app_air.walletcore.models.MToken
import io.mywallet.app_air.walletcore.models.MfaRecoveryState
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.ApiAddAllFoundSubwalletsResult
import io.mywallet.app_air.walletcore.moshi.ApiAddSubWalletResult
import io.mywallet.app_air.walletcore.moshi.ApiCreateSubWalletResult
import io.mywallet.app_air.walletcore.moshi.ApiDapp
import io.mywallet.app_air.walletcore.moshi.ApiDappTransfer
import io.mywallet.app_air.walletcore.moshi.ApiForeignUnstakeDraft
import io.mywallet.app_air.walletcore.moshi.ApiGroupedWalletVariant
import io.mywallet.app_air.walletcore.moshi.ApiNft
import io.mywallet.app_air.walletcore.moshi.ApiNotificationAddress
import io.mywallet.app_air.walletcore.moshi.ApiPortfolioHistoryResponse
import io.mywallet.app_air.walletcore.moshi.ApiPriceHistory
import io.mywallet.app_air.walletcore.moshi.ApiSubWallet
import io.mywallet.app_air.walletcore.moshi.ApiSubmitTransferResult
import io.mywallet.app_air.walletcore.moshi.ApiSubmitTransfersResult
import io.mywallet.app_air.walletcore.moshi.ApiTonConnectProof
import io.mywallet.app_air.walletcore.moshi.MApiCheckNftDraftOptions
import io.mywallet.app_air.walletcore.moshi.MApiCheckStakeDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftOptions
import io.mywallet.app_air.walletcore.moshi.MApiCheckTransactionDraftResult
import io.mywallet.app_air.walletcore.moshi.MApiEvmSwapCall
import io.mywallet.app_air.walletcore.moshi.MApiEvmSwapTransactionRequest
import io.mywallet.app_air.walletcore.moshi.MApiFetchSwapItem
import io.mywallet.app_air.walletcore.moshi.MApiFetchSwapsResult
import io.mywallet.app_air.walletcore.moshi.MApiGaslessCexDepositEstimate
import io.mywallet.app_air.walletcore.moshi.MApiGaslessCexDepositOptions
import io.mywallet.app_air.walletcore.moshi.MApiGetAddressInfoResult
import io.mywallet.app_air.walletcore.moshi.MApiLedgerAccountInfo
import io.mywallet.app_air.walletcore.moshi.MApiMarketAssetsResponse
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsActivityHistory
import io.mywallet.app_air.walletcore.moshi.MApiPerpsAssetDetail
import io.mywallet.app_air.walletcore.moshi.MApiPerpsBalanceWithdrawal
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDepositAsset
import io.mywallet.app_air.walletcore.moshi.MApiPerpsDraftRequest
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFill
import io.mywallet.app_air.walletcore.moshi.MApiPerpsFundingRequirements
import io.mywallet.app_air.walletcore.moshi.MApiPerpsLeverageEstimate
import io.mywallet.app_air.walletcore.moshi.MApiPerpsMarketSnapshot
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOpenOrder
import io.mywallet.app_air.walletcore.moshi.MApiPerpsOperation
import io.mywallet.app_air.walletcore.moshi.MApiPerpsQuote
import io.mywallet.app_air.walletcore.moshi.MApiPerpsSnapshot
import io.mywallet.app_air.walletcore.moshi.MApiReconcileActivityUpdateResult
import io.mywallet.app_air.walletcore.moshi.MApiSubmitTransferOptions
import io.mywallet.app_air.walletcore.moshi.MApiSwapBuildRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapBuildResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexCreateTransactionRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexCreateTransactionResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapDefaults
import io.mywallet.app_air.walletcore.moshi.MApiSwapDefaultsRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapEstimateRequest
import io.mywallet.app_air.walletcore.moshi.MApiSwapEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapHistoryItem
import io.mywallet.app_air.walletcore.moshi.MApiSwapTransfer
import io.mywallet.app_air.walletcore.moshi.MApiTokenDetails
import io.mywallet.app_air.walletcore.moshi.MApiTransaction
import io.mywallet.app_air.walletcore.moshi.MEnvironmentVariables
import io.mywallet.app_air.walletcore.moshi.MImportedViewWalletResponse
import io.mywallet.app_air.walletcore.moshi.MImportedWalletResponse
import io.mywallet.app_air.walletcore.moshi.MRevokeWalletPermissionOptions
import io.mywallet.app_air.walletcore.moshi.MRevokeWalletPermissionResult
import io.mywallet.app_air.walletcore.moshi.MSignDataPayload
import io.mywallet.app_air.walletcore.moshi.MStakeHistoryItem
import io.mywallet.app_air.walletcore.moshi.MSwapCexValidateAddressParams
import io.mywallet.app_air.walletcore.moshi.MSwapCexValidateAddressResult
import io.mywallet.app_air.walletcore.moshi.MTonPlugin
import io.mywallet.app_air.walletcore.moshi.MWalletPermission
import io.mywallet.app_air.walletcore.moshi.ReturnStrategy
import io.mywallet.app_air.walletcore.moshi.StakingState
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ActionPresentation
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2AnswerFeedbackResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Attachment
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2CachedMessages
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2FollowUpReference
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2FuturesTrade
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2HintsResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2HostContextUpdate
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2MutationResult
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedPage
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ProblemReportResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ResolvedAction
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2RunResult
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportAttachmentUpload
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportAttachmentUploadResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportReplyTime
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadBegin
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadBeginResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadChunk
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2SupportUploadCompletion
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadCreateRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadCreateResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDeleteResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDigestRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadHydration
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadNewsRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadUpdate
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2TranscriptionRequest
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2TranscriptionResponse
import io.mywallet.app_air.walletcore.moshi.inject.ApiDappConnectionRequest
import io.mywallet.app_air.walletcore.moshi.inject.ApiDappDisconnectRequest
import io.mywallet.app_air.walletcore.moshi.inject.ApiDappSessionChain
import io.mywallet.app_air.walletcore.moshi.inject.ApiDappSignDataRequest
import io.mywallet.app_air.walletcore.moshi.inject.ApiDappTransactionRequest
import io.mywallet.app_air.walletcore.moshi.ledger.MLedgerWalletInfo
import java.lang.reflect.Type
import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject

abstract class ApiMethod<T> {
    abstract val name: String
    abstract val type: Type
    abstract val arguments: String

    /* Other */
    object Other {
        class GetLogs : ApiMethod<JSONArray?>() {
            override val name = "getLogs"
            override val type: Type = JSONArray::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        class SetIsAppFocused(isFocused: Boolean) : ApiMethod<Array<String>>() {
            override val name: String = "setIsAppFocused"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .boolean(isFocused)
                .build()
        }

        /** Whether [text], about to leave the app, may hold a private key or a part of a phrase */
        class GetHasSentSecret(text: String) : ApiMethod<Boolean>() {
            override val name: String = "getHasSentSecret"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(text)
                .build()
        }

        /**
         * Switches the account data between the backend transport and the direct requests of the wallet. From then on
         * the backend config no longer switches it in this SDK.
         */
        class SetIsTransportEnabled(isEnabled: Boolean) : ApiMethod<Unit>() {
            override val name: String = "setIsTransportEnabled"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .boolean(isEnabled)
                .build()
        }

        /**
         * Polls the active account config after a short random delay, instead of waiting for the next
         * scheduled poll. The delay keeps the clients whose mint countdown ends together from all asking at once.
         * While the poll fails or the sale still looks closed, the SDK polls again a few times with a growing delay.
         * A call while these polls run joins them. Does nothing if the active account has no config polling.
         */
        class PollAccountConfigAtMintStart : ApiMethod<Unit>() {
            override val name: String = "pollAccountConfigAtMintStart"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder().build()
        }

        class SetLangCode(langCode: String) : ApiMethod<Array<String>>() {
            override val name: String = "setLangCode"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(langCode)
                .build()
        }

        class WaitForLedgerApp(chain: MBlockchain, options: Options? = null) :
            ApiMethod<Boolean>() {
            @JsonClass(generateAdapter = true)
            data class Options(val timeout: Int? = null, val attemptPause: Int? = null)

            override val name: String = "waitForLedgerApp"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .jsObject(options, Options::class.java)
                .build()
        }

        class RenderBlurredReceiveBg(chain: MBlockchain, options: Options? = null) :
            ApiMethod<String>() {
            @JsonClass(generateAdapter = true)
            data class Options(
                val width: Int? = null,
                val height: Int? = null,
                val blurPx: Int? = null,
                val quality: Double? = null,
                val overlay: String? = null,
                val scale: Int? = null
            )

            override val name = "renderBlurredReceiveBg"
            override val type: Type = String::class.java
            override val arguments = ArgumentsBuilder()
                .string(chain.name)
                .jsObject(options, Options::class.java)
                .build()
        }

        class GetMoonpayOnrampUrl(params: Params) : ApiMethod<GetMoonpayOnrampUrl.Result>() {
            @JsonClass(generateAdapter = true)
            data class Params(
                val chain: String,
                // Address of every wallet chain, so MoonPay delivers each selected currency to the
                // matching network's address (preventing a cross-network mismatch)
                val addressByChain: Map<String, String>,
                val theme: String,
                val currency: String
            )

            @JsonClass(generateAdapter = true)
            data class Result(val url: String)

            override val name: String = "getMoonpayOnrampUrl"
            override val type: Type = Result::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(params, Params::class.java)
                .build()
        }

        class GetMoonpayOfframpUrl(params: Params) : ApiMethod<GetMoonpayOfframpUrl.Result>() {
            @JsonClass(generateAdapter = true)
            data class Params(
                val chain: String,
                val address: String,
                val theme: String,
                val currency: String,
                val amount: String,
                val baseUrl: String
            )

            @JsonClass(generateAdapter = true)
            data class Result(val url: String)

            override val name: String = "getMoonpayOfframpUrl"
            override val type: Type = Result::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(params, Params::class.java)
                .build()
        }

        class GetEnvironmentVariables : ApiMethod<MEnvironmentVariables>() {
            override val name: String = "getEnvironmentVariables"
            override val type: Type = MEnvironmentVariables::class.java
            override val arguments: String = ArgumentsBuilder()
                .build()
        }
    }

    /* Auth */
    object Auth {
        class RepairInvalidBip39TonAuthTokens : ApiMethod<Unit>() {
            override val name: String = "repairInvalidBip39TonAuthTokens"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .build()
        }

        class GetMultichainUpgradeCandidateIds(accountIds: List<String>) :
            ApiMethod<Array<String>>() {
            override val name: String = "getMultichainUpgradeCandidateIds"
            override val type: Type = Array<String>::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsArray(accountIds, String::class.java)
                .build()
        }

        class LoadAccountsWalletVersions(accountIds: List<String>) : ApiMethod<Unit>() {
            override val name: String = "loadAccountsWalletVersions"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsArray(accountIds, String::class.java)
                .build()
        }

        class UpgradeMultichainAccounts(enclaveToken: String, accountIds: List<String>) :
            ApiMethod<Unit>() {
            override val name: String = "upgradeMultichainAccounts"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(enclaveToken)
                .jsArray(accountIds, String::class.java)
                .build()
        }

        class GenerateMnemonic : ApiMethod<Array<String>>() {
            override val name: String = "generateMnemonic"
            override val type: Type = Array<String>::class.java
            override val arguments: String = ArgumentsBuilder()
                .boolean(true)
                .build()
        }

        class GetLedgerWallets(
            chain: MBlockchain,
            network: MBlockchainNetwork,
            startWalletIndex: Int,
            count: Int
        ) : ApiMethod<Array<MLedgerWalletInfo>>() {
            override val name: String = "getLedgerWallets"
            override val type: Type = Array<MLedgerWalletInfo>::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .string(network.value)
                .number(startWalletIndex)
                .number(count)
                .build()
        }

        class ImportLedgerWallet(network: MBlockchainNetwork, accountInfo: MApiLedgerAccountInfo) :
            ApiMethod<MImportedWalletResponse>() {
            override val name: String = "importLedgerAccount"
            override val type: Type = MImportedWalletResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(network.value)
                .jsObject(accountInfo, MApiLedgerAccountInfo::class.java)
                .build()
        }

        class ImportViewAccount(
            network: MBlockchainNetwork,
            addressByChain: Map<MBlockchain, String>
        ) : ApiMethod<MImportedViewWalletResponse>() {
            override val name: String = "importViewAccount"
            override val type: Type = MImportedViewWalletResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(network.value)
                .jsonObject(
                    JSONObject().apply {
                        addressByChain.forEach { (chain, address) ->
                            put(chain.name, address)
                        }
                    }
                )
                .build()
        }
    }

    /* Wallet Data */
    object WalletData {
        class GetAddressInfo(
            chain: MBlockchain,
            network: MBlockchainNetwork,
            addressOrDomain: String
        ) : ApiMethod<MApiGetAddressInfoResult>() {
            override val name: String = "getAddressInfo"
            override val type: Type = MApiGetAddressInfoResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .string(network.value)
                .string(addressOrDomain)
                .build()
        }

        class DecryptComment(accountId: String, activity: MApiTransaction, enclaveToken: String) :
            ApiMethod<String>() {
            override val name: String = "decryptComment"
            override val type: Type = String::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(activity, MApiTransaction::class.java)
                .string(enclaveToken)
                .build()
        }

        class FetchActivityDetails(accountId: String, activity: MApiTransaction) :
            ApiMethod<MApiTransaction>() {
            override val name: String = "fetchActivityDetails"
            override val type: Type = MApiTransaction::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(activity, MApiTransaction::class.java)
                .build()
        }

        class ReconcileActivityUpdate(
            accountId: String,
            previousActivities: List<MApiTransaction>,
            confirmedActivities: List<MApiTransaction>,
            pendingActivities: List<MApiTransaction>?,
            contextActivities: List<MApiTransaction>? = null,
            chain: MBlockchain? = null
        ) : ApiMethod<MApiReconcileActivityUpdateResult>() {
            /** [chain] is the one a `newActivities` update names, which tells who sent it when it brings no activity */
            @JsonClass(generateAdapter = true)
            data class Options(
                val contextActivities: List<MApiTransaction>? = null,
                val chain: MBlockchain? = null
            )

            override val name: String = "reconcileActivityUpdate"
            override val type: Type = MApiReconcileActivityUpdateResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsArray(previousActivities, MApiTransaction::class.java)
                .jsArray(confirmedActivities, MApiTransaction::class.java)
                .jsObject(
                    pendingActivities,
                    Types.newParameterizedType(List::class.java, MApiTransaction::class.java)
                )
                .jsObject(Options(contextActivities, chain), Options::class.java)
                .build()
        }

        /**
         * To be called after an `initialAccountActivities` update is applied, with the pending rows of the backend
         * (`:backend-swap`, `:backend-perps`) the app still holds that the update did not carry. The backend
         * transport answers with `newActivities` updates of those rows as they are now, and the SDK with one that
         * ends as expired a held exchange the backend has deleted. It refuses more than 100 rows.
         */
        class RefreshHeldActivities(accountId: String, activities: List<MApiTransaction>) :
            ApiMethod<Unit>() {
            override val name: String = "refreshHeldActivities"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsArray(activities, MApiTransaction::class.java)
                .build()
        }

        class FetchPastActivities(
            accountId: String,
            limit: Int,
            tokenId: String?,
            toTimestamp: Long?
        ) : ApiMethod<FetchPastActivities.Result>() {

            @JsonClass(generateAdapter = true)
            data class Result(val activities: List<MApiTransaction>, val hasMore: Boolean)

            override val name: String = "fetchPastActivities"
            override val type: Type = Result::class.java
            override val arguments: String = run {
                var builder = ArgumentsBuilder()
                    .string(accountId)
                    .number(limit)
                    .string(tokenId)

                toTimestamp?.let {
                    builder = builder.number(it)
                }

                builder.build()
            }
        }

        class FetchTransactionById(options: Options) : ApiMethod<List<MApiTransaction>>() {

            @JsonClass(generateAdapter = true)
            data class Options(
                val chain: String,
                val network: String,
                val walletAddress: String,
                val txId: String? = null,
                val txHash: String? = null
            )

            override val name: String = "fetchTransactionById"
            override val type: Type =
                Types.newParameterizedType(List::class.java, MApiTransaction::class.java)
            override val arguments: String = ArgumentsBuilder()
                .jsObject(options, Options::class.java)
                .build()
        }
    }

    /* Tokens */
    object Tokens {
        class RefreshTokens : ApiMethod<Unit>() {
            override val name: String = "refreshTokens"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .build()
        }

        class BuildTokenId(chain: String, address: String) : ApiMethod<String>() {
            override val name: String = "buildTokenId"
            override val type: Type = String::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain)
                .string(address)
                .build()
        }

        class FetchTokenDetails(assets: List<String>) : ApiMethod<List<MApiTokenDetails>>() {
            override val name: String = "fetchTokenDetails"
            override val type: Type =
                Types.newParameterizedType(List::class.java, MApiTokenDetails::class.java)
            override val arguments: String = ArgumentsBuilder()
                .jsArray(assets, String::class.java)
                .build()
        }

        class FetchMarketAssets(langCode: String) : ApiMethod<MApiMarketAssetsResponse>() {
            override val name: String = "fetchMarketAssets"
            override val type: Type = MApiMarketAssetsResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(langCode)
                .build()
        }

        class FetchPriceHistory(token: MToken, period: MHistoryTimePeriod, baseCurrency: String) :
            ApiMethod<ApiPriceHistory>() {
            override val name: String = "fetchPriceHistory"
            override val type: Type = ApiPriceHistory::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(token.tokenId)
                .string(period.value)
                .string(baseCurrency)
                .jsonObject(
                    JSONObject().apply {
                        put("chain", token.chain)
                        put("tokenAddress", token.tokenAddress)
                        put("symbol", token.symbol)
                    }
                )
                .build()
        }
    }

    object Settings {
        class FetchMnemonic(accountId: String, enclaveToken: String) : ApiMethod<Array<String>>() {
            override val name: String = "fetchMnemonic"
            override val type: Type = Array<String>::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .build()
        }

        class GetWalletVariants(accountId: String, page: Int, mnemonic: Array<String>) :
            ApiMethod<Array<ApiGroupedWalletVariant>>() {
            override val name: String = "getWalletVariants"
            override val type: Type = Array<ApiGroupedWalletVariant>::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .number(page)
                .jsArray(mnemonic.toList(), String::class.java)
                .build()
        }

        class CreateSubWallet(accountId: String, enclaveToken: String) :
            ApiMethod<ApiCreateSubWalletResult>() {
            override val name: String = "createSubWallet"
            override val type: Type = ApiCreateSubWalletResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .build()
        }

        class AddSubWallet(accountId: String, byChain: Map<String, ApiSubWallet>) :
            ApiMethod<ApiAddSubWalletResult>() {
            override val name: String = "addSubWallet"
            override val type: Type = ApiAddSubWalletResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(
                    byChain,
                    Types.newParameterizedType(
                        Map::class.java,
                        String::class.java,
                        ApiSubWallet::class.java
                    )
                )
                .build()
        }

        class AddAllFoundSubwallets(
            accountId: String,
            foundWallets: List<Map<String, ApiSubWallet>>
        ) : ApiMethod<ApiAddAllFoundSubwalletsResult>() {
            override val name: String = "addAllFoundSubwallets"
            override val type: Type = ApiAddAllFoundSubwalletsResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsArray(
                    foundWallets,
                    Types.newParameterizedType(
                        Map::class.java,
                        String::class.java,
                        ApiSubWallet::class.java
                    )
                )
                .build()
        }
    }

    /* Transfer */

    object Transfer {
        class CheckTransactionDraft(chain: MBlockchain, options: MApiCheckTransactionDraftOptions) :
            ApiMethod<MApiCheckTransactionDraftResult>() {
            override val name: String = "checkTransactionDraft"
            override val type: Type = MApiCheckTransactionDraftResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .jsObject(options, MApiCheckTransactionDraftOptions::class.java)
                .build()
        }

        class SubmitTransfer(chain: MBlockchain, options: MApiSubmitTransferOptions) :
            ApiMethod<ApiSubmitTransferResult>() {
            override val name: String = "submitTransfer"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .jsObject(options, MApiSubmitTransferOptions::class.java)
                .build()
        }

        class SignDappTransfers(
            dappChain: ApiDappSessionChain,
            accountId: String,
            transactions: List<ApiDappTransfer>,
            options: Options
        ) : ApiMethod<Any>() {

            @JsonClass(generateAdapter = true)
            data class Options(
                val enclaveToken: String?,
                val validUntil: Long?,
                val vestingAddress: String?,
                val isLegacyOutput: Boolean?
            )

            override val name: String = "signDappTransfers"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(dappChain, ApiDappSessionChain::class.java)
                .string(accountId)
                .jsArray(transactions, ApiDappTransfer::class.java)
                .jsObject(options, Options::class.java)
                .build()
        }

        class SignDappData(
            dappChain: ApiDappSessionChain,
            accountId: String,
            dappUrl: String,
            payloadToSign: MSignDataPayload,
            enclaveToken: String
        ) : ApiMethod<JSONObject>() {

            override val name: String = "signDappData"
            override val type: Type = JSONObject::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(dappChain, ApiDappSessionChain::class.java)
                .string(accountId)
                .string(dappUrl)
                .jsObject(payloadToSign, MSignDataPayload::class.java)
                .string(enclaveToken)
                .build()
        }
    }

    /* Swap */

    object Swap {
        class ResolveSwapDefaults(request: MApiSwapDefaultsRequest) :
            ApiMethod<MApiSwapDefaults>() {
            override val name: String = "resolveSwapDefaults"
            override val type: Type = MApiSwapDefaults::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(request, MApiSwapDefaultsRequest::class.java)
                .build()
        }

        class SwapEstimate(accountId: String, request: MApiSwapEstimateRequest) :
            ApiMethod<MApiSwapEstimateResponse>() {
            override val name: String = "swapEstimate"
            override val type: Type = MApiSwapEstimateResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(
                    request.copy(langCode = WGlobalStorage.getLangCode()),
                    MApiSwapEstimateRequest::class.java
                )
                .build()
        }

        class FetchSwaps(
            accountId: String,
            items: List<MApiFetchSwapItem>,
            existingActivities: List<MApiTransaction> = emptyList()
        ) : ApiMethod<MApiFetchSwapsResult>() {
            override val name: String = "fetchSwaps"
            override val type: Type = MApiFetchSwapsResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsArray(items, MApiFetchSwapItem::class.java)
                .jsArray(existingActivities, MApiTransaction::class.java)
                .build()
        }

        class ConfirmSwapMfaRequest(accountId: String, swapId: String, txHash: String) :
            ApiMethod<Unit>() {
            override val name: String = "confirmSwapMfaRequest"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(swapId)
                .string(txHash)
                .build()
        }

        class SwapCexEstimate(accountId: String, request: MApiSwapEstimateRequest) :
            ApiMethod<MApiSwapCexEstimateResponse>() {
            override val name: String = "swapEstimate"
            override val type: Type = MApiSwapCexEstimateResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(
                    request.copy(langCode = WGlobalStorage.getLangCode()),
                    MApiSwapEstimateRequest::class.java
                )
                .build()
        }

        class SwapCexCreateTransaction(
            accountId: String,
            enclaveToken: String,
            request: MApiSwapCexCreateTransactionRequest
        ) : ApiMethod<MApiSwapCexCreateTransactionResponse>() {
            override val name: String = "swapCexCreateTransaction"
            override val type: Type = MApiSwapCexCreateTransactionResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .jsObject(request, MApiSwapCexCreateTransactionRequest::class.java)
                .build()
        }

        class SwapBuildTransfer(
            accountId: String,
            enclaveToken: String,
            request: MApiSwapBuildRequest
        ) : ApiMethod<MApiSwapBuildResponse>() {
            override val name: String = "swapBuildTransfer"
            override val type: Type = MApiSwapBuildResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .jsObject(request, MApiSwapBuildRequest::class.java)
                .build()
        }

        class SwapSubmit(
            chain: MBlockchain,
            accountId: String,
            enclaveToken: String,
            transfers: List<MApiSwapTransfer>?,
            historyItem: MApiSwapHistoryItem,
            withDiesel: Boolean,
            transaction: String?,
            calls: List<MApiEvmSwapCall>? = null,
            transactionRequest: MApiEvmSwapTransactionRequest? = null,
            needsBatch: Boolean? = null,
            moshi: Moshi? = null
        ) : ApiMethod<ApiSubmitTransferResult>() {
            override val name: String = "swapSubmit"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder(moshi)
                .string(chain.name)
                .string(accountId)
                .string(enclaveToken)
                .jsObject(
                    transfers,
                    Types.newParameterizedType(List::class.java, MApiSwapTransfer::class.java)
                )
                .jsObject(historyItem, MApiSwapHistoryItem::class.java)
                .boolean(withDiesel)
                .string(transaction)
                .jsObject(
                    calls,
                    Types.newParameterizedType(List::class.java, MApiEvmSwapCall::class.java)
                )
                .jsObject(transactionRequest, MApiEvmSwapTransactionRequest::class.java)
                .boolean(needsBatch)
                .build()
        }

        class SwapCexValidateAddress(params: MSwapCexValidateAddressParams) :
            ApiMethod<MSwapCexValidateAddressResult>() {
            override val name: String = "swapCexValidateAddress"
            override val type: Type = MSwapCexValidateAddressResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(params, MSwapCexValidateAddressParams::class.java)
                .build()
        }

        class SwapCexEstimateGaslessDeposit(
            chain: MBlockchain,
            options: MApiGaslessCexDepositOptions,
            moshi: Moshi? = null
        ) : ApiMethod<MApiGaslessCexDepositEstimate?>() {
            override val name: String = "swapCexEstimateGaslessDeposit"
            override val type: Type = MApiGaslessCexDepositEstimate::class.java
            override val arguments: String = ArgumentsBuilder(moshi)
                .string(chain.name)
                .jsObject(options, MApiGaslessCexDepositOptions::class.java)
                .build()
        }

        /** Answers with an error when the relayer would refuse the deposit or take more than `dieselFeeCap` for it */
        class SwapCexCheckGaslessDeposit(
            chain: MBlockchain,
            options: MApiGaslessCexDepositOptions,
            dieselFeeCap: BigInteger,
            moshi: Moshi? = null
        ) : ApiMethod<Any?>() {
            override val name: String = "swapCexCheckGaslessDeposit"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder(moshi)
                .string(chain.name)
                .jsObject(options, MApiGaslessCexDepositOptions::class.java)
                .bigInt(dieselFeeCap)
                .build()
        }

        class SwapCexSubmit(
            chain: MBlockchain,
            options: MApiSubmitTransferOptions,
            swapId: String,
            /** Sends the deposit through the gasless relayer, refusing a relayer fee in the token above this */
            dieselFeeCap: BigInteger?,
            moshi: Moshi? = null
        ) : ApiMethod<ApiSubmitTransferResult>() {
            override val name: String = "swapCexSubmit"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder(moshi)
                .string(chain.name)
                .jsObject(options, MApiSubmitTransferOptions::class.java)
                .string(swapId)
                // The SDK takes any value in this position, `null` included, for a cap
                .apply { dieselFeeCap?.let { bigInt(it) } }
                .build()
        }
    }

    /* Ton Connect */

    object DApp {
        class GetDapps(accountId: String) : ApiMethod<List<ApiDapp>>() {
            override val name: String = "getDapps"
            override val type: Type =
                Types.newParameterizedType(List::class.java, ApiDapp::class.java)
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        class TonConnectHandleDeepLink(
            url: String,
            isFromInAppBrowser: Boolean? = null,
            identifier: String? = null
        ) : ApiMethod<ReturnStrategy?>() {
            override val name: String = "tonConnect_handleDeepLink"
            override val type: Type = ReturnStrategy::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(url)
                .boolean(isFromInAppBrowser)
                .string(identifier)
                .build()
        }

        class ConfirmDappRequestSendTransaction(promiseId: String, signedMessages: JSONArray) :
            ApiMethod<Unit>() {
            override val name: String = "confirmDappRequestSendTransaction"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .jsObject(signedMessages, JSONArray::class.java)
                .build()
        }

        class ConfirmDappRequestSendTransactionMfa(promiseId: String, mfaRequestHash: String) :
            ApiMethod<Unit>() {
            @JsonClass(generateAdapter = true)
            data class Payload(val mfaRequestHash: String)

            override val name: String = "confirmDappRequestSendTransaction"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .jsObject(Payload(mfaRequestHash), Payload::class.java)
                .build()
        }

        class ConfirmDappRequestSignData(promiseId: String, signedData: JSONObject) :
            ApiMethod<Unit>() {
            override val name: String = "confirmDappRequestSignData"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .jsObject(signedData, JSONObject::class.java)
                .build()
        }

        class SignDappProof(
            dappChains: List<ApiDappSessionChain>,
            accountId: String,
            proofData: ApiTonConnectProof?,
            enclaveToken: String
        ) : ApiMethod<SignDappProof.Result>() {

            @JsonClass(generateAdapter = true)
            data class Result(val signatures: List<String>, val publicKeys: List<String>? = null)

            override val name: String = "signDappProof"
            override val type: Type = Result::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsArray(dappChains, ApiDappSessionChain::class.java)
                .string(accountId)
                .jsObject(proofData, ApiTonConnectProof::class.java)
                .string(enclaveToken)
                .build()
        }

        class ConfirmDappRequestConnect(promiseId: String, request: Request) : ApiMethod<Unit>() {
            override val name: String = "confirmDappRequestConnect"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .jsObject(request, Request::class.java)
                .build()

            @JsonClass(generateAdapter = true)
            data class Request(
                val accountId: String? = null,
                val proofSignatures: List<String>? = null,
                val proofPublicKeys: List<String>? = null
            )
        }
        class CancelDappRequest(promiseId: String, reason: String?) : ApiMethod<Unit>() {
            override val name: String = "cancelDappRequest"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .apply { reason?.let { string(it) } }
                .build()
        }

        class RecordTonConnectEvent(eventName: String, promiseId: String) : ApiMethod<Unit>() {
            override val name: String = "recordTonConnectEvent"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsonObject(
                    JSONObject().apply {
                        put("event_name", eventName)
                        put("promiseId", promiseId)
                    }
                )
                .build()
        }

        class DeleteDapp(accountId: String, url: String, uniqueId: String) :
            ApiMethod<Boolean?>() {
            override val name: String = "deleteDapp"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(url)
                .string(uniqueId)
                .string(null)
                .build()
        }

        class DeleteAllDapps(accountId: String) : ApiMethod<Boolean>() {
            override val name: String = "deleteAllDapps"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        object Inject {
            @JsonClass(generateAdapter = true)
            data class DAppArg(
                val url: String,
                val urlTrustStatus: String = "verified",
                var accountId: String
            )

            class TonConnectConnect(
                dApp: DAppArg,
                request: ApiDappConnectionRequest,
                requestId: Int
            ) : ApiMethod<JSONObject>() {
                override val name: String = "tonConnect_connect"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, ApiDappConnectionRequest::class.java)
                    .number(requestId)
                    .build()
            }

            class TonConnectReconnect(dApp: DAppArg, requestId: Int) : ApiMethod<JSONObject>() {
                override val name: String = "tonConnect_reconnect"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .number(requestId)
                    .build()
            }

            class TonConnectDisconnect(dApp: DAppArg, request: ApiDappDisconnectRequest) :
                ApiMethod<JSONObject>() {
                override val name: String = "tonConnect_disconnect"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, ApiDappDisconnectRequest::class.java)
                    .build()
            }

            class TonConnectSendTransaction(dApp: DAppArg, request: ApiDappTransactionRequest) :
                ApiMethod<JSONObject>() {
                override val name: String = "tonConnect_sendTransaction"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, ApiDappTransactionRequest::class.java)
                    .build()
            }

            class TonConnectSignData(dApp: DAppArg, request: ApiDappSignDataRequest) :
                ApiMethod<JSONObject>() {
                override val name: String = "tonConnect_signData"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, ApiDappSignDataRequest::class.java)
                    .build()
            }

            class WalletConnectConnect(dApp: DAppArg, request: Any, requestId: Int) :
                ApiMethod<JSONObject>() {
                override val name: String = "walletConnect_connect"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, Any::class.java)
                    .number(requestId)
                    .build()
            }

            class WalletConnectReconnect(dApp: DAppArg, requestId: Int) : ApiMethod<JSONObject>() {
                override val name: String = "walletConnect_reconnect"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .number(requestId)
                    .build()
            }

            class WalletConnectDisconnect(dApp: DAppArg, request: Any) : ApiMethod<JSONObject>() {
                override val name: String = "walletConnect_disconnect"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, Any::class.java)
                    .build()
            }

            class WalletConnectSendTransaction(dApp: DAppArg, request: Any) :
                ApiMethod<JSONObject>() {
                override val name: String = "walletConnect_sendTransaction"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, Any::class.java)
                    .build()
            }

            class WalletConnectSignData(dApp: DAppArg, request: Any) : ApiMethod<JSONObject>() {
                override val name: String = "walletConnect_signData"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, Any::class.java)
                    .build()
            }

            class WalletConnectProxyEvmRpc(dApp: DAppArg, request: Any) : ApiMethod<JSONObject>() {
                override val name: String = "walletConnect_proxyEvmRpc"
                override val type: Type = JSONObject::class.java
                override val arguments: String = ArgumentsBuilder()
                    .jsObject(dApp, DAppArg::class.java)
                    .jsObject(request, Any::class.java)
                    .build()
            }
        }

        class WalletConnectHandleDeepLink(url: String, shouldReturnToDapp: Boolean) :
            ApiMethod<Any?>() {
            override val name: String = "walletConnect_handleDeepLink"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(url)
                .boolean(shouldReturnToDapp)
                .build()
        }

        class ConfirmWalletConnectPaySignTransaction(
            promiseId: String,
            signedTransactions: JSONArray
        ) : ApiMethod<Unit>() {
            override val name: String = "confirmWalletConnectPaySignTransaction"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .jsObject(signedTransactions, JSONArray::class.java)
                .build()
        }

        class ConfirmWalletConnectPaySignData(promiseId: String, signedData: JSONObject) :
            ApiMethod<Unit>() {
            override val name: String = "confirmWalletConnectPaySignData"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .jsObject(signedData, JSONObject::class.java)
                .build()
        }

        class CompleteWalletConnectPayDataCollection(promiseId: String) : ApiMethod<Unit>() {
            override val name: String = "completeWalletConnectPayDataCollection"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .build()
        }

        class ConfirmWalletConnectPayOptionSelection(promiseId: String, optionId: String) :
            ApiMethod<Unit>() {
            override val name: String = "confirmWalletConnectPayOptionSelection"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .string(optionId)
                .build()
        }

        class CancelWalletConnectPay(promiseId: String, reason: String?) : ApiMethod<Unit>() {
            override val name: String = "cancelWalletConnectPay"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(promiseId)
                .apply { reason?.let { string(it) } }
                .build()
        }

        class RefreshWalletConnectPayOptionSelection(
            paymentLink: String,
            accountId: String,
            promiseId: String
        ) : ApiMethod<Unit>() {
            override val name: String = "refreshWalletConnectPayOptionSelection"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(paymentLink)
                .string(accountId)
                .string(promiseId)
                .build()
        }
    }

    /* Domains */
    object Domains {
        class CheckDnsRenewalDraft(accountId: String, nfts: List<ApiNft>) :
            ApiMethod<CheckDnsRenewalDraft.Result>() {

            @JsonClass(generateAdapter = true)
            data class Result(val realFee: BigInteger)

            override val name: String = "checkDnsRenewalDraft"
            override val type: Type = Result::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsArray(nfts, ApiNft::class.java)
                .build()
        }

        class SubmitDnsRenewal(
            accountId: String,
            enclaveToken: String,
            nfts: List<ApiNft>,
            realFee: BigInteger
        ) : ApiMethod<List<ApiSubmitTransfersResult>>() {
            override val name: String = "submitDnsRenewal"
            override val type: Type =
                Types.newParameterizedType(List::class.java, ApiSubmitTransfersResult::class.java)
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .jsArray(nfts, ApiNft::class.java)
                .bigInt(realFee)
                .build()
        }

        class CheckDnsChangeWalletDraft(accountId: String, nft: ApiNft, address: String?) :
            ApiMethod<CheckDnsChangeWalletDraft.Result>() {

            @JsonClass(generateAdapter = true)
            data class Result(val realFee: BigInteger)

            override val name: String = "checkDnsChangeWalletDraft"
            override val type: Type = Result::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(nft, ApiNft::class.java)
                .string(address)
                .build()
        }

        class SubmitDnsChangeWallet(
            accountId: String,
            enclaveToken: String,
            nft: ApiNft,
            address: String?,
            realFee: BigInteger
        ) : ApiMethod<ApiSubmitTransferResult>() {

            override val name: String = "submitDnsChangeWallet"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .jsObject(nft, ApiNft::class.java)
                .string(address)
                .bigInt(realFee)
                .build()
        }
    }

    /* Nft */
    object Nft {
        class FetchNftByAddress(network: MBlockchainNetwork, nftAddress: String) :
            ApiMethod<ApiNft?>() {
            override val name: String = "fetchNftByAddress"
            override val type: Type = ApiNft::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(network.value)
                .string(nftAddress)
                .build()
        }

        class CheckNftTransferDraft(chain: MBlockchain, options: MApiCheckNftDraftOptions) :
            ApiMethod<MApiCheckTransactionDraftResult>() {
            override val name: String = "checkNftTransferDraft"
            override val type: Type = MApiCheckTransactionDraftResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .jsObject(options, MApiCheckNftDraftOptions::class.java)
                .build()
        }

        class SubmitNftTransfer(
            chain: MBlockchain,
            accountId: String,
            enclaveToken: String,
            nfts: List<ApiNft>,
            address: String,
            comment: String?,
            fee: BigInteger,
            isNftBurn: Boolean
        ) : ApiMethod<ApiSubmitTransfersResult>() {
            override val name: String = "submitNftTransfers"
            override val type: Type = ApiSubmitTransfersResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .string(accountId)
                .string(enclaveToken)
                .jsObject(
                    nfts.map { it.toDictionary() }.toTypedArray(),
                    Array<JSONObject>::class.java
                )
                .string(address)
                .string(comment)
                .bigInt(fee)
                .boolean(isNftBurn)
                .build()
        }

        class CheckNftOwnership(chain: String, accountId: String, nftAddress: String) :
            ApiMethod<Any>() {
            override val name: String = "checkNftOwnership"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain)
                .string(accountId)
                .string(nftAddress)
                .build()
        }

        class ReportNft(chain: MBlockchain, network: MBlockchainNetwork, nftAddress: String) :
            ApiMethod<Unit>() {
            @JsonClass(generateAdapter = true)
            data class Options(val chain: String, val network: String, val nftAddress: String)

            override val name: String = "reportNft"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(
                    Options(chain.name, network.value, nftAddress),
                    Options::class.java
                )
                .build()
        }

        class FetchNftsFromCollection(accountId: String, collection: Collection) :
            ApiMethod<Any>() {

            @JsonClass(generateAdapter = true)
            data class Collection(val chain: String, val address: String)

            override val name: String = "fetchNftsFromCollection"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(collection, Collection::class.java)
                .build()
        }
    }

    /* Perps */
    object Perps {
        /** [forceAssets] reads the market catalogue, with its mark prices, again instead of the SDK's copy. */
        class GetSnapshot(accountId: String, langCode: String?, forceAssets: Boolean = false) :
            ApiMethod<MApiPerpsSnapshot>() {
            override val name: String = "perpsGetSnapshot"
            override val type: Type = MApiPerpsSnapshot::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(langCode)
                .jsonObject(JSONObject().apply { if (forceAssets) put("forceAssets", true) })
                .build()
        }

        class GetOpenOrders(accountId: String, dex: String = "") :
            ApiMethod<List<MApiPerpsOpenOrder>>() {
            override val name: String = "perpsGetOpenOrders"
            override val type: Type = Types.newParameterizedType(
                List::class.java,
                MApiPerpsOpenOrder::class.java
            )
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(dex)
                .build()
        }

        /** Turns the price stream of every market on or off; each change arrives as `updatePerpsPrices`. */
        class WatchPrices(isWatching: Boolean) : ApiMethod<Unit>() {
            override val name: String = "perpsWatchPrices"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .boolean(isWatching)
                .build()
        }

        class GetMarketSnapshot(langCode: String?) : ApiMethod<MApiPerpsMarketSnapshot>() {
            override val name: String = "perpsGetMarketSnapshot"
            override val type: Type = MApiPerpsMarketSnapshot::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(langCode)
                .build()
        }

        /** USD close prices as `[timestampSeconds, price]`, oldest first. */
        class GetCandles(assetId: String, period: String) : ApiMethod<List<List<Double>>>() {
            override val name: String = "perpsGetCandles"
            override val type: Type = Types.newParameterizedType(
                List::class.java,
                Types.newParameterizedType(List::class.java, Double::class.javaObjectType)
            )
            override val arguments: String = ArgumentsBuilder()
                .string(assetId)
                .string(period)
                .build()
        }

        /** A page of activity, newest first; without a cursor, the latest one. */
        class GetActivityHistory(
            accountId: String,
            cursor: String? = null,
            usePublicApi: Boolean = false
        ) : ApiMethod<MApiPerpsActivityHistory>() {
            override val name: String = "perpsGetActivityHistory"
            override val type: Type = MApiPerpsActivityHistory::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsonObject(JSONObject().put("cursor", cursor))
                .apply { if (usePublicApi) string("public") }
                .build()
        }

        class GetAssetDetail(accountId: String, assetId: String) :
            ApiMethod<MApiPerpsAssetDetail>() {
            override val name: String = "perpsGetAssetDetail"
            override val type: Type = MApiPerpsAssetDetail::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(assetId)
                .build()
        }

        class GetLeverageEstimate(accountId: String, draft: MApiPerpsDraftRequest) :
            ApiMethod<MApiPerpsLeverageEstimate>() {
            override val name: String = "perpsGetLeverageEstimate"
            override val type: Type = MApiPerpsLeverageEstimate::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(draft, MApiPerpsDraftRequest::class.java)
                .build()
        }

        /** What an order needs on Arbitrum, without quoting it. */
        class GetFundingRequirements(accountId: String, draft: MApiPerpsDraftRequest) :
            ApiMethod<MApiPerpsFundingRequirements>() {
            override val name: String = "perpsGetFundingRequirements"
            override val type: Type = MApiPerpsFundingRequirements::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(draft, MApiPerpsDraftRequest::class.java)
                .build()
        }

        class PrepareOrder(accountId: String, draft: MApiPerpsDraftRequest) :
            ApiMethod<MApiPerpsQuote>() {
            override val name: String = "perpsPrepareOrder"
            override val type: Type = MApiPerpsQuote::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(draft, MApiPerpsDraftRequest::class.java)
                .build()
        }

        /** Origin tokens a Near Intents swap can deposit into the perps balance. */
        class GetDepositAssets : ApiMethod<List<MApiPerpsDepositAsset>>() {
            override val name: String = "perpsGetDepositAssets"
            override val type: Type = Types.newParameterizedType(
                List::class.java,
                MApiPerpsDepositAsset::class.java
            )
            override val arguments: String = ArgumentsBuilder().build()
        }

        class PreviewOrder(accountId: String, draft: MApiPerpsDraftRequest) :
            ApiMethod<MApiPerpsQuote>() {
            override val name: String = "perpsPreviewOrder"
            override val type: Type = MApiPerpsQuote::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(draft, MApiPerpsDraftRequest::class.java)
                .build()
        }

        /** Resolves when the order has settled; call once per operation ID. */
        class ExecuteReviewedOrder(
            accountId: String,
            enclaveToken: String,
            quoteId: String,
            operationId: String
        ) : ApiMethod<MApiPerpsOperation>() {
            override val name: String = "perpsExecuteReviewedOrder"
            override val type: Type = MApiPerpsOperation::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .string(quoteId)
                .string(operationId)
                .build()
        }

        /** Reviews the USDC a partial operation can still withdraw; returns the amount. */
        class PrepareWithdrawal(accountId: String, operationId: String) : ApiMethod<String>() {
            override val name: String = "perpsPrepareWithdrawal"
            override val type: Type = String::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(operationId)
                .build()
        }

        class PrepareBalanceWithdrawal(accountId: String) :
            ApiMethod<MApiPerpsBalanceWithdrawal>() {
            override val name: String = "perpsPrepareBalanceWithdrawal"
            override val type: Type = MApiPerpsBalanceWithdrawal::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        class ExecuteBalanceWithdrawal(
            accountId: String,
            enclaveToken: String,
            quoteId: String,
            operationId: String
        ) : ApiMethod<MApiPerpsOperation>() {
            override val name: String = "perpsExecuteBalanceWithdrawal"
            override val type: Type = MApiPerpsOperation::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .string(quoteId)
                .string(operationId)
                .build()
        }

        class CheckBalanceWithdrawalBridge(accountId: String, activityId: String) :
            ApiMethod<String?>() {
            override val name: String = "perpsCheckBalanceWithdrawalBridge"
            override val type: Type = String::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(activityId)
                .build()
        }

        class RetryWithdrawal(accountId: String, enclaveToken: String, operationId: String) :
            ApiMethod<MApiPerpsOperation>() {
            override val name: String = "perpsRetryWithdrawal"
            override val type: Type = MApiPerpsOperation::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .string(operationId)
                .build()
        }

        /** Read-only: restores a saved operation and its account lock after a restart. */
        class ReconcileOperation(accountId: String, operation: MApiPerpsOperation) :
            ApiMethod<MApiPerpsOperation>() {
            override val name: String = "perpsReconcileOperation"
            override val type: Type = MApiPerpsOperation::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(operation, MApiPerpsOperation::class.java)
                .build()
        }
    }

    /* Staking */

    /** Reviews and quotes go back as the SDK sent them */
    object Operations {
        class GetAll(accountId: String) : ApiMethod<List<MApiOperation>>() {
            override val name: String = "operationsGetAll"
            override val type: Type =
                Types.newParameterizedType(List::class.java, MApiOperation::class.java)
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        /** Returns at once; progress arrives through `updateOperations` */
        class Resume(id: String, enclaveToken: String?) : ApiMethod<MApiOperation>() {
            override val name: String = "operationsResume"
            override val type: Type = MApiOperation::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(id)
                .string(enclaveToken)
                .build()
        }

        class Dismiss(id: String) : ApiMethod<Unit>() {
            override val name: String = "operationsDismiss"
            override val type: Type = Unit::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(id)
                .build()
        }
    }

    object Portfolio {
        enum class HistoryKind(val methodName: String) {
            NET_WORTH("fetchPortfolioNetWorthHistory"),
            PNL_CUMULATIVE("fetchPortfolioPnlCumulativeHistory"),
            PNL("fetchPortfolioPnlHistory")
        }

        class FetchHistory(
            kind: HistoryKind,
            wallets: List<String>,
            baseCurrency: String,
            params: Params
        ) : ApiMethod<ApiPortfolioHistoryResponse>() {
            @JsonClass(generateAdapter = true)
            data class Params(val from: String, val to: String, val density: String)

            override val name: String = kind.methodName
            override val type: Type = ApiPortfolioHistoryResponse::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsArray(wallets, String::class.java)
                .string(baseCurrency)
                .jsObject(params, Params::class.java)
                .build()
        }
    }

    object Staking {
        class CheckForeignUnstakeDraft(accountId: String, chain: String, providerName: String) :
            ApiMethod<ApiForeignUnstakeDraft>() {
            override val name: String = "checkForeignUnstakeDraft"
            override val type: Type = ApiForeignUnstakeDraft::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(chain)
                .string(providerName)
                .build()
        }

        class SubmitForeignUnstake(
            accountId: String,
            chain: String,
            providerName: String,
            draft: ApiForeignUnstakeDraft,
            enclaveToken: String
        ) : ApiMethod<ApiSubmitTransfersResult>() {
            override val name: String = "submitForeignUnstake"
            override val type: Type = ApiSubmitTransfersResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(chain)
                .string(providerName)
                .jsObject(draft, ApiForeignUnstakeDraft::class.java)
                .string(enclaveToken)
                .build()
        }

        class CheckStakeDraft(accountId: String, amount: BigInteger, state: StakingState) :
            ApiMethod<MApiCheckStakeDraftResult>() {
            override val name: String = "checkStakeDraft"
            override val type: Type = MApiCheckStakeDraftResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .bigInt(amount)
                .jsObject(state, StakingState::class.java)
                .build()
        }

        class CheckUnstakeDraft(accountId: String, amount: BigInteger, state: StakingState) :
            ApiMethod<MApiCheckStakeDraftResult>() {
            override val name: String = "checkUnstakeDraft"
            override val type: Type = MApiCheckStakeDraftResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .bigInt(amount)
                .jsObject(state, StakingState::class.java)
                .build()
        }

        class SubmitStakingClaimOrUnlock(
            accountId: String,
            enclaveToken: String,
            state: StakingState,
            realFee: BigInteger
        ) : ApiMethod<ApiSubmitTransferResult>() {
            override val name: String = "submitStakingClaimOrUnlock"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .jsObject(state, StakingState::class.java)
                .bigInt(realFee)
                .build()
        }

        class GetStakingHistory(accountId: String) : ApiMethod<List<MStakeHistoryItem>>() {
            override val name: String = "getStakingHistory"
            override val type: Type =
                Types.newParameterizedType(List::class.java, MStakeHistoryItem::class.java)
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        class SubmitStake(
            accountId: String,
            amount: BigInteger,
            stakingState: StakingState,
            enclaveToken: String,
            realFee: BigInteger
        ) : ApiMethod<ApiSubmitTransferResult>() {
            override val name: String = "submitStake"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .bigInt(amount)
                .jsObject(stakingState, StakingState::class.java)
                .bigInt(realFee)
                .build()
        }

        class SubmitUnstake(
            accountId: String,
            amount: BigInteger,
            stakingState: StakingState,
            enclaveToken: String,
            realFee: BigInteger
        ) : ApiMethod<ApiSubmitTransferResult>() {
            override val name: String = "submitUnstake"
            override val type: Type = ApiSubmitTransferResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .bigInt(amount)
                .jsObject(stakingState, StakingState::class.java)
                .bigInt(realFee)
                .build()
        }
    }

    /* Notifications */
    object Notifications {
        class SubscribeNotifications(props: Props) : ApiMethod<JSONObject>() {

            @JsonClass(generateAdapter = true)
            data class Props(
                val userToken: String,
                val addresses: List<ApiNotificationAddress>,
                val langCode: String,
                val platform: String = "android"
            )

            override val name: String = "subscribeNotifications"
            override val type: Type = JSONObject::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(props, Props::class.java)
                .build()
        }

        class SetNewsNotifications private constructor(props: Props, builder: ArgumentsBuilder) :
            ApiMethod<JSONObject>() {
            constructor(props: Props) : this(props, ArgumentsBuilder())
            internal constructor(props: Props, moshi: Moshi) : this(props, ArgumentsBuilder(moshi))

            @JsonClass(generateAdapter = true)
            data class Props(
                val mode: String,
                val userToken: String,
                val langCode: String,
                val digestHour: Int,
                // A request stored without a minute was applied on the hour
                val digestMinute: Int = 0,
                val timeZone: String,
                val platform: String = "android"
            )

            override val name = "setNewsNotifications"
            override val type: Type = JSONObject::class.java
            override val arguments = builder.jsObject(props, Props::class.java).build()
        }

        class UnsubscribeNotifications(props: Props) : ApiMethod<Any>() {

            @JsonClass(generateAdapter = true)
            data class Props(val userToken: String, val addresses: List<ApiNotificationAddress>)

            override val name: String = "unsubscribeNotifications"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .jsObject(props, Props::class.java)
                .build()
        }
    }

    /* MFA */
    object ReserveKeys {
        @JsonClass(generateAdapter = true)
        data class PreparedRegistration(val address: String, val boc: String, val bodyHash: String)

        class PrepareRegistration(accountId: String, enclaveToken: String) :
            ApiMethod<PreparedRegistration>() {
            override val name: String = "prepareReserveKeyRegistration"
            override val type: Type = PreparedRegistration::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(enclaveToken)
                .build()
        }

        /** Estimates the publishing transfer without reading a secret */
        class CheckRegistrationDraft(accountId: String) :
            ApiMethod<MApiCheckTransactionDraftResult>() {
            override val name: String = "checkReserveKeyRegistrationDraft"
            override val type: Type = MApiCheckTransactionDraftResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        /** Tells whether the account has a recovery phrase to derive the record from, reading no secret */
        class CheckSupport(accountId: String) : ApiMethod<Boolean>() {
            override val name: String = "checkReserveKeySupport"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        /** Tells whether the wallet published any record; its keys are unverified */
        class HasRecord(accountId: String) : ApiMethod<Boolean>() {
            override val name: String = "hasReserveKeyRecord"
            override val type: Type = Boolean::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        /** Answers the publication as a map with `address`, `bodyHash` and `txHash`, or `false` */
        class FindPublication(accountId: String, bodyHash: String, isAwaitedByUser: Boolean) :
            ApiMethod<Any>() {
            override val name: String = "findReserveKeyPublication"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(bodyHash)
                .boolean(isAwaitedByUser)
                .build()
        }
    }

    object Mfa {
        class FetchMfaRecoveryState(accountId: String) : ApiMethod<MfaRecoveryState>() {
            override val name = "fetchMfaRecoveryState"
            override val type: Type = MfaRecoveryState::class.java
            override val arguments = ArgumentsBuilder().string(accountId).build()
        }
        class StartOrFinishMfaRecovery(accountId: String, password: String, isFinishing: Boolean) :
            ApiMethod<MfaRecoveryState>() {
            override val name = "startOrFinishMfaRecovery"
            override val type: Type = MfaRecoveryState::class.java
            override val arguments = ArgumentsBuilder().string(
                accountId
            ).string(password).boolean(isFinishing).build()
        }
        class CancelMfaRecovery(accountId: String, password: String) :
            ApiMethod<MfaRecoveryState>() {
            override val name = "cancelMfaRecovery"
            override val type: Type = MfaRecoveryState::class.java
            override val arguments = ArgumentsBuilder().string(accountId).string(password).build()
        }

        @JsonClass(generateAdapter = true)
        data class ApiMfaRequestCreated(val reqId: String)

        class FetchMfaRequest(hash: String) : ApiMethod<FetchMfaRequest.ApiMfaRequest>() {
            @JsonClass(generateAdapter = true)
            data class ApiMfaRequest(
                val payload: String,
                val signature: String,
                val isConfirmed: Boolean,
                val txHash: String
            )

            override val name: String = "fetchMfaRequest"
            override val type: Type = ApiMfaRequest::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(hash)
                .build()
        }

        class FetchInstallMfaRequest(reqId: String) :
            ApiMethod<FetchInstallMfaRequest.ApiInstallMfaRequest>() {
            @JsonClass(generateAdapter = true)
            data class ApiInstallMfaRequest(val address: String, val user: AccountMfa.User? = null)

            override val name: String = "fetchInstallMfaRequest"
            override val type: Type = ApiInstallMfaRequest::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(reqId)
                .build()
        }

        class PublishInstallMfaRequest(accountId: String) : ApiMethod<ApiMfaRequestCreated>() {
            override val name: String = "publishInstallMfaRequest"
            override val type: Type = ApiMfaRequestCreated::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        class InstallMfaFromRequest(accountId: String, user: AccountMfa.User, password: String?) :
            ApiMethod<String>() {
            override val name: String = "installMfaFromRequest"
            override val type: Type = String::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .jsObject(
                    user,
                    AccountMfa.User::class.java
                )
                .string(password)
                .build()
        }

        class PublishRemoveMfaRequest(accountId: String, password: String?) :
            ApiMethod<ApiMfaRequestCreated>() {
            override val name: String = "publishRemoveMfaRequest"
            override val type: Type = ApiMfaRequestCreated::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(password)
                .build()
        }

        class ConfirmMfaRemovalRequest(accountId: String) : ApiMethod<Any>() {
            override val name: String = "confirmMfaRemovalRequest"
            override val type: Type = Any::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        class RefreshMfaState(accountId: String, password: String?) :
            ApiMethod<RefreshMfaState.Response>() {
            @JsonClass(generateAdapter = true)
            data class Response(val changed: Boolean = false, val mfa: AccountMfa? = null)

            override val name: String = "refreshMfaState"
            override val type: Type = Response::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(password)
                .build()
        }
    }

    object AgentV2 {
        class ResolveFuturesTradeLink(url: String) : ApiMethod<AgentV2FuturesTrade?>() {
            override val name = "resolveAgentV2FuturesTradeLink"
            override val type: Type = AgentV2FuturesTrade::class.java
            override val arguments = ArgumentsBuilder().string(url).build()
        }

        class GetConsent : ApiMethod<Boolean>() {
            override val name = "getAgentV2Consent"
            override val type: Type = Boolean::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        class AcceptConsent : ApiMethod<Boolean>() {
            override val name = "acceptAgentV2Consent"
            override val type: Type = Boolean::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        class UpdateHostContext(context: JSONObject?) :
            ApiMethod<AgentV2MutationResult<AgentV2HostContextUpdate>>() {
            override val name = "updateAgentV2HostContext"
            override val type: Type = mutationType(AgentV2HostContextUpdate::class.java)
            override val arguments = ArgumentsBuilder()
                .apply { if (context == null) string(null) else jsonObject(context) }
                .build()
        }

        class SetChatActive(isActive: Boolean) : ApiMethod<Unit>() {
            override val name = "setAgentV2ChatActive"
            override val type: Type = Unit::class.java
            override val arguments = ArgumentsBuilder().boolean(isActive).build()
        }

        /** The device's push token, to which support pushes its replies once a support request of the user is open */
        class SetSupportPushToken(token: String) : ApiMethod<Unit>() {
            override val name = "setAgentV2SupportPushToken"
            override val type: Type = Unit::class.java
            override val arguments = ArgumentsBuilder()
                .jsonObject(JSONObject().put("platform", "android").put("token", token))
                .build()
        }

        /**
         * Keeps the SDK's support event stream open while any [consumerId] asks for it; each change of a support
         * chat then arrives as a `supportChanged` update.
         */
        class SetSupportEventsRequested(consumerId: String, isRequested: Boolean) :
            ApiMethod<Unit>() {
            override val name = "setAgentV2SupportEventsRequested"
            override val type: Type = Unit::class.java
            override val arguments = ArgumentsBuilder().string(
                consumerId
            ).boolean(isRequested).build()
        }

        /** [shouldListAll] asks for every eligible hint; otherwise the list is capped for the new chat. */
        class GetStarterHints(
            walletState: String?,
            host: JSONObject? = null,
            shouldListAll: Boolean = false,
            moshi: Moshi? = null
        ) : ApiMethod<AgentV2HintsResponse>() {
            override val name = "getAgentV2StarterHints"
            override val type: Type = AgentV2HintsResponse::class.java
            override val arguments = ArgumentsBuilder(moshi)
                .apply {
                    if (walletState != null || host != null || shouldListAll) string(walletState)
                    if (host != null) {
                        jsonObject(host)
                    } else if (shouldListAll) {
                        string(null)
                    }
                    if (shouldListAll) boolean(true)
                }
                .build()
        }

        /** Whether [text] holds a recovery phrase, which a message loses before it leaves the device */
        class GetHasSecretPhrase(text: String) : ApiMethod<Boolean>() {
            override val name = "getHasAgentV2SecretPhrase"
            override val type: Type = Boolean::class.java
            override val arguments = ArgumentsBuilder().string(text).build()
        }

        /** Whether [text] holds a private key, which a message keeps, since a transaction hash is written the same way */
        class GetHasPrivateKey(text: String) : ApiMethod<Boolean>() {
            override val name = "getHasAgentV2PrivateKey"
            override val type: Type = Boolean::class.java
            override val arguments = ArgumentsBuilder().string(text).build()
        }

        class GetProblemReportAvailability : ApiMethod<Boolean>() {
            override val name = "getAgentV2ProblemReportAvailability"
            override val type: Type = Boolean::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        class GetSupportHandoffStatus : ApiMethod<String?>() {
            override val name = "getAgentV2SupportHandoffStatus"
            override val type: Type = String::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        /** When support replies, from the support team's shifts; null when unknown */
        class GetSupportReplyTime : ApiMethod<AgentV2SupportReplyTime?>() {
            override val name = "getAgentV2SupportReplyTime"
            override val type: Type = AgentV2SupportReplyTime::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        /** `available` or `disabled`: whether a chat that support has takes the user's files; null when unknown */
        class GetSupportAttachmentsStatus : ApiMethod<String?>() {
            override val name = "getAgentV2SupportAttachmentsStatus"
            override val type: Type = String::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        /** Delivers the Agent's capacity as an `availabilityChanged` update */
        class GetAvailability : ApiMethod<Unit>() {
            override val name = "getAgentV2Availability"
            override val type: Type = Unit::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        /** Delivers the user's quota as a `userQuotaChanged` update */
        class GetUserQuota : ApiMethod<Unit>() {
            override val name = "getAgentV2UserQuota"
            override val type: Type = Unit::class.java
            override val arguments = ArgumentsBuilder().build()
        }

        class ListThreads private constructor(
            cursor: String?,
            limit: Int?,
            query: String?,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2MutationResult<AgentV2ThreadListResponse>>() {
            constructor(cursor: String? = null, limit: Int? = null, query: String? = null) :
                this(cursor, limit, query, ArgumentsBuilder())

            internal constructor(cursor: String?, limit: Int?, query: String?, moshi: Moshi) :
                this(cursor, limit, query, ArgumentsBuilder(moshi))

            override val name = "listAgentV2Threads"
            override val type: Type = mutationType(AgentV2ThreadListResponse::class.java)
            override val arguments by lazy {
                argumentsBuilder
                    .jsObject(
                        AgentV2ThreadListRequest(cursor, limit, query),
                        AgentV2ThreadListRequest::class.java
                    )
                    .build()
            }
        }

        /** The SDK's cached first page of the thread list, `null` when none is cached */
        class GetCachedThreads : ApiMethod<List<AgentV2ThreadListItem>?>() {
            override val name = "getAgentV2CachedThreads"
            override val type: Type =
                Types.newParameterizedType(List::class.java, AgentV2ThreadListItem::class.java)
            override val arguments = ArgumentsBuilder().build()
        }

        class GetNewsFeed private constructor(
            request: AgentV2NewsFeedRequest,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2MutationResult<AgentV2NewsFeedPage>>() {
            constructor(
                lang: String,
                cursor: String? = null,
                digestHour: Int? = null,
                digestMinute: Int? = null,
                timeZone: String? = null,
                view: String? = null
            ) : this(
                AgentV2NewsFeedRequest(lang, cursor, digestHour, digestMinute, timeZone, view),
                ArgumentsBuilder()
            )

            internal constructor(request: AgentV2NewsFeedRequest, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "getAgentV2NewsFeed"
            override val type: Type = mutationType(AgentV2NewsFeedPage::class.java)
            override val arguments by lazy {
                argumentsBuilder.jsObject(request, AgentV2NewsFeedRequest::class.java).build()
            }
        }

        /** The SDK's copy of the feed view's first page that last loaded for the same request, `null` without one */
        class GetCachedNewsFeed private constructor(
            request: AgentV2NewsFeedRequest,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2NewsFeedPage?>() {
            constructor(
                lang: String,
                digestHour: Int? = null,
                digestMinute: Int? = null,
                timeZone: String? = null,
                view: String? = null
            ) : this(
                AgentV2NewsFeedRequest(lang, null, digestHour, digestMinute, timeZone, view),
                ArgumentsBuilder()
            )

            internal constructor(request: AgentV2NewsFeedRequest, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "getAgentV2CachedNewsFeed"
            override val type: Type = AgentV2NewsFeedPage::class.java
            override val arguments by lazy {
                argumentsBuilder.jsObject(request, AgentV2NewsFeedRequest::class.java).build()
            }
        }

        class CreateThread private constructor(
            news: AgentV2ThreadNewsRequest?,
            digest: AgentV2ThreadDigestRequest?,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2MutationResult<AgentV2ThreadCreateResponse>>() {
            constructor(
                news: AgentV2ThreadNewsRequest? = null,
                digest: AgentV2ThreadDigestRequest? = null
            ) : this(news, digest, ArgumentsBuilder())

            internal constructor(
                news: AgentV2ThreadNewsRequest?,
                digest: AgentV2ThreadDigestRequest?,
                moshi: Moshi
            ) : this(news, digest, ArgumentsBuilder(moshi))

            init {
                require(news == null || digest == null)
            }

            override val name = "createAgentV2Thread"
            override val type: Type = mutationType(AgentV2ThreadCreateResponse::class.java)
            override val arguments by lazy {
                if (news != null || digest != null) {
                    argumentsBuilder.jsObject(
                        AgentV2ThreadCreateRequest(news, digest),
                        AgentV2ThreadCreateRequest::class.java
                    )
                }
                argumentsBuilder.build()
            }
        }

        class UpdateThread private constructor(
            threadId: String,
            update: AgentV2ThreadUpdate,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2MutationResult<AgentV2ThreadResponse>>() {
            constructor(threadId: String, update: AgentV2ThreadUpdate) :
                this(threadId, update, ArgumentsBuilder())

            internal constructor(threadId: String, update: AgentV2ThreadUpdate, moshi: Moshi) :
                this(threadId, update, ArgumentsBuilder(moshi))

            override val name = "updateAgentV2Thread"
            override val type: Type = mutationType(AgentV2ThreadResponse::class.java)
            override val arguments by lazy {
                val changes = mutableMapOf<String, Any?>()
                if (update.hasTitle) changes["title"] = update.title
                update.isPinned?.let { changes["isPinned"] = it }
                argumentsBuilder
                    .string(threadId)
                    .jsObject(
                        changes,
                        Types.newParameterizedType(
                            Map::class.java,
                            String::class.java,
                            Any::class.java
                        ),
                        shouldSerializeNulls = true
                    )
                    .build()
            }
        }

        class DeleteThread private constructor(
            threadId: String,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2MutationResult<AgentV2ThreadDeleteResponse>>() {
            constructor(threadId: String) : this(threadId, ArgumentsBuilder())

            internal constructor(threadId: String, moshi: Moshi) :
                this(threadId, ArgumentsBuilder(moshi))

            override val name = "deleteAgentV2Thread"
            override val type: Type = mutationType(AgentV2ThreadDeleteResponse::class.java)
            override val arguments by lazy { argumentsBuilder.string(threadId).build() }
        }

        class GetMessages(threadId: String, cursor: String?, limit: Int?) :
            ApiMethod<AgentV2MutationResult<AgentV2ThreadHydration>>() {
            override val name = "getAgentV2Messages"
            override val type: Type = mutationType(AgentV2ThreadHydration::class.java)
            override val arguments = ArgumentsBuilder()
                .string(threadId)
                .string(cursor)
                .apply { if (limit == null) string(null) else number(limit) }
                .build()
        }

        /** The files of a message with new links, read alone however far back the message is; throws on failure */
        class GetMessageAttachments(threadId: String, messageId: String) :
            ApiMethod<List<AgentV2Attachment>>() {
            override val name = "getAgentV2MessageAttachments"
            override val type: Type =
                Types.newParameterizedType(List::class.java, AgentV2Attachment::class.java)
            override val arguments = ArgumentsBuilder().string(threadId).string(messageId).build()
        }

        /** The SDK's cached latest messages of the thread, `null` when none are cached */
        class GetCachedMessages private constructor(
            threadId: String,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2CachedMessages?>() {
            constructor(threadId: String) : this(threadId, ArgumentsBuilder())

            internal constructor(threadId: String, moshi: Moshi) :
                this(threadId, ArgumentsBuilder(moshi))

            override val name = "getAgentV2CachedMessages"
            override val type: Type = AgentV2CachedMessages::class.java
            override val arguments by lazy { argumentsBuilder.string(threadId).build() }
        }

        class StartRun(
            threadId: String?,
            revision: Int,
            text: String,
            entryPoint: AgentV2EntryPoint? = null,
            followupOf: AgentV2FollowUpReference? = null,
            targetUserMessageId: String? = null,
            targetAssistantMessageId: String? = null,
            clientRunId: String? = null,
            /** Files uploaded with [UploadSupportAttachment] for a message to support, which may then have empty [text] */
            attachmentIds: List<String> = emptyList()
        ) : ApiMethod<AgentV2RunResult>() {
            init {
                require(entryPoint == null || followupOf == null) {
                    "entryPoint and followupOf are mutually exclusive"
                }
                require(targetUserMessageId == null || targetAssistantMessageId == null) {
                    "Edit and regenerate targets are mutually exclusive"
                }
                require(
                    (targetUserMessageId == null && targetAssistantMessageId == null) ||
                        (entryPoint == null && followupOf == null)
                ) {
                    "Edit and regenerate input cannot include entryPoint or followupOf"
                }
            }

            override val name = "startAgentV2Run"
            override val type: Type = AgentV2RunResult::class.java
            override val arguments = ArgumentsBuilder()
                .jsonObject(
                    JSONObject()
                        .put("threadId", threadId)
                        .put("expectedThreadRevision", revision)
                        .apply { clientRunId?.let { put("clientRunId", it) } }
                        .put(
                            "input",
                            JSONObject()
                                .put(
                                    "kind",
                                    when {
                                        targetAssistantMessageId != null -> "regenerate"
                                        targetUserMessageId != null -> "edit"
                                        else -> "append"
                                    }
                                )
                                .apply {
                                    if (targetAssistantMessageId != null) {
                                        put("targetAssistantMessageId", targetAssistantMessageId)
                                    } else {
                                        put("text", text)
                                        if (attachmentIds.isNotEmpty()) {
                                            put("attachmentIds", JSONArray(attachmentIds))
                                        }
                                        targetUserMessageId?.let { put("targetUserMessageId", it) }
                                    }
                                }
                        )
                        .apply {
                            entryPoint?.let { put("entryPoint", entryPointJson(it)) }
                            followupOf?.let {
                                put(
                                    "followupOf",
                                    JSONObject()
                                        .put("messageId", it.messageId)
                                        .put("followupId", it.followupId)
                                )
                            }
                        }
                )
                .build()
        }

        /** Sends again a run that failed before it started; null when the SDK no longer holds it */
        class RetryRun(clientRunId: String) : ApiMethod<AgentV2RunResult?>() {
            override val name = "retryAgentV2Run"
            override val type: Type = AgentV2RunResult::class.java
            override val arguments = ArgumentsBuilder().string(clientRunId).build()
        }

        class CancelRun(runId: String) : ApiMethod<AgentV2ThreadResponse>() {
            override val name = "cancelAgentV2Run"
            override val type: Type = AgentV2ThreadResponse::class.java
            override val arguments = ArgumentsBuilder().string(runId).build()
        }

        /** Stops every run of the thread the SDK holds; resolves even when nothing runs or the network fails */
        class StopRun(threadId: String) : ApiMethod<Unit>() {
            override val name = "stopAgentV2Run"
            override val type: Type = Unit::class.java
            override val arguments = ArgumentsBuilder().string(threadId).build()
        }

        class ClearThread(threadId: String, expectedRevision: Int) :
            ApiMethod<AgentV2MutationResult<AgentV2ThreadResponse>>() {
            override val name = "clearAgentV2Thread"
            override val type: Type = mutationType(AgentV2ThreadResponse::class.java)
            override val arguments = ArgumentsBuilder()
                .string(threadId)
                .number(expectedRevision)
                .build()
        }

        /** Closes the thread's open support request; a thread without one answers the same */
        class CloseSupport(threadId: String) :
            ApiMethod<AgentV2MutationResult<AgentV2ThreadResponse>>() {
            override val name = "closeAgentV2Support"
            override val type: Type = mutationType(AgentV2ThreadResponse::class.java)
            override val arguments = ArgumentsBuilder().string(threadId).build()
        }

        /** Rates the thread's latest closed support request with `like` or `dislike`; a later rating replaces it */
        class RateSupport(threadId: String, value: String) :
            ApiMethod<AgentV2MutationResult<AgentV2ThreadResponse>>() {
            override val name = "rateAgentV2Support"
            override val type: Type = mutationType(AgentV2ThreadResponse::class.java)
            override val arguments = ArgumentsBuilder().string(threadId).string(value).build()
        }

        class ReportProblem(threadId: String, messageId: String?, comment: String?) :
            ApiMethod<AgentV2MutationResult<AgentV2ProblemReportResponse>>() {
            override val name = "reportAgentV2Problem"
            override val type: Type = mutationType(AgentV2ProblemReportResponse::class.java)
            override val arguments = ArgumentsBuilder()
                .string(threadId)
                .jsonObject(JSONObject().put("messageId", messageId).put("comment", comment))
                .build()
        }

        class Transcribe private constructor(
            request: AgentV2TranscriptionRequest,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2MutationResult<AgentV2TranscriptionResponse>>() {
            constructor(request: AgentV2TranscriptionRequest) : this(request, ArgumentsBuilder())

            internal constructor(request: AgentV2TranscriptionRequest, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "transcribeAgentV2Audio"
            override val type: Type = mutationType(AgentV2TranscriptionResponse::class.java)
            override val arguments by lazy {
                argumentsBuilder
                    .jsObject(request, AgentV2TranscriptionRequest::class.java)
                    .build()
            }
        }

        /** Uploads a file to the thread's open support ticket; throws as the upload fails */
        class UploadSupportAttachment private constructor(
            request: AgentV2SupportAttachmentUpload,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2SupportAttachmentUploadResponse>() {
            constructor(request: AgentV2SupportAttachmentUpload) :
                this(request, ArgumentsBuilder())

            internal constructor(request: AgentV2SupportAttachmentUpload, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "uploadAgentV2SupportAttachment"
            override val type: Type = AgentV2SupportAttachmentUploadResponse::class.java
            override val arguments by lazy {
                argumentsBuilder
                    .jsObject(request, AgentV2SupportAttachmentUpload::class.java)
                    .build()
            }
        }

        /** Starts a chunked upload to the thread's open support ticket; throws as the server refuses it */
        class BeginSupportUpload private constructor(
            request: AgentV2SupportUploadBegin,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2SupportUploadBeginResponse>() {
            constructor(request: AgentV2SupportUploadBegin) : this(request, ArgumentsBuilder())

            internal constructor(request: AgentV2SupportUploadBegin, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "beginAgentV2SupportUpload"
            override val type: Type = AgentV2SupportUploadBeginResponse::class.java
            override val arguments by lazy {
                argumentsBuilder.jsObject(request, AgentV2SupportUploadBegin::class.java).build()
            }
        }

        /** Sends one chunk of a started upload; throws as it fails */
        class UploadSupportChunk private constructor(
            request: AgentV2SupportUploadChunk,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<Unit>() {
            constructor(request: AgentV2SupportUploadChunk) : this(request, ArgumentsBuilder())

            internal constructor(request: AgentV2SupportUploadChunk, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "uploadAgentV2SupportChunk"
            override val type: Type = Unit::class.java
            override val arguments by lazy {
                argumentsBuilder.jsObject(request, AgentV2SupportUploadChunk::class.java).build()
            }
        }

        /** Gives the file's id once every chunk of the upload arrived; throws as it fails */
        class CompleteSupportUpload private constructor(
            request: AgentV2SupportUploadCompletion,
            argumentsBuilder: ArgumentsBuilder
        ) : ApiMethod<AgentV2SupportAttachmentUploadResponse>() {
            constructor(request: AgentV2SupportUploadCompletion) : this(request, ArgumentsBuilder())

            internal constructor(request: AgentV2SupportUploadCompletion, moshi: Moshi) :
                this(request, ArgumentsBuilder(moshi))

            override val name = "completeAgentV2SupportUpload"
            override val type: Type = AgentV2SupportAttachmentUploadResponse::class.java
            override val arguments by lazy {
                argumentsBuilder
                    .jsObject(request, AgentV2SupportUploadCompletion::class.java)
                    .build()
            }
        }

        /** Sets the rating of a complete answer, or withdraws it when [feedback] is null */
        class SetMessageFeedback(threadId: String, messageId: String, feedback: String?) :
            ApiMethod<AgentV2MutationResult<AgentV2AnswerFeedbackResponse>>() {
            override val name = "setAgentV2MessageFeedback"
            override val type: Type = mutationType(AgentV2AnswerFeedbackResponse::class.java)
            override val arguments = ArgumentsBuilder()
                .string(threadId)
                .string(messageId)
                .string(feedback)
                .build()
        }

        class ResolveAction(messageId: String, actionId: String) :
            ApiMethod<AgentV2ResolvedAction>() {
            override val name = "resolveAgentV2Action"
            override val type: Type = AgentV2ResolvedAction::class.java
            override val arguments = ArgumentsBuilder().string(messageId).string(actionId).build()
        }

        class GetActionPresentation(messageId: String, actionId: String) :
            ApiMethod<AgentV2ActionPresentation>() {
            override val name = "getAgentV2ActionPresentation"
            override val type: Type = AgentV2ActionPresentation::class.java
            override val arguments = ArgumentsBuilder().string(messageId).string(actionId).build()
        }

        private fun entryPointJson(entryPoint: AgentV2EntryPoint): JSONObject = JSONObject()
            .put("kind", entryPoint.kind)
            .put("chartId", entryPoint.chartId)
            .put("range", entryPoint.range)
            .put("accountScope", entryPoint.accountScope)
            .put("source", entryPoint.source)
            .put(
                "asset",
                entryPoint.asset?.let { asset ->
                    JSONObject()
                        .put("tokenId", asset.tokenId)
                        .put("chain", asset.chain)
                        .put("tokenAddress", asset.tokenAddress)
                }
            )
            .put("query", entryPoint.query)
            .put("surface", entryPoint.surface)
            .put("hintId", entryPoint.hintId)
            .put("catalogVersion", entryPoint.catalogVersion)
            .put("eventId", entryPoint.eventId)

        private fun mutationType(valueType: Type): Type =
            Types.newParameterizedType(AgentV2MutationResult::class.java, valueType)
    }

    /* Permissions */

    object Permissions {
        class FetchWalletPermissions(accountId: String, chain: MBlockchain) :
            ApiMethod<List<MWalletPermission>>() {
            override val name: String = "fetchWalletPermissions"
            override val type: Type =
                Types.newParameterizedType(List::class.java, MWalletPermission::class.java)
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .string(chain.name)
                .build()
        }

        class FetchWalletPlugins(accountId: String) : ApiMethod<List<MTonPlugin>>() {
            override val name: String = "fetchWalletPlugins"
            override val type: Type =
                Types.newParameterizedType(List::class.java, MTonPlugin::class.java)
            override val arguments: String = ArgumentsBuilder()
                .string(accountId)
                .build()
        }

        class RevokeWalletPermission(chain: MBlockchain, options: MRevokeWalletPermissionOptions) :
            ApiMethod<MRevokeWalletPermissionResult>() {
            override val name: String = "revokeWalletPermission"
            override val type: Type = MRevokeWalletPermissionResult::class.java
            override val arguments: String = ArgumentsBuilder()
                .string(chain.name)
                .apply {
                    when (options) {
                        is MRevokeWalletPermissionOptions.Approval ->
                            jsObject(options, MRevokeWalletPermissionOptions.Approval::class.java)

                        is MRevokeWalletPermissionOptions.Delegation ->
                            jsObject(options, MRevokeWalletPermissionOptions.Delegation::class.java)
                    }
                }
                .build()
        }
    }
}
