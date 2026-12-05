package io.mywallet.app_air.uifutures.viewControllers.operations

import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.walletcontext.addons.Addons
import io.mywallet.app_air.walletcore.moshi.MApiOperation

/** An operation kind an addon runs: how its card reads and what its tap and button do */
interface OperationKindAddon {
    fun owns(operation: MApiOperation): Boolean

    /** Null while the addon is off, so its operations hide with it */
    fun makeDisplayData(operation: MApiOperation): OperationDisplayData?

    /** Opens the receipt of [operation] */
    fun showOperation(screen: WViewController, operation: MApiOperation)

    /** Finishes [operation] where it waits for the user */
    fun continueOperation(screen: WViewController, operation: MApiOperation)

    companion object {
        val all: List<OperationKindAddon> by lazy { Addons.load(OperationKindAddon::class.java) }

        fun of(operation: MApiOperation): OperationKindAddon? = all.firstOrNull {
            it.owns(operation)
        }
    }
}
