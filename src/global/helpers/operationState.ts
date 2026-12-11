import type { ApiOperation, ApiOperationState } from '../../api/types';

import { SECOND } from '../../util/dateFormat';

/** How long an operation seen completing shows as completed among the cards */
export const OPERATION_RECENT_COMPLETION_MS = 3 * SECOND;

const FINISHED_STATES: readonly ApiOperationState[] = ['completed', 'failed', 'cancelled'];

export function isOperationFinished({ state }: ApiOperation) {
  return FINISHED_STATES.includes(state);
}

/** Operations that completed after the app saw them unfinished, which the cards show as completed for a moment */
export function getNewlyCompletedIds(previous: ApiOperation[], next: ApiOperation[]) {
  return next
    .filter(({ id, state }) => (
      state === 'completed' && previous.some((item) => item.id === id && !isOperationFinished(item))
    ))
    .map(({ id }) => id);
}

/** The toast, letting go of an operation, showed its end, so the cards leave it out from then on */
export function isEndShownByToast({ state }: ApiOperation) {
  return state === 'completed' || state === 'cancelled';
}

/** Running or waiting for the user to continue it. A state this version does not know counts as under way. */
export function isOperationUnderWay(operation: ApiOperation) {
  return !isOperationFinished(operation) && operation.state !== 'needsAttention';
}

export function isOperationStopped({ state }: ApiOperation) {
  return state === 'needsAttention' || state === 'failed';
}

/** The app resumes it without an authorization once it reads the operations, and whenever it becomes active */
export function canContinueUnattended({ state }: ApiOperation) {
  return state === 'running' || state === 'waiting';
}
