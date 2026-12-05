package io.mywallet.app_air.walletcore.models.blockchain

import org.junit.Assert.assertEquals
import org.junit.Test

class MBlockchainNativeTokenIdTest {
    @Test
    fun everyChainNamesItsCoinByTheBackendTokenId() {
        MBlockchain.entries.forEach { chain ->
            // DOT is the one coin the backend lists as a token of its chain
            val expected = if (chain ==
                MBlockchain.polkadot
            ) {
                "polkadot:dot"
            } else {
                "${chain.name}:native"
            }
            assertEquals(chain.name, expected, chain.nativeTokenId)
        }
    }
}
