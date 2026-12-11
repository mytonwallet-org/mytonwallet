import type { Log } from '../../util/logs';
import type { Account } from '../types';

import {
  APP_COMMIT_HASH, APP_ENV, APP_VERSION, IDB_ENGINE_STORAGE_KEY, IS_EXTENSION, IS_GRAM_WALLET, IS_TELEGRAM_APP,
} from '../../config';
import { copyTextToClipboard } from '../../util/clipboard';
import { getBuildPlatform, getFlagsValue } from '../../util/getBuildPlatform';
import { getPlatform } from '../../util/getPlatform';
import { getIndexedDbLossEvidence } from '../../util/indexedDbLoss';
import { mapValues } from '../../util/iteratees';
import { getLogs } from '../../util/logs';
import { withTimeout } from '../../util/schedulers';
import { shareFile } from '../../util/share';
import { IS_IOS } from '../../util/windowEnvironment';
import { callApi } from '../../api';

interface LogsContext {
  currentAccountId?: string;
  accountsById?: Record<string, Account>;
}

// The worker answers only after the SDK has started, and the storage failure this export reports can stop that start
const API_LOGS_TIMEOUT = 5000;
const DISK_STORAGE_TIMEOUT = 3000;

// iOS allows downloading files even in TMA, however, in other platforms,
// downloading files from `blob:https://` schemes is limited by Telegram itself.
// Also, file downloading is limited in extensions.
export const CAN_DOWNLOAD_LOGS = IS_IOS || !(IS_EXTENSION || IS_TELEGRAM_APP);
export const EXPORT_LOGS_TITLE = CAN_DOWNLOAD_LOGS ? 'Download Logs' : 'Copy Logs';

/**
 * Resolves to `true` where the logs go to the clipboard and `false` where they are saved as a file. The share sheet
 * opens only within the click's user activation, so a caller that can collect `logs` before the click passes them in.
 */
export async function exportLogs(context: LogsContext, logs = collectLogs(context)) {
  const logsString = await logs;

  if (!CAN_DOWNLOAD_LOGS) {
    await copyTextToClipboard(logsString);
    return true;
  }

  const brandPrefix = IS_GRAM_WALLET ? 'gramwallet' : 'mywallet';
  await shareFile(`${brandPrefix}_logs_${new Date().toISOString()}.json`, logsString, 'application/json');

  return false;
}

export async function collectLogs({
  currentAccountId,
  accountsById,
}: LogsContext) {
  const accountsInfo = accountsById && mapValues(accountsById, (account) => ({
    type: account.type,
    addressByChain: mapValues(account.byChain, (accountChain) => accountChain.address),
  }));

  const mainLogs = getLogs();
  let isApiLogsTimedOut = false;
  const [apiLogs, diskStorage] = await Promise.all([
    withTimeout(callApi('getLogs'), API_LOGS_TIMEOUT, undefined, () => {
      isApiLogsTimedOut = true;
    }),
    getDiskStorage(),
  ]);

  const time = new Date();
  const timezoneOffset = -time.getTimezoneOffset();

  return JSON.stringify(
    {
      time,
      timezone: `UTC${timezoneOffset < 0 ? '-' : '+'}${Math.abs(timezoneOffset) / 60}`,
      environment: APP_ENV,
      version: APP_VERSION,
      commit: APP_COMMIT_HASH,
      platform: getPlatform(),
      navigatorPlatform: navigator.platform,
      userAgent: navigator.userAgent,
      build: getBuildPlatform(),
      flags: getFlagsValue(),
      currentAccountId,
      accountsInfo,
      // The boot that found the storage missing logs it once, and the bounded log buffer drops that entry in time
      storageLossEvidence: getIndexedDbLossEvidence(),
      newestStorageEngine: getNewestStorageEngine(),
      diskStorage,
      apiLogsTimedOut: isApiLogsTimedOut || undefined,
      logs: [
        ...mainLogs.map((log: Log) => ({ ...log, context: 'main' })),
        ...(apiLogs ?? []).map((log: Log) => ({ ...log, context: 'api' })),
      ]
        .sort((a, b) => a.time - b.time)
        .map((log) => ({ ...log, time: new Date(log.time).toISOString() })),
    },
    undefined,
    2,
  );
}

// The newest engine that has opened IndexedDB here. If `userAgent` shows an older engine, the app shows the update
// screen instead of the wallets.
function getNewestStorageEngine() {
  try {
    return localStorage.getItem(IDB_ENGINE_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

// `undefined` means the shell has no such method, while an `error` means it has one and could not answer
function getDiskStorage() {
  try {
    const snapshot = window.electron?.getDiskStorageSnapshot?.();

    return snapshot && withTimeout(
      Promise.resolve(snapshot).then(copyAsJson).catch(describeError),
      DISK_STORAGE_TIMEOUT,
      { error: 'timeout' },
    );
  } catch (err) {
    return describeError(err);
  }
}

// The export is one JSON document, and a value it cannot hold would fail the whole of it
function copyAsJson(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function describeError(err: unknown) {
  return { error: String(err) };
}
