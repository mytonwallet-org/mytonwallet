package io.mywallet.app_air.walletcore.utils

import io.mywallet.app_air.walletcore.models.MAccount.AccountChain
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import org.json.JSONObject

val Map<String, AccountChain>.jsonObject: JSONObject
    get() {
        val jsonObject = JSONObject()
        forEach { (chainKey, accountChain) ->
            jsonObject.put(chainKey, accountChain.jsonObject)
        }
        return jsonObject
    }

fun Map<String, AccountChain>.sortedByBalance(
    perChainBalance: Map<MBlockchain, Double>?
): List<Map.Entry<String, AccountChain>> = entries.sortedWith(
    compareByDescending<Map.Entry<String, AccountChain>> { (chainName, _) ->
        MBlockchain.supportedChains.find { it.name == chainName }
            ?.let { perChainBalance?.get(it) } ?: 0.0
    }.thenBy { (chainName, _) ->
        MBlockchain.supportedChainIndexes[chainName] ?: Int.MAX_VALUE
    }
)
