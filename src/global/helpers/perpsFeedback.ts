import { addCallback } from '../../lib/teact/teactn';

import type { ApiOperation, ApiPerpsOperation } from '../../api/types';
import type { GlobalState, PerpsState } from '../types';

import { SECOND } from '../../util/dateFormat';
import { getGlobal, setGlobal } from '../index';
import { selectAccountState, selectCurrentAccountId, selectOpenSection } from '../selectors/accounts';
import {
  getIsPerpsReviewAgainFailure,
  isPerpsOperationStopped,
  isPerpsOperationUnderWay,
  isPerpsOperationUnsent,
  isPerpsPayoutAwaitingAuthorization,
  isPerpsTradeFilled,
} from './perps';

type PerpsFeedback = NonNullable<PerpsState['feedback']>;

const DONE_FEEDBACK_DURATION = 3 * SECOND;
// Also how long a step waiting for the user stays
const FAILED_FEEDBACK_DURATION = 4 * SECOND;

let latestSubmissionId: string | undefined;
/** A result that the success toast hides, which gets its full time once that toast leaves */
let coveredFeedback: { feedback: PerpsFeedback; duration: number } | undefined;
/** Operations seen under way in this session, the only ones whose end gets a toast */
const underWayIds = new Set<string>();
/** Operations that already showed a done toast, such as a close once it fills and before its withdrawal ends */
const doneShownIds = new Set<string>();

addCallback((global: GlobalState) => {
  if (!coveredFeedback || global.successToast) return;

  const { feedback, duration } = coveredFeedback;
  coveredFeedback = undefined;
  endPerpsFeedbackLater(feedback, duration);
});

export function startPerpsFeedback(operation: ApiPerpsOperation) {
  latestSubmissionId = operation.id;
  const global = getGlobal();
  if (global.perps.feedback) setGlobal({ ...global, perps: { ...global.perps, feedback: undefined } });
}

export function finishPerpsFeedback(operation: ApiPerpsOperation, shouldSuppress = false) {
  const global = getGlobal();
  if (latestSubmissionId !== operation.id || selectCurrentAccountId(global) !== operation.accountId) return false;
  if (operation.kind === 'withdraw' || operation.kind === 'leverage') return true;

  const feedback = global.perps.feedback;
  const isCurrent = feedback?.operationId === operation.id;
  const isFilled = isPerpsTradeFilled(operation);
  if (!shouldSuppress && isFilled) {
    // A payout waiting for the user tells that in place of the trade's result
    if (!doneShownIds.has(operation.id) && !isPerpsPayoutAwaitingAuthorization(operation)) {
      setPerpsFeedback(operation, 'done');
    }
    return true;
  }
  if (!shouldSuppress && operation.state === 'failed' && selectOpenSection(global) !== 'futures') {
    if (!isCurrent || feedback.phase !== 'failed') setPerpsFeedback(operation, 'failed');
    return true;
  }
  if (isCurrent) setGlobal({ ...global, perps: { ...global.perps, feedback: undefined } });
  return true;
}

export function followPerpsOperationEnd(operation: ApiPerpsOperation) {
  const { id, kind, state } = operation;
  if (isPerpsOperationUnderWay(operation)) {
    underWayIds.add(id);
    return;
  }
  if (!underWayIds.delete(id)) return;

  const { feedback, trade } = getGlobal().perps;
  const isFollowed = feedback?.operationId === id || trade?.operationId === id;
  const isShownByReview = getIsPerpsReviewAgainFailure(operation) || isPerpsOperationUnsent(operation);
  if (isFollowed || kind === 'leverage' || isShownByReview) return;

  if (state === 'failed') {
    setPerpsFeedback(operation, 'failed');
  } else if (!isPerpsOperationStopped(operation) && !doneShownIds.has(id)) {
    setPerpsFeedback(operation, 'done');
  }
}

/**
 * An order whose withdrawal the app could not confirm tells so in the toast, even after the toast of its trade, and its
 * banner stays
 */
export function followPerpsWithdrawalUncertain(accountId: string, previous: ApiOperation[], next: ApiOperation[]) {
  const perpsOperations = selectAccountState(getGlobal(), accountId)?.perpsOperations;

  next.forEach((operation) => {
    if (operation.kind !== 'perpsOrder' || operation.error?.code !== 'withdrawal_uncertain') return;

    const before = previous.find(({ id }) => id === operation.id);
    if (before?.kind !== 'perpsOrder' || before.error?.code === 'withdrawal_uncertain') return;

    const perpsOperation = perpsOperations?.[operation.id];
    if (perpsOperation) setPerpsFeedback(perpsOperation, 'failed');
  });
}

/**
 * A step that came to wait for the user to confirm it, as the withdrawal of a filled close or reduce, tells so in the
 * toast once, and its banner keeps the action
 */
export function followPerpsAuthorization(previous: ApiPerpsOperation | undefined, operation: ApiPerpsOperation) {
  if (!previous || isPerpsPayoutAwaitingAuthorization(previous) || !isPerpsPayoutAwaitingAuthorization(operation)) {
    return;
  }

  setPerpsFeedback(operation, 'authorize');
}

function setPerpsFeedback(operation: ApiPerpsOperation, phase: PerpsFeedback['phase']) {
  const { id: operationId, accountId } = operation;
  const global = getGlobal();
  if (selectCurrentAccountId(global) !== accountId) return;

  const feedback = { accountId, operationId, phase };
  setGlobal({ ...global, perps: { ...global.perps, feedback } });
  if (phase === 'done') doneShownIds.add(operationId);

  const duration = phase === 'done' ? DONE_FEEDBACK_DURATION : FAILED_FEEDBACK_DURATION;
  if (global.successToast) {
    coveredFeedback = { feedback, duration };
  } else {
    endPerpsFeedbackLater(feedback, duration);
  }
}

function endPerpsFeedbackLater(feedback: PerpsFeedback, duration: number) {
  window.setTimeout(() => {
    const current = getGlobal();
    if (current.perps.feedback !== feedback) return;
    setGlobal({ ...current, perps: { ...current.perps, feedback: undefined } });
  }, duration);
}
