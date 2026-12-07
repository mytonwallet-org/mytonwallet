import type { ApiPerpsOperation } from '../../api/types';
import type { GlobalState, PerpsState } from '../types';

import { MINUTE, SECOND } from '../../util/dateFormat';
import { getGlobal, setGlobal } from '../index';
import { updatePerpsNavigation } from '../reducers/perps';
import { selectCurrentAccountId, selectOpenSection } from '../selectors/accounts';
import { selectCurrentAccountPerpsPosition } from '../selectors/perps';
import { isPerpsTradeFilled } from './perps';

// A position closed elsewhere right after it opens never reaches the snapshot, so its card stops waiting for it
const POSITION_WAIT_LIMIT = MINUTE;

let latestSubmissionId: string | undefined;

export function startPerpsFeedback(operation: ApiPerpsOperation, shouldShowToast: boolean) {
  latestSubmissionId = operation.id;
  if (shouldShowToast) {
    setPerpsFeedback(operation, 'running');
  } else {
    const global = getGlobal();
    setGlobal({ ...global, perps: { ...global.perps, feedback: undefined } });
  }
}

export function finishPerpsFeedback(operation: ApiPerpsOperation, shouldSuppress = false) {
  let global = getGlobal();
  if (latestSubmissionId !== operation.id || selectCurrentAccountId(global) !== operation.accountId) return false;
  if (operation.kind === 'withdraw' || operation.kind === 'leverage') return true;

  const feedback = global.perps.feedback;
  const isCurrent = feedback?.operationId === operation.id;
  const isFilled = isPerpsTradeFilled(operation);
  // The toast hides the banner, so the card of a position the snapshot still lacks appears once the toast ends
  if (!shouldSuppress && isCurrent && feedback.phase === 'running' && isFilled) {
    setGlobal(awaitPosition(global, operation));
    setPerpsFeedback(operation, 'done');
    return true;
  }
  if (!shouldSuppress && isCurrent && feedback.phase === 'done' && isFilled) {
    setGlobal(awaitPosition(global, operation));
    return true;
  }
  if (!shouldSuppress && !isFilled && operation.state === 'failed' && selectOpenSection(global) !== 'futures') {
    if (!isCurrent || feedback.phase !== 'failed') setPerpsFeedback(operation, 'failed');
    return true;
  }
  if (!shouldSuppress) global = awaitPosition(global, operation);
  if (isCurrent) global = { ...global, perps: { ...global.perps, feedback: undefined } };
  setGlobal(global);
  return true;
}

function setPerpsFeedback(operation: ApiPerpsOperation, phase: NonNullable<PerpsState['feedback']>['phase']) {
  const { id: operationId, accountId } = operation;
  const global = getGlobal();
  if (selectCurrentAccountId(global) !== accountId) return;

  const feedback = { accountId, operationId, phase };
  setGlobal({ ...global, perps: { ...global.perps, feedback } });
  const duration = phase === 'running' ? 10 : phase === 'done' ? 3 : 4;
  window.setTimeout(() => {
    const current = getGlobal();
    if (current.perps.feedback !== feedback) return;
    const next = { ...current, perps: { ...current.perps, feedback: undefined } };
    const shouldShowHome = phase === 'running' && latestSubmissionId === operationId
      && selectCurrentAccountId(current) === accountId && selectOpenSection(current) === 'futures'
      && current.perps.navigation.assetId === operation.assetId && !current.perps.trade;
    setGlobal(shouldShowHome ? updatePerpsNavigation(next, { screen: 'home' }) : next);
  }, duration * SECOND);
}

function awaitPosition(global: GlobalState, operation: ApiPerpsOperation) {
  if (operation.error || operation.kind !== 'open' || operation.state !== 'completed'
    || global.perps.awaitingPositionId === operation.id
    || selectCurrentAccountPerpsPosition(global, operation.assetId)) return global;

  window.setTimeout(() => stopAwaitingPosition(operation.id), POSITION_WAIT_LIMIT);
  return { ...global, perps: { ...global.perps, awaitingPositionId: operation.id } };
}

function stopAwaitingPosition(operationId: string) {
  const global = getGlobal();
  if (global.perps.awaitingPositionId !== operationId) return;

  setGlobal({ ...global, perps: { ...global.perps, awaitingPositionId: undefined } });
}
