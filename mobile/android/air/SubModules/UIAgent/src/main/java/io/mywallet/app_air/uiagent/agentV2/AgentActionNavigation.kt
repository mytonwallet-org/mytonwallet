package io.mywallet.app_air.uiagent.agentV2

import android.net.Uri
import io.mywallet.app_air.walletbasecontext.APP_SCHEME
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ResolvedAction

internal fun buildAgentActionUrl(action: AgentV2ResolvedAction): String? = when (action) {
    is AgentV2ResolvedAction.OpenReceive -> Uri.Builder()
        .scheme(APP_SCHEME)
        .authority("receive")
        .appendQueryParameter("chain", action.chain)
        .build()
        .toString()

    is AgentV2ResolvedAction.SendForm -> Uri.parse(action.url).takeIf {
        it.scheme == "mtw" && it.host == "send"
    }?.let { uri ->
        // The SDK writes the Send link under `mtw`, and `DeeplinkParser` opens app links only under
        // `APP_SCHEME`
        val builder = uri.buildUpon().scheme(APP_SCHEME)
        // Send fills the maximum it computes for `amount=all` only from an agent link
        if (action.isMaxAmount) {
            builder.appendQueryParameter("amount", "all")
        }
        builder.build().toString()
    }

    is AgentV2ResolvedAction.OpenStaking -> {
        val stakeAmount = action.amount
        val amount = when (stakeAmount?.kind) {
            "exact" -> stakeAmount.value ?: return null
            "all" -> "all"
            null -> null
            else -> return null
        }
        Uri.Builder()
            .scheme(APP_SCHEME)
            .authority("stake")
            .appendQueryParameter("asset", action.tokenId)
            .apply { if (amount != null) appendQueryParameter("amount", amount) }
            .build()
            .toString()
    }

    is AgentV2ResolvedAction.OpenSwap -> {
        if (action.tokenInId?.isBlank() == true || action.tokenOutId?.isBlank() == true) {
            return null
        }
        val amount = action.amount?.let {
            it.toDoubleOrNull()?.takeIf { value -> value.isFinite() && value > 0 }
                ?: return null
        }
        val amountParameter = when (action.amountSide) {
            "source" -> if (amount != null &&
                action.tokenInId != null
            ) {
                "amountIn"
            } else {
                return null
            }

            "destination" -> if (amount != null &&
                action.tokenOutId != null
            ) {
                "amountOut"
            } else {
                return null
            }

            null -> if (amount == null) null else return null

            else -> return null
        }
        Uri.Builder()
            .scheme(APP_SCHEME)
            .authority("swap")
            .apply {
                action.tokenInId?.let { appendQueryParameter("in", it) }
                action.tokenOutId?.let { appendQueryParameter("out", it) }
                if (amountParameter !=
                    null
                ) {
                    appendQueryParameter(amountParameter, amount.toString())
                }
            }
            .build()
            .toString()
    }

    is AgentV2ResolvedAction.OpenDapp, is AgentV2ResolvedAction.Inactive -> null
}
