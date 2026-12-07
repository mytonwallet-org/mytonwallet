package io.mywallet.app_air.uiswap.screens.swap

import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uisend.send.ProviderDocuments
import io.mywallet.app_air.uisend.send.ProviderTermsConsent
import io.mywallet.app_air.uiswap.screens.swap.models.SwapEstimateResponse
import io.mywallet.app_air.walletcore.moshi.MApiSwapCexEstimateResponse

// A cross-chain swap first asks for consent to the documents of the provider that performs it
fun WViewController.requestCexProviderConsent(
    currentEstimate: () -> SwapEstimateResponse?,
    onContinue: () -> Unit
) {
    val documents = cexProviderDocuments(currentEstimate())
    if (documents == null) {
        onContinue()
        return
    }
    ProviderTermsConsent.request(this, documents) {
        // Estimates keep updating while the dialog is open, so the provider may have changed
        val currentProviderName = cexProviderDocuments(currentEstimate())?.providerName
        if (currentProviderName == documents.providerName) onContinue()
    }
}

private fun cexProviderDocuments(estimate: SwapEstimateResponse?): ProviderDocuments? {
    val cex = estimate?.cex ?: return null
    return ProviderDocuments(
        providerName = cex.resolvedProviderName,
        termsOfUseUrl = cex.termsOfUseUrl,
        privacyPolicyUrl = cex.privacyPolicyUrl,
        amlKycPolicyUrl = cex.amlKycPolicyUrl,
        isAmlScreeningOnly = isAmlScreeningOnlyCexLabel(cex.cexLabel)
    )
}

// NEAR Intents screens the swap addresses instead of verifying the user's identity
private fun isAmlScreeningOnlyCexLabel(cexLabel: String?) = cexLabel == "near-intents"

// No label, or an empty one, means Changelly, and a label this build does not know is named as it is
val MApiSwapCexEstimateResponse.resolvedProviderName: String
    get() = providerName?.takeIf { it.isNotBlank() } ?: when (val label = cexLabel?.trim()) {
        null, "", "changelly" -> "Changelly"
        "near-intents" -> "NEAR Intents"
        else -> label
    }
