package io.mywallet.app_air.uifutures.viewControllers.operations

import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uifutures.viewControllers.futuresOperation.FuturesOperationFlows
import io.mywallet.app_air.walletcore.moshi.MApiOperation
import io.mywallet.app_air.walletcore.stores.OperationsStore

/** What a card's tap and button do, from any screen that shows operations */
object OperationsRouter {
    /** Finishes an operation that waits for the user, or opens its receipt */
    fun open(screen: WViewController, operationId: String) {
        val operation = OperationsStore.operation(operationId) ?: return
        if (OperationDisplayAdapter.make(operation)?.phase ==
            OperationDisplayData.Phase.NEEDS_ACTION
        ) {
            continueOperation(screen, operation)
        } else if (OperationDisplayAdapter.isPerpsOrder(operation)) {
            FuturesOperationFlows.showOperation(screen, operation)
        } else {
            OperationKindAddon.of(operation)?.showOperation(screen, operation)
        }
    }

    /** The card's button: finishes it, or hides one that ended */
    fun performAction(screen: WViewController, operationId: String) {
        OperationsStore.operation(operationId)?.let { continueOperation(screen, it) }
    }

    private fun continueOperation(screen: WViewController, operation: MApiOperation) {
        if (OperationDisplayAdapter.isPerpsOrder(operation)) {
            FuturesOperationFlows.continueOperation(screen, operation)
        } else {
            OperationKindAddon.of(operation)?.continueOperation(screen, operation)
        }
    }
}
