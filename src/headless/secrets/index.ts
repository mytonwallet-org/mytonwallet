import { randomBytes } from 'node:crypto';
import { open, readFile, rm } from 'node:fs/promises';

import type { ProfilePaths } from '../runtime/paths';
import type { SecretBackendKind, SecretStore } from './types';

import { getEnvSecret, getSecretBackendOverride } from '../runtime/env';
import { HeadlessError } from '../runtime/errors';
import {
  createLinuxSecretServiceStore,
  createMacosKeychainStore,
  findLinuxSecretTool,
  isMacosKeychainAvailable,
} from './keychains';

export type { SecretBackendKind, SecretStore } from './types';

const SECRET_BYTE_LENGTH = 32;
const SECRET_REF_BYTE_LENGTH = 12;
const MIN_ENV_SECRET_LENGTH = 32;

/** What a person needs to know about where their wallet secret is kept */
export const SECRET_BACKEND_CAVEATS: Record<SecretBackendKind, string> = {
  macosKeychain: 'Kept in the macOS login keychain. Programs running as your user, including an agent with shell '
    + 'access, can still read it.',
  linuxSecretService: 'Kept in the desktop keyring through the Secret Service. Programs running as your user, '
    + 'including an agent with shell access, can still read it.',
  file: 'Kept in a file readable only by your user, next to the encrypted wallet. Anything that can read your files, '
    + 'including an agent with file access, can use the wallet.',
  env: 'Taken from the MYWALLET_PASSCODE environment variable. Every process that sees that variable can use the '
    + 'wallet.',
};

function generateWalletSecret() {
  return randomBytes(SECRET_BYTE_LENGTH).toString('hex');
}

/**
 * The name of a wallet's keychain item. It is random and recorded in the profile, so a new wallet never reuses, and
 * overwrites, the item of an earlier one, and the name stays valid when the profile is moved or reached by another
 * path.
 */
export function generateSecretRef() {
  return randomBytes(SECRET_REF_BYTE_LENGTH).toString('hex');
}

/** For the `env` backend the owner supplies the secret, so the runtime checks it instead of generating one */
export function getNewWalletSecret(store: SecretStore) {
  if (store.kind !== 'env') {
    return generateWalletSecret();
  }

  const secret = getEnvSecret();
  if (!secret || secret.length < MIN_ENV_SECRET_LENGTH) {
    throw new HeadlessError(
      'secret_unavailable',
      `MYWALLET_PASSCODE must be set to at least ${MIN_ENV_SECRET_LENGTH} characters`,
    );
  }

  return secret;
}

/** The best store available on this machine for a wallet being created, unless the owner picked one */
export async function selectSecretStoreForNewWallet(paths: ProfilePaths, secretRef: string): Promise<SecretStore> {
  const override = getSecretBackendOverride();

  if (override === 'env') return createEnvStore();
  if (override === 'file') return createFileStore(paths);

  if (isMacosKeychainAvailable()) return createMacosKeychainStore(buildKeychainAccount(paths, secretRef));

  const secretToolPath = await findLinuxSecretTool();
  if (secretToolPath) return createLinuxSecretServiceStore(secretToolPath, buildKeychainAccount(paths, secretRef));

  if (override === 'keychain') {
    throw new HeadlessError('secret_unavailable', 'No supported keychain is available on this machine');
  }

  return createFileStore(paths);
}

/** The store the profile's wallet secret was put in when the wallet was created */
export async function getSecretStore(
  paths: ProfilePaths,
  kind: SecretBackendKind,
  secretRef: string | undefined,
): Promise<SecretStore> {
  switch (kind) {
    case 'macosKeychain':
      return createMacosKeychainStore(buildKeychainAccount(paths, requireSecretRef(secretRef)));

    case 'linuxSecretService': {
      const secretToolPath = await findLinuxSecretTool();
      if (!secretToolPath) {
        throw new HeadlessError('secret_unavailable', 'The Secret Service tool (secret-tool) is not available');
      }

      return createLinuxSecretServiceStore(secretToolPath, buildKeychainAccount(paths, requireSecretRef(secretRef)));
    }

    case 'file':
      return createFileStore(paths);

    case 'env':
      return createEnvStore();
  }
}

export async function readWalletSecret(store: SecretStore) {
  let secret: string | undefined;
  try {
    secret = await store.read();
  } catch {
    // Handled below
  }

  if (!secret) {
    throw new HeadlessError('secret_unavailable', 'The wallet secret is not available');
  }

  return secret;
}

/** Whether the store already holds a secret, which a new wallet must never replace */
export async function hasStoredSecret(store: SecretStore) {
  // The environment secret is supplied by the owner for the wallet being created
  if (store.kind === 'env') return false;

  return Boolean(await store.read());
}

function buildKeychainAccount(paths: ProfilePaths, secretRef: string) {
  return `${paths.profile}:${secretRef}`;
}

function requireSecretRef(secretRef: string | undefined) {
  if (!secretRef) {
    throw new HeadlessError('secret_unavailable', 'The profile does not name its keychain item');
  }

  return secretRef;
}

function createFileStore(paths: ProfilePaths): SecretStore {
  return {
    kind: 'file',

    async read() {
      try {
        return (await readFile(paths.secretFile, 'utf8')).trim();
      } catch (err: any) {
        if (err?.code === 'ENOENT') return undefined;
        throw err;
      }
    },

    async write(secret) {
      // `wx` never follows or replaces an existing file
      const file = await open(paths.secretFile, 'wx', 0o600);
      try {
        await file.writeFile(secret, 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
    },

    remove() {
      return rm(paths.secretFile, { force: true });
    },
  };
}

function createEnvStore(): SecretStore {
  return {
    kind: 'env',

    read() {
      return Promise.resolve(getEnvSecret());
    },

    write(secret) {
      if (secret !== getEnvSecret()) {
        return Promise.reject(new Error('The environment secret cannot be changed by the runtime'));
      }

      return Promise.resolve();
    },

    remove() {
      return Promise.resolve();
    },
  };
}
