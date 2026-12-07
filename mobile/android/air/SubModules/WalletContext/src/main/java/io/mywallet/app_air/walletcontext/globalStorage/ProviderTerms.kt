package io.mywallet.app_air.walletcontext.globalStorage

/**
 * Provider documents the user accepts once for all wallets on this install, each kind on its own. Increasing a version
 * asks every user to accept that kind again.
 */
class ProviderTerms(internal val key: String, internal val version: Int) {
    companion object {
        /** The documents of the swap, buy and sell providers, listed on the third-party provider page */
        val THIRD_PARTY_PROVIDERS = ProviderTerms("thirdPartyProviders", 1)
    }
}
