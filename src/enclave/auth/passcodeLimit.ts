import { IS_HEADLESS } from '../../config';
import { HOUR, MINUTE } from '../../util/dateFormat';
import { logDebugError } from '../../util/logs';
import { createTaskQueue } from '../../util/schedulers';
import { PasscodeCooldownError } from '../errors';

const STORAGE_KEY = 'enclave:passcodeFailures';
const LOCK_NAME = 'enclave:passcodeCheck';
const RESET_CHANNEL_NAME = 'enclave:passcodeReset';
// The wait after N wrong passcodes in a row is the N-th value, and the last value covers any larger N.
// The native apps use the same steps.
const COOLDOWN_MS_BY_FAILURES = [0, 0, 0, 0, 0, MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR];

// The record that `localStorage` failed to save, for example because the app's own cache has filled it.
// Keeping it in memory means that failures in this session still count.
let unsavedRecord: string | undefined;

// A right passcode in another tab drops the unsaved record of this tab as well. The channel works even when
// `localStorage` is full, and removing a key that was never saved fires no `storage` event.
const resetChannel = IS_HEADLESS ? undefined : new BroadcastChannel(RESET_CHANNEL_NAME);
if (resetChannel) {
  resetChannel.onmessage = () => {
    unsavedRecord = undefined;
  };
}

// Only the test environment lacks Web Locks. There, checks still run one at a time within the tab.
const localQueue = createTaskQueue();

/**
 * Runs `check` for a typed passcode under the limit, where `check` resolves `undefined` for a wrong one.
 * The attempt is counted before the check runs, so it counts even if the page closes in the middle.
 * Checks run one at a time across tabs, so each one starts from the count the previous one left.
 *
 * The headless runtime checks without a limit. It unlocks with a wallet secret from the keychain, a file or
 * the environment rather than a typed passcode, and Node has no `localStorage` to keep the count in.
 */
export function checkWithPasscodeLimit<T>(check: () => Promise<T | undefined>): Promise<T | undefined> {
  if (IS_HEADLESS) return check();

  const task = () => checkInTurn(check);

  return navigator.locks ? navigator.locks.request(LOCK_NAME, task) : localQueue.run(task);
}

async function checkInTurn<T>(check: () => Promise<T | undefined>) {
  const cooldownEnd = readPasscodeCooldownEnd();
  if (cooldownEnd > Date.now()) throw new PasscodeCooldownError(cooldownEnd);

  const previous = readFailures();
  const failures = previous.count + 1;
  const now = Date.now();
  const record = writeFailures(failures, now);

  let result: T | undefined;
  try {
    result = await check();
  } catch (err) {
    // A check that ended without a verdict was no guess, unless a new passcode has cleared the count since
    if (readRecord() === record) {
      if (previous.count) {
        writeFailures(previous.count, previous.lastAt);
      } else {
        clearPasscodeFailures();
      }
    }
    throw err;
  }

  if (result !== undefined) {
    clearPasscodeFailures();
    return result;
  }

  const cooldownMs = getCooldownMs(failures);
  if (cooldownMs) throw new PasscodeCooldownError(now + cooldownMs);

  return undefined;
}

export function clearPasscodeFailures() {
  if (IS_HEADLESS) return;

  unsavedRecord = undefined;
  localStorage.removeItem(STORAGE_KEY);
  resetChannel!.postMessage(undefined);
}

function readPasscodeCooldownEnd() {
  const { count, lastAt } = readFailures();
  if (!count) return 0;

  // A failure recorded while the clock ran ahead would stretch the wait once the clock is set right
  const now = Date.now();
  if (lastAt > now) writeFailures(count, now);

  return Math.min(lastAt, now) + getCooldownMs(count);
}

function readRecord() {
  const savedRecord = localStorage.getItem(STORAGE_KEY) ?? undefined;

  return parseFailures(unsavedRecord).count > parseFailures(savedRecord).count ? unsavedRecord : savedRecord;
}

function readFailures() {
  return parseFailures(readRecord());
}

function parseFailures(record?: string) {
  const [count, lastAt] = (record ?? '').split(':').map(Number);

  return Number.isSafeInteger(count) && count > 0 && Number.isFinite(lastAt)
    ? { count, lastAt }
    : { count: 0, lastAt: 0 };
}

/** Returns the record it wrote, which tells whether a later result has replaced it */
function writeFailures(count: number, lastAt: number) {
  const record = `${count}:${lastAt}`;

  try {
    localStorage.setItem(STORAGE_KEY, record);
    unsavedRecord = undefined;
  } catch (err) {
    logDebugError('passcodeLimit: the record stays in memory', err);
    unsavedRecord = record;
  }

  return record;
}

function getCooldownMs(failures: number) {
  return COOLDOWN_MS_BY_FAILURES[Math.min(failures, COOLDOWN_MS_BY_FAILURES.length - 1)];
}
