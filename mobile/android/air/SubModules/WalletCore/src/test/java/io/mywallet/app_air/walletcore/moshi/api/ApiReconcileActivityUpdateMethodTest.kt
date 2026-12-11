package io.mywallet.app_air.walletcore.moshi.api

import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.moshi.MoshiBuilder
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod.WalletData.ReconcileActivityUpdate.Options
import org.junit.Assert.assertEquals
import org.junit.Test

class ApiReconcileActivityUpdateMethodTest {
    private val moshi = MoshiBuilder.build()

    /** An update with no activity tells the SDK who sent it by its chain alone */
    @Test
    fun optionsNameTheChainOfTheUpdate() {
        val json = moshi
            .adapter(Options::class.java)
            .toJson(Options(chain = MBlockchain.ethereum))

        assertEquals("""{"chain":"ethereum"}""", json)
    }
}
