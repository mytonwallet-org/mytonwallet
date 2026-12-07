package io.mywallet.app_air.walletcore.models

import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.MYCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.TONCOIN_TOKEN_ID
import io.mywallet.app_air.walletcore.USDE_TOKEN_ID
import io.mywallet.app_air.walletcore.defaultShownTokenIds
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.StakingStore
import io.mywallet.app_air.walletcore.stores.TokenStore
import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject

data class MAssetsAndActivityData(
    var accountId: String = "",
    var hiddenTokens: ArrayList<String> = ArrayList(),
    var visibleTokens: ArrayList<String> = ArrayList(),
    var deletedTokens: ArrayList<String> = ArrayList(),
    var addedTokens: ArrayList<String> = ArrayList(),
    var pinnedTokens: ArrayList<String> = ArrayList(),
    var chainDisplayConfiguration: MChainDisplayConfiguration? = null
) {

    constructor(accountId: String) : this() {
        this.accountId = accountId
        val jsonObject = WGlobalStorage.getAssetsAndActivityData(accountId) ?: return
        hiddenTokens = jsonArrayToArrayList(jsonObject.optJSONArray("alwaysHiddenItemIds"))
        visibleTokens = jsonArrayToArrayList(jsonObject.optJSONArray("alwaysShownItemIds"))
        deletedTokens = jsonArrayToArrayList(
            jsonObject.optJSONArray("deletedTokenIds") ?: jsonObject.optJSONArray("deletedTokens")
        )
        addedTokens = jsonArrayToArrayList(jsonObject.optJSONArray("importedTokenIds"))
        pinnedTokens = jsonArrayToArrayList(jsonObject.optJSONArray("pinnedItemIds"))
        chainDisplayConfiguration = jsonObject.optJSONObject("chainDisplayConfiguration")?.let {
            MChainDisplayConfiguration(it)
        }
    }

    private fun jsonArrayToArrayList(jsonArray: JSONArray?): ArrayList<String> {
        val list = ArrayList<String>()
        if (jsonArray != null) {
            for (i in 0 until jsonArray.length()) {
                list.add(jsonArray.getString(i))
            }
        }
        return list
    }

    val toJSON: JSONObject
        get() {
            val jsonObject = JSONObject()
            jsonObject.put("alwaysHiddenItemIds", JSONArray(hiddenTokens))
            jsonObject.put("alwaysShownItemIds", JSONArray(visibleTokens))
            jsonObject.put("deletedTokenIds", JSONArray(deletedTokens))
            jsonObject.put("importedTokenIds", JSONArray(addedTokens))
            jsonObject.put("pinnedItemIds", JSONArray(pinnedTokens))
            chainDisplayConfiguration?.let {
                jsonObject.put("chainDisplayConfiguration", it.toJSON)
            }
            return jsonObject
        }

    fun saveChainDisplayMode(displayMode: MChainDisplayMode) {
        val configuration = chainDisplayConfiguration ?: MChainDisplayConfiguration()
        configuration.updateDisplayMode(displayMode)
        chainDisplayConfiguration = configuration.takeUnless { it.isDefault }
    }

    fun saveChainVisible(chain: String, isVisible: Boolean) {
        val configuration = chainDisplayConfiguration ?: MChainDisplayConfiguration(
            displayMode = MChainDisplayMode.MANUAL
        )
        configuration.updateDisplayMode(MChainDisplayMode.MANUAL)
        configuration.setVisible(chain, isVisible)
        chainDisplayConfiguration = configuration.takeUnless { it.isDefault }
    }

    fun saveChainOrder(manualOrder: List<String>) {
        val configuration = chainDisplayConfiguration ?: MChainDisplayConfiguration(
            displayMode = MChainDisplayMode.MANUAL
        )
        configuration.updateDisplayMode(MChainDisplayMode.MANUAL)
        configuration.updateManualOrder(manualOrder)
        chainDisplayConfiguration = configuration.takeUnless { it.isDefault }
    }

    fun deleteToken(tokenId: String) {
        pinnedTokens.removeAll { it == tokenId }
        hiddenTokens.removeAll { it == tokenId }
        visibleTokens.removeAll { it == tokenId }
        addedTokens.removeAll { it == tokenId }
        if (!deletedTokens.contains(tokenId)) {
            deletedTokens.add(tokenId)
        }
    }

    fun getAllTokens(
        shouldSort: Boolean = true,
        addVirtualStakingTokens: Boolean = false
    ): Array<MTokenBalance> {
        val tokensArray =
            ArrayList(
                BalanceStore.getBalances(accountId)?.mapNotNull { (key, _) ->
                    TokenStore.getToken(key)
                }?.filter { t ->
                    !deletedTokens.contains(t.tokenId)
                }?.toMutableList() ?: mutableListOf()
            )

        val account = AccountStore.accountById(accountId)
        val defaultShownTokenIds = account?.let { defaultShownTokenIds(it) } ?: emptySet()
        val tokenIdsToAdd = mutableListOf<String>().apply {
            addAll(defaultShownTokenIds)
            addAll(addedTokens)
        }
        val addedTokenObjects = tokenIdsToAdd
            .distinct()
            .filterNot { deletedTokens.contains(it) }
            .mapNotNull { tokenId -> TokenStore.getToken(tokenId) }
            .filter { token -> account == null || account.isChainSupported(token.chain) }
            .toList()

        val shouldBeAddedTokens = addedTokenObjects.filter { addedToken ->
            !tokensArray.any { it.tokenId == addedToken.tokenId }
        }

        tokensArray.addAll(shouldBeAddedTokens)

        val tokenBalances = tokensArray.map { token ->
            MTokenBalance.fromParameters(
                token = token,
                amount = BalanceStore.getBalances(accountId)
                    ?.get(token.tokenId)
                    ?: BigInteger.valueOf(0)
            )
        }.toMutableList()

        if (addVirtualStakingTokens) {
            val stakingState = StakingStore.getStakingState(accountId)
            stakingState?.let { state ->
                listOf(
                    USDE_TOKEN_ID to state.totalUSDeBalance,
                    MYCOIN_TOKEN_ID to state.totalMycoinBalance,
                    TONCOIN_TOKEN_ID to state.totalTonBalance
                ).forEach { (tokenId, balance) ->
                    balance?.takeIf { it > BigInteger.ZERO }?.let { nonZeroBalance ->
                        TokenStore.getToken(tokenId)?.let { token ->
                            tokenBalances.add(
                                MTokenBalance.fromVirtualStakingData(
                                    baseToken = token,
                                    amount = nonZeroBalance
                                )
                            )
                        }
                    }
                }
            }
        }

        if (!shouldSort) {
            return tokenBalances.toTypedArray()
        }
        val pinnedIndexByTokenId = pinnedTokens.withIndex().associate { it.value to it.index }

        val ignorePriorities = account?.isNew != true

        val result = tokenBalances.sortedWith { left, right ->
            val leftTokenId = left.virtualStakingToken ?: ""
            val rightTokenId = right.virtualStakingToken ?: ""
            val leftPinnedIndex = pinnedIndexByTokenId[leftTokenId]
            val rightPinnedIndex = pinnedIndexByTokenId[rightTokenId]

            if (leftPinnedIndex != null && rightPinnedIndex != null) {
                return@sortedWith leftPinnedIndex.compareTo(rightPinnedIndex)
            }
            if (leftPinnedIndex != null) {
                return@sortedWith -1
            }
            if (rightPinnedIndex != null) {
                return@sortedWith 1
            }

            return@sortedWith left.compareByDisplayOrder(right, ignorePriorities)
        }

        return result.toTypedArray()
    }

    // Whether the home screen's assets list shows the row
    fun isTokenVisible(tokenBalance: MTokenBalance, account: MAccount): Boolean {
        if (tokenBalance.isVirtualStakingRow) {
            val tokenId = tokenBalance.virtualStakingToken ?: return false
            return !hiddenTokens.contains(tokenId)
        }
        return TokenStore.getToken(tokenBalance.token)?.isHidden(account, this) != true
    }

    fun isTokenRemovable(tokenId: String, isStaking: Boolean): Boolean {
        if (isStaking) {
            return isStakingTokenRemovable(tokenId)
        }
        val tokenBalance = BalanceStore.getBalances(accountId)?.get(tokenId) ?: BigInteger.ZERO
        return tokenBalance == BigInteger.ZERO
    }

    private fun isStakingTokenRemovable(tokenId: String?): Boolean {
        val stakingState = StakingStore.getStakingState(accountId)
        val stakingBalance = when (tokenId) {
            TONCOIN_TOKEN_ID -> stakingState?.totalTonBalance
            MYCOIN_TOKEN_ID -> stakingState?.totalMycoinBalance
            USDE_TOKEN_ID -> stakingState?.totalUSDeBalance
            else -> null
        } ?: BigInteger.ZERO
        return stakingBalance == BigInteger.ZERO
    }
}
