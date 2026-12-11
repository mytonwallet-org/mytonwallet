import type { ApiOperation, ApiOperationState, ApiOperationStepState, OnApiUpdate } from '../types';

import { DAY } from '../../util/dateFormat';
import { logDebugError } from '../../util/logs';
import { createTaskQueue } from '../../util/schedulers';
import { getApiAddonOperationHandler } from '../addons';
import { getCurrentStorage, mutateStorageItem } from '../storages';
import { reportPerpsOrder } from './perpsUsageReports';

// A finished operation stays listed for a day, so its outcome is still there after a restart
const FINISHED_RETENTION = DAY;
const FINISHED_STATES: readonly ApiOperationState[] = ['completed', 'failed', 'cancelled'];

// Each write reads the stored operations first, so writes run one at a time and none drops another's change
const writeQueue = createTaskQueue(1);

let onUpdate: OnApiUpdate | undefined;

// Held in memory only: a restart forgets them, and a step that signs then waits for a fresh authorization
const authorizations = new Map<string, string>();
const runs = new Map<string, Promise<ApiOperation>>();
// What this process recorded and whose first run has not ended. It sends those itself, with an authorization and an
// outcome it holds in memory, so they are never taken for interrupted. Its runs outlive `destroy`, and so does this.
const sessionOperationIds = new Set<string>();

type StepId<T extends ApiOperation> = T['steps'][number]['id'];
type ErrorCode<T extends ApiOperation> = NonNullable<T['error']>['code'];

export function setOperationsUpdater(update: OnApiUpdate) {
  onUpdate = update;
}

export function isOperationFinished(operation: ApiOperation) {
  return FINISHED_STATES.includes(operation.state);
}

export async function readOperation(id: string): Promise<ApiOperation | undefined> {
  return (await readOperations())[id];
}

/** The stored record of `operation`, which a dismissal or another run may have changed */
export async function readLatestOperation<T extends ApiOperation>(operation: T): Promise<T | undefined> {
  const stored = await readOperation(operation.id);
  return stored?.kind === operation.kind ? stored as T : undefined;
}

