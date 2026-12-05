import type { SimpleStorage, StorageKey } from '../../enclave/types';

import { createLockedJsonFileStore } from '../../util/lockedJsonFile';
import { setDirectWindowMethods } from '../../util/windowProvider/connector';
// The Enclave module itself, not its index, which starts the browser provider
import * as enclave from '../../enclave/enclave';
import { HeadlessError } from '../runtime/errors';

/** A missing or damaged file is not a wrong secret: the secret still opens the file once it is restored */
export const ENCLAVE_UNREADABLE_MESSAGE = 'The encrypted wallet file of this profile (enclave.json) is missing or '
  + 'unreadable, so the wallet cannot be unlocked. Keep the wallet secret: it opens that file once it is restored from '
  + 'a backup. The recovery phrase, if backed up, also restores the wallet.';

let boundFilePath: string | undefined;
// The Enclave keeps one session per auth type, so a second unlock would cancel the first one's token
let tokenOperationQueue = Promise.resolve();

/**
 * Hosts the Enclave inside the process. The SDK reads a secret only by asking the window side for it
 * (`callWindow('exportSecret', accountId, token)`), and a headless process has no window thread, so it answers
 * those calls itself. The Enclave is backed by a file in the profile directory.
 *
 * The wallet secret is the Enclave passcode. It stays in this module's callers: everything below them receives
 * only short-lived tokens, each good for a counted number of secret reads.
 */
export async function initEnclaveHost(enclaveFilePath: string) {
  if (boundFilePath === enclaveFilePath) return;
  if (boundFilePath) {
    throw new Error('The Enclave is already bound to another profile in this process');
  }

  await enclave.setupStorage(createFileSimpleStorage(enclaveFilePath));
  setDirectWindowMethods({
    importSecret: enclave.importSecret,
    exportSecret: enclave.exportSecret,
    resetEnclave: enclave.reset,
  });

  boundFilePath = enclaveFilePath;
}

export function isEnclaveProvisioned() {
  return enclave.hasProvisionedAuth();
}

/** Whether the Enclave file can be read and holds a master key, without unlocking anything */
export async function isEnclaveReadable() {
  try {
    return await enclave.hasProvisionedAuth();
  } catch {
    return false;
  }
}

/** Creates the master key under the wallet secret and returns a token for the one secret import that follows */
export async function provisionEnclave(walletSecret: string) {
  const session = await enclave.setupAuth('passcode', walletSecret);

  return session.token;
}

/**
 * Runs an operation with a token that allows `usageCount` secret reads, and ends the session afterwards, so reads
 * the operation did not take are not left available. Operations run one at a time: the Enclave keeps a single session,
 * so a concurrent unlock would invalidate the token of the operation in progress.
 */
export function withEnclaveToken<T>(
  walletSecret: string,
  usageCount: number,
  operation: (token: string) => Promise<T>,
) {
  const result = tokenOperationQueue.then(() => runWithEnclaveToken(walletSecret, usageCount, operation));
  tokenOperationQueue = result.then(() => undefined, () => undefined);

  return result;
}

async function runWithEnclaveToken<T>(
  walletSecret: string,
  usageCount: number,
  operation: (token: string) => Promise<T>,
) {
  if (!await isEnclaveReadable()) {
    throw new HeadlessError('profile_incomplete', ENCLAVE_UNREADABLE_MESSAGE);
  }

  const session = await enclave.authorize('passcode', false, walletSecret, usageCount);
  if (!session) {
    throw new HeadlessError('secret_unavailable', 'The wallet secret does not unlock this profile');
  }

  try {
    return await operation(session.token);
  } finally {
    enclave.releaseSession(session.token);
  }
}

export function importAccountSecret(accountId: string, secret: string, token: string) {
  return enclave.importSecret(accountId, secret, token);
}

export function duplicateAccountSecret(fromAccountId: string, toAccountId: string) {
  return enclave.duplicateSecret(fromAccountId, toAccountId);
}

export function exportAccountSecret(accountId: string, token: string) {
  return enclave.exportSecret(accountId, token);
}

export function resetEnclave() {
  return enclave.reset();
}

function createFileSimpleStorage(filePath: string): SimpleStorage {
  const store = createLockedJsonFileStore<Record<string, string>>({ filePath });

  return {
    async getItem(name) {
      return (await store.read())[name];
    },
    async setItem(name, value) {
      await store.mutate((data) => {
        data[name] = String(value);
      });
    },
    async removeItem(name) {
      await store.mutate((data) => {
        delete data[name];
      });
    },
    async clear() {
      await store.mutate((data) => {
        for (const key of Object.keys(data)) {
          delete data[key];
        }
      });
    },
    async getAllKeys() {
      return Object.keys(await store.read()) as StorageKey[];
    },
  };
}
