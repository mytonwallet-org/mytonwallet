import { getUiAddon } from '../../../addons';
import { getNewlyCompletedIds, OPERATION_RECENT_COMPLETION_MS } from '../../helpers/operationState';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import { updateAccountState } from '../../reducers';
import { selectAccountState } from '../../selectors';

addActionHandler('apiUpdate', (global, actions, update) => {
  if (update.type !== 'updateOperations') return;

  const accountState = selectAccountState(global, update.accountId);
  if (!accountState) return;

  const justCompletedIds = getNewlyCompletedIds(accountState.operations ?? [], update.operations);

  global = updateAccountState(global, update.accountId, { operations: update.operations });
  if (justCompletedIds.length) {
    getUiAddon()?.onOperationsComplete?.(
      global, update.accountId, update.operations.filter(({ id }) => justCompletedIds.includes(id)),
    );

    global = {
      ...global,
      recentlyCompletedOperationIds: [...(global.recentlyCompletedOperationIds ?? []), ...justCompletedIds],
    };
    setTimeout(() => {
      const current = getGlobal();
      setGlobal({
        ...current,
        recentlyCompletedOperationIds: current.recentlyCompletedOperationIds?.filter(
          (id) => !justCompletedIds.includes(id),
        ),
      });
    }, OPERATION_RECENT_COMPLETION_MS);
  }

  setGlobal(global);
});
