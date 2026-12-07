package io.mywallet.app_air.walletcore.stores

import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.moshi.MEnvironmentVariables
import io.mywallet.app_air.walletcore.moshi.api.ApiMethod

object EnvironmentStore : IStore {

    private var environmentVariables: MEnvironmentVariables? = null

    fun loadEnvVariable() {
        WalletCore.call(ApiMethod.Other.GetEnvironmentVariables(), { res, _ ->
            if (res != null) environmentVariables = res
        })
    }

    override fun wipeData() {
    }

    override fun clearCache() {
    }

    val isBeta: Boolean
        get() {
            return ApplicationContextHolder.isBetaApp
        }

    val isAgentChartAnalysisEnabled: Boolean
        get() {
            return false
        }

    val isAndroidDirect: Boolean
        get() {
            return environmentVariables?.isAndroidDirect == true
        }

    val appVersion: String?
        get() {
            return environmentVariables?.appVersion
        }
}