export async function getAccountOperations(accountId: string) {
  return Object.values(await readOperations())
    .filter((operation) => operation.accountId === accountId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * The operations that go on without anyone asking: those waiting for something outside the app, and those left running
 * with nothing running them, by an earlier session or by a run that ended before it could store where it stopped.
 * Resuming them never signs.
 */
export async function getUnattendedOperations() {
  return Object.values(await readOperations()).filter(({ id, state }) => (
    state === 'waiting' || (state === 'running' && !runs.has(id) && !sessionOperationIds.has(id))
  ));
}

/**
 * Writes `operation` unless the user dismissed it or its account was removed meanwhile, which a run still in flight
 * must not undo. Then it returns the stored record, or `operation` marked `cancelled` when none is left. Only `isNew`
 * writes an operation that is not stored yet. It rejects only when the write fails.
 */
export function saveOperation<T extends ApiOperation>(operation: T, isNew = false): Promise<T> {
  if (isNew) sessionOperationIds.add(operation.id);
  return writeQueue.run(async () => {
    let result: T = { ...operation, updatedAt: Date.now() };
    let isSkipped = false;
    let previous: ApiOperation | undefined;
    await mutateStorageItem(getCurrentStorage(), 'operations', (all: Record<string, ApiOperation> = {}) => {
      const stored = all[operation.id];
      previous = stored;
      if (stored?.state === 'cancelled' || (!stored && !isNew)) {
        result = { ...operation, ...stored, state: 'cancelled' };
        isSkipped = true;
        return all;
      }
      const now = Date.now();
      const entries: [string, ApiOperation][] = [...Object.entries(all), [result.id, result]];
      return Object.fromEntries(entries.filter(([, item]) => !isExpired(item, now)));
    });
    // The record is stored by now, and the next write reports it if this report fails
    if (!isSkipped) {
      await emitOperations(result.accountId).catch((error: unknown) => logDebugError('saveOperation', error));
      notifySaved(previous, result);
    }
    return result;
  }).catch((error: unknown) => {
    // An operation whose first write failed is not stored, so nothing is left to keep from the follower
    if (isNew) sessionOperationIds.delete(operation.id);
    throw error;
  });
}

export async function emitOperations(accountId: string) {
  onUpdate?.({ type: 'updateOperations', accountId, operations: await getAccountOperations(accountId) });
}

/**
 * Runs `run` unless a run of the operation is under way, whose result is returned instead. A run that throws ends in
 * `recover`, which receives the operation as last stored.
 */
export function startOperationRun<T extends ApiOperation>(
  operation: T, run: () => Promise<T>, recover: (operation: T, err: unknown) => Promise<T>,
): Promise<T> {
  const { id } = operation;
  const current = runs.get(id) as Promise<T> | undefined;
  if (current) return current;
  const promise = run()
    .catch(async (err: unknown) => recover(await readLatestOperation(operation) ?? operation, err))
    .finally(() => {
      runs.delete(id);
      sessionOperationIds.delete(id);
    });
  runs.set(id, promise);
  return promise;
}

/**
 * Continues an operation from the step that stopped and returns at once, as `continueFrom` runs in the background.
 * `enclaveToken` authorizes a step that still has to sign. A run already under way is continued after it stops, when
 * it stops waiting or for an authorization.
 */
export async function resumeOperationRun<T extends ApiOperation>(
  operation: T,
  enclaveToken: string | undefined,
  continueFrom: (operation: T) => Promise<T>,
  recover: (operation: T, err: unknown) => Promise<T>,
): Promise<T> {
  if (enclaveToken) authorizations.set(operation.id, enclaveToken);
  const current = runs.get(operation.id) as Promise<T> | undefined;
  if (current) {
    // A run that is stopping has already reported where it stopped, so a resume from that report continues after it
    current.then((latest) => (latest.state === 'needsAuthorization' || latest.state === 'waiting'
      ? resumeOperationRun(latest, undefined, continueFrom, recover) : undefined))
      .catch((error: unknown) => logDebugError('resumeOperationRun', error));
    return operation;
  }
  const resumed = operation.state === 'running' ? operation : await saveOperation({ ...operation, state: 'running' });
  if (resumed.state !== 'running') return resumed;
  startOperationRun(resumed, () => continueFrom(resumed), recover)
    .catch((error: unknown) => logDebugError('resumeOperationRun', error));
  return resumed;
}

export function isOperationRunning(id: string) {
  return runs.has(id);
}

export function rememberOperationAuthorization(id: string, enclaveToken: string) {
  authorizations.set(id, enclaveToken);
}

export function getOperationAuthorization(id: string) {
  return authorizations.get(id);
}

export function forgetOperationAuthorization(id: string) {
  authorizations.delete(id);
}

export function getOperationStepState<T extends ApiOperation>(operation: T, id: StepId<T>) {
  return operation.steps.find((step) => step.id === id)?.state;
}

export function setOperationStep<T extends ApiOperation>(operation: T, id: StepId<T>, state: ApiOperationStepState): T {
  return { ...operation, steps: operation.steps.map((step) => (step.id === id ? { ...step, state } : step)) };
}

export function advanceOperation<T extends ApiOperation>(operation: T, doneStep: StepId<T>, nextStep: StepId<T>) {
  return saveOperation(setOperationStep(setOperationStep(operation, doneStep, 'done'), nextStep, 'running'));
}

/** A waiting operation holds no authorization, so a step that signs after the wait asks for a fresh one */
export function startOperationWaiting<T extends ApiOperation>(operation: T) {
  authorizations.delete(operation.id);
  return saveOperation({ ...operation, state: 'waiting' });
}

/** The next step signs and there is no authorization to sign with */
export function requestOperationAuthorization<T extends ApiOperation>(operation: T, step: StepId<T>) {
  authorizations.delete(operation.id);
  return saveOperation({ ...setOperationStep(operation, step, 'pending'), state: 'needsAuthorization' });
}

export function stopOperation<T extends ApiOperation>(
  operation: T, state: 'needsAttention' | 'failed', code: ErrorCode<T>, reason: unknown, step: StepId<T>,
) {
  authorizations.delete(operation.id);
  const message = reason instanceof Error ? reason.message : String(reason);
  return saveOperation({ ...setOperationStep(operation, step, 'failed'), state, error: { code, message } });
}

/** Forgets the operations that `shouldRemove` matches; nothing resumes them afterwards */
export async function removeOperations(shouldRemove: (operation: ApiOperation) => boolean) {
  await writeQueue.run(() => mutateStorageItem(getCurrentStorage(), 'operations',
    (all?: Record<string, ApiOperation>) => all
      && Object.fromEntries(Object.entries(all).filter(([, operation]) => !shouldRemove(operation)))));
}

function notifySaved(previous: ApiOperation | undefined, operation: ApiOperation) {
  try {
    if (operation.kind === 'perpsOrder') {
      reportPerpsOrder(previous?.kind === 'perpsOrder' ? previous : undefined, operation);
      return;
    }
    getApiAddonOperationHandler(operation.kind)?.onSave?.(previous, operation);
  } catch (error) {
    logDebugError('saveOperation', error);
  }
}

function isExpired(operation: ApiOperation, now: number) {
  return isOperationFinished(operation) && now - operation.updatedAt >= FINISHED_RETENTION;
}

async function readOperations(): Promise<Record<string, ApiOperation>> {
  const all: Record<string, ApiOperation> = (await getCurrentStorage().getItem('operations')) ?? {};
  const now = Date.now();
  return Object.fromEntries(Object.entries(all)
    .filter(([, operation]) => !isExpired(operation, now) && isKnown(operation))
    .map(([id, operation]) => [id, migrateStoredOperation(operation)]));
}

// A build without the addon that recorded an operation can neither show nor run it; the record stays stored untouched
function isKnown(operation: ApiOperation) {
  return operation.kind === 'perpsOrder' || Boolean(getApiAddonOperationHandler(operation.kind));
}

function migrateStoredOperation(operation: ApiOperation): ApiOperation {
  if (operation.kind === 'perpsOrder') return operation;
  return getApiAddonOperationHandler(operation.kind)?.migrate?.(operation) ?? operation;
}
