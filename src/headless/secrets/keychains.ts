import { existsSync } from 'node:fs';

import type { SecretStore } from './types';

import { HeadlessError } from '../runtime/errors';
import { findExecutable, runSecretProcess } from './runSecretProcess';

const SERVICE_NAME = 'io.mywallet.agents';
const MACOS_SECURITY_PATH = '/usr/bin/security';
// `security` exits with these codes when the item does not exist, and when it already does
const MACOS_ITEM_NOT_FOUND_CODE = 44;
const MACOS_DUPLICATE_ITEM_CODE = 45;
const SECRET_REGEX = /^[0-9a-f]{64}$/;

export function isMacosKeychainAvailable() {
  return process.platform === 'darwin' && existsSync(MACOS_SECURITY_PATH);
}

/**
 * The login keychain of the current macOS user. The item is created by `/usr/bin/security`, which can then read it
 * back without a prompt: the keychain keeps the secret off the disk and away from other users, not away from
 * programs that run as the same user.
 */
export function createMacosKeychainStore(account: string): SecretStore {
  return {
    kind: 'macosKeychain',

    async read() {
      const { code, stdout } = await runSecretProcess(
        MACOS_SECURITY_PATH,
        ['find-generic-password', '-s', SERVICE_NAME, '-a', account, '-w'],
      );

      if (code === MACOS_ITEM_NOT_FOUND_CODE) return undefined;
      if (code !== 0) throw new Error('The macOS keychain could not be read');

      return stdout.trim();
    },

    async write(secret) {
      assertSecretFormat(secret);

      // Interactive mode reads the command from standard input, which keeps the secret out of the arguments. Without
      // `-U` an existing item is never replaced.
      const { code } = await runSecretProcess(
        MACOS_SECURITY_PATH,
        ['-i'],
        `add-generic-password -s ${SERVICE_NAME} -a ${account} -w ${secret}\n`,
      );

      if (code === MACOS_DUPLICATE_ITEM_CODE) {
        throw new HeadlessError('conflict', 'A keychain item with this name already exists');
      }

      if (code !== 0 || await this.read() !== secret) {
        throw new HeadlessError('secret_unavailable', 'The macOS keychain could not be written. Is it unlocked?');
      }
    },

    async remove() {
      const { code } = await runSecretProcess(
        MACOS_SECURITY_PATH,
        ['delete-generic-password', '-s', SERVICE_NAME, '-a', account],
      );

      if (code !== 0 && code !== MACOS_ITEM_NOT_FOUND_CODE) {
        throw new Error('The macOS keychain item could not be removed');
      }
    },
  };
}

export async function findLinuxSecretTool() {
  return process.platform === 'linux' ? findExecutable('secret-tool') : undefined;
}

/** The Secret Service of the desktop session (GNOME Keyring, KWallet), through `secret-tool` */
export function createLinuxSecretServiceStore(secretToolPath: string, account: string): SecretStore {
  const attributes = ['service', SERVICE_NAME, 'account', account];

  return {
    kind: 'linuxSecretService',

    async read() {
      const { code, stdout } = await runSecretProcess(secretToolPath, ['lookup', ...attributes]);

      // `lookup` exits with 1 both when nothing matches and when the service is unreachable
      if (code !== 0) return undefined;

      return stdout.trim() || undefined;
    },

    async write(secret) {
      assertSecretFormat(secret);

      // `store` replaces an item with the same attributes, so an existing one is refused first
      if (await this.read()) {
        throw new HeadlessError('conflict', 'A Secret Service item with this name already exists');
      }

      // `store` reads the secret from standard input
      const { code } = await runSecretProcess(
        secretToolPath,
        ['store', `--label=My Wallet agent (${account})`, ...attributes],
        secret,
      );

      if (code !== 0 || await this.read() !== secret) {
        throw new HeadlessError(
          'secret_unavailable',
          'The Secret Service is not reachable (is a desktop session running?). '
          + 'Set MYWALLET_SECRET_BACKEND=file to keep the wallet secret in a file instead.',
        );
      }
    },

    async remove() {
      await runSecretProcess(secretToolPath, ['clear', ...attributes]);
    },
  };
}

// The keychain commands are plain text, so only the generated format may reach them
function assertSecretFormat(secret: string) {
  if (!SECRET_REGEX.test(secret)) {
    throw new Error('Unexpected wallet secret format');
  }
}
