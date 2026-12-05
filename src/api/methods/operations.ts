import type { ApiOperation, OnApiUpdate } from '../types';

import { logDebugError } from '../../util/logs';
import { getApiAddonOperationHandler } from '../addons';
import {
  emitOperations, forgetOperationAuthorization, getAccountOperations, getUnattendedOperations, isOperationFinished,
  readOperation, removeOperations, saveOperation, setOperationsUpdater,
} from '../common/operations';
import { pollingLoop } from '../common/polling/utils';
import { MINUTE, SEC } from '../constants';
import { isPerpsOrderSigning, releaseDismissedPerpsOrder, resumePerpsOrder } from './perpsTrading';

// A hidden app checks rarely, and at once when it is shown again
const UNATTENDED_INTERVAL = { focused: 15 * SEC, notFocused: 5 * MINUTE };

let unattendedPolling: ReturnType<typeof pollingLoop> | undefined;

/**
 * Starts following the recorded operations of every account. From then on the SDK itself continues an operation that
 * waits or that an earlier session left running, whichever screen the client shows and whether or not it asks.
 */
export function initOperations(onUpdate: OnApiUpdate) {
  setOperationsUpdater(onUpdate);
  destroyOperations();
  unattendedPolling = pollingLoop({ period: UNATTENDED_INTERVAL, poll: continueUnattendedOperations });
}

export function destroyOperations() {
  unattendedPolling?.stop();
  unattendedPolling = undefined;
}

/** A run under way takes a resume as it is, so asking again each time is harmless */
async function continueUnattendedOperations() {
  try {
    const operations = await getUnattendedOperations();
    await Promise.all(operations.map(({ id }) => operationsResume(id)));
  } catch (err) {
    logDebugError('continueUnattendedOperations', err);
  }
}

/** The account's recorded operations, newest first, including those finished within the last day */
export function operationsGetAll(accountId: string): Promise<ApiOperation[]> {
  return getAccountOperations(accountId);
}

/**
 * Continues an operation from the step that stopped and returns at once; progress arrives through
 * `updateOperations`. A step that signs needs `enclaveToken`, and without it the operation stops in
 * `needsAuthorization`. An operation that needs attention or has finished is returned unchanged.
 */
export async function operationsResume(id: string, enclaveToken?: string): Promise<ApiOperation> {
  const operation = await readOperation(id);
  if (!operation) throw new Error('The operation is no longer recorded.');
  if (isOperationFinished(operation) || operation.state === 'needsAttention') return operation;
  if (operation.kind === 'perpsOrder') return resumePerpsOrder(operation, enclaveToken);
  return requireOperationHandler(operation).resume(operation, enclaveToken);
}

/**
 * Stops an unfinished operation, or forgets a finished one. A step that is signing cannot be stopped. Funds an
 * operation has already moved stay where they are, such as a deposit in the venue balance.
 */
export async function operationsDismiss(id: string) {
  const operation = await readOperation(id);
  if (!operation) return;
  if (isOperationSigning(operation)) throw new Error('Wait until this step finishes.');
  forgetOperationAuthorization(operation.id);
  if (!isOperationFinished(operation)) {
    const cancelled = await saveOperation({ ...operation, state: 'cancelled' });
    if (cancelled.kind === 'perpsOrder') releaseDismissedPerpsOrder(cancelled);
    return;
  }
  await removeOperations((item) => item.id === id);
  await emitOperations(operation.accountId);
}

function isOperationSigning(operation: ApiOperation) {
  if (operation.kind === 'perpsOrder') return isPerpsOrderSigning(operation);
  return requireOperationHandler(operation).isSigning(operation);
}

function requireOperationHandler(operation: ApiOperation) {
  const handler = getApiAddonOperationHandler(operation.kind);
  if (!handler) throw new Error(`No handler for operations of kind ${operation.kind}`);
  return handler;
}
