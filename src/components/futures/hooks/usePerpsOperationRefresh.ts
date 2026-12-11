import { getActions } from '../../../global';

import type { ApiOperation, ApiPerpsOperation } from '../../../api/types';

import { isPerpsOrderCompleted } from '../../../global/helpers/perps';
import { isPerpsOperationBlocking } from '../../../global/selectors';
import { SECOND } from '../../../util/dateFormat';

import useInterval from '../../../hooks/useInterval';
import useIsInForeground from '../../../hooks/useIsInForeground';
import useLastCallback from '../../../hooks/useLastCallback';

const REFRESH_INTERVAL = 5 * SECOND;

/**
 * Follows an operation on its status or receipt screen: every 5 seconds, it reads unfinished operations back from the
 * SDK and reloads the positions and the history, which bring the fill of the operation. It stops once the operation is
 * resolved and the fill of its order is known.
 */
export default function usePerpsOperationRefresh(
  operation?: ApiPerpsOperation, hasFill?: boolean, longOperations?: ApiOperation[],
) {
  const { reconcilePerpsOperations, loadPerpsSnapshot, loadPerpsHistory } = getActions();

  const isInForeground = useIsInForeground();
  // A completed order waits for its fill
  const isAwaitingFill = operation !== undefined && isPerpsOrderCompleted(operation, longOperations) && !hasFill;
  // The reconciliation skips completed and failed operations, so only the fill can still arrive for them
  const isWatched = operation !== undefined && (isPerpsOperationBlocking(operation) || isAwaitingFill
    || (operation.state !== 'completed' && operation.state !== 'failed'));

  const refresh = useLastCallback(() => {
    reconcilePerpsOperations();
    loadPerpsSnapshot();
    // The history stored for the wallet may trail the chain by up to a minute and still be served, so the fill of
    // this order is read from Hyperliquid's own API
    loadPerpsHistory({ source: 'public' });
  });

  useInterval(refresh, isWatched && isInForeground ? REFRESH_INTERVAL : undefined, true);
}
