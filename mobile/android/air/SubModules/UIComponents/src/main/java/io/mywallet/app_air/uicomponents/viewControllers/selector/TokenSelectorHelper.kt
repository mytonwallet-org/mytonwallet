package io.mywallet.app_air.uicomponents.viewControllers.selector

import android.content.Context
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.IApiToken
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.TokenStore

object TokenSelectorHelper {
    fun buildAddTokenSelector(context: Context, account: MAccount): TokenSelectorVC {
        val assets = TokenStore.tokens.values.filter {
            val chain = it.chain
            MBlockchain.supportedChainValues.contains(chain) &&
                account.isChainSupported(chain)
        }
        return TokenSelectorVC(
            context = context,
            titleToShow = LocaleController.getString("Add Token"),
            assets = assets,
            showMyAssets = false,
            showChain = account.isMultichain
        ).apply {
            setOnAssetSelectListener(::addTokenToAssetsAndActivityData)
        }
    }

    private fun addTokenToAssetsAndActivityData(asset: IApiToken) {
        val assetsAndActivityData = AccountStore.assetsAndActivityData
        assetsAndActivityData.deletedTokens =
            ArrayList(assetsAndActivityData.deletedTokens.filter { it != asset.tokenId })

        if (assetsAndActivityData.getAllTokens(shouldSort = false).none {
                it.token == asset.tokenId
            }
        ) {
            assetsAndActivityData.addedTokens.add(asset.tokenId)
        }
        if (assetsAndActivityData.visibleTokens.none { it == asset.tokenId }) {
            assetsAndActivityData.visibleTokens.add(asset.tokenId)
        }
        AccountStore.updateAssetsAndActivityData(
            newValue = assetsAndActivityData,
            notify = true,
            saveToStorage = true
        )
    }
}
