import { dirname } from 'node:path';

import type { ApiAccountAny, ApiChain } from '../../api/types';
import type { ProfilePaths } from './paths';
import type { ProfileManifest } from './profile';
import type { Sdk } from './sdk';

import { getDisplayOrderedChains } from '../../util/chain';
import { initEnclaveHost, isEnclaveReadable } from '../enclave/enclaveHost';
import { getSecretStore, readWalletSecret } from '../secrets';
import { HeadlessError } from './errors';
import { formatOwnerCommand } from './ownerCommand';
import { ensureProfileDir, resolveProfilePaths } from './paths';
import { createProfileStore, hasWallet } from './profile';
import { openSdkStorage, startSdk } from './sdk';
import { persistBalanceSnapshot, restoreBalanceSnapshot } from './snapshots';
import { UpdateCache } from './updateCache';

export type WalletProfile = ReturnType<typeof requireWalletProfile>;

export interface WalletAddress {
  chain: ApiChain;
  address: string;
}

/**
 * One process's view of a profile. It starts the SDK only for commands that need the network, and several
 * processes can hold the same profile: everything shared lives in the profile's locked files.
 */
export class HeadlessRuntime {
  readonly profileStore;

  #sdk?: Sdk;

  #cache = new UpdateCache();

  #preparedAccountId?: string;

  #isEnclaveReady = false;

  private constructor(readonly paths: ProfilePaths) {
    this.profileStore = createProfileStore(paths);
  }

  static async open(profileName?: string) {
    const paths = resolveProfilePaths(profileName);
    await ensureProfileDir(paths);

    return new HeadlessRuntime(paths);
  }

  get cache() {
    return this.#cache;
  }

  get isSdkStarted() {
    return Boolean(this.#sdk);
  }

  readProfile() {
    return this.profileStore.read();
  }

  async requireWallet() {
    return requireWalletProfile(await this.readProfile());
  }

  getSdk() {
    this.#sdk ??= startSdk(this.paths, this.#cache.handleUpdate);

    return this.#sdk;
  }

  /** Points the cache at the wallet and fills it with the balances the last process knew */
  async prepareWallet(wallet: WalletProfile) {
    if (this.#preparedAccountId === wallet.accountId) return;

    this.#cache.trackAccount(wallet.accountId);
    await restoreBalanceSnapshot(this.paths, wallet.accountId, this.#cache);
    this.#preparedAccountId = wallet.accountId;
  }

  async ensureEnclave() {
    if (this.#isEnclaveReady) return;

    await initEnclaveHost(this.paths.enclaveFile);
    this.#isEnclaveReady = true;
  }

  async readWalletSecret(wallet: WalletProfile) {
    await this.ensureEnclave();

    return readWalletSecret(await getSecretStore(this.paths, wallet.secretBackend, wallet.secretRef));
  }

  /** Fails before the owner confirms anything, when the wallet secret cannot be read in this process */
  async assertWalletSecretAvailable(wallet: WalletProfile) {
    if (await this.isWalletSecretAvailable(wallet)) return;

    throw new HeadlessError('secret_unavailable', wallet.secretBackend === 'env'
      ? 'The wallet secret is not available: set MYWALLET_PASSCODE in this shell to the value the agent app uses'
      : 'The wallet secret cannot be found where it was stored');
  }

  /** Whether the encrypted wallet file can be read and holds a master key, without unlocking anything */
  async isWalletFileReadable() {
    await this.ensureEnclave();

    return isEnclaveReadable();
  }

  /** Whether the wallet secret can be read from its store, without unlocking anything with it */
  async isWalletSecretAvailable(wallet: WalletProfile) {
    try {
      return Boolean(await (await getSecretStore(this.paths, wallet.secretBackend, wallet.secretRef)).read());
    } catch {
      return false;
    }
  }

  /** The wallet's addresses as the SDK stored them, without starting the SDK */
  async readAddresses(wallet: WalletProfile): Promise<WalletAddress[]> {
    const accounts = await openSdkStorage(this.paths).getItem('accounts') as
      Record<string, ApiAccountAny> | undefined;
    const account = accounts?.[wallet.accountId];

    if (!account) {
      throw new HeadlessError('profile_incomplete', 'The wallet is missing from the profile storage');
    }

    return getDisplayOrderedChains().flatMap((chain) => {
      const address = account.byChain[chain]?.address;

      return address ? [{ chain, address }] : [];
    });
  }

  /** A command the owner can run in a terminal against this profile */
  formatOwnerCommand(args: string) {
    return formatOwnerCommand(args, { home: dirname(this.paths.dir), profile: this.paths.profile });
  }

  async persistSnapshot() {
    if (this.#preparedAccountId) {
      await persistBalanceSnapshot(this.paths, this.#preparedAccountId, this.#cache);
    }
  }

  async close() {
    await this.persistSnapshot();

    if (this.#sdk) {
      await this.#sdk.stop();
      this.#sdk = undefined;
    }
  }
}

function requireWalletProfile(profile: ProfileManifest) {
  if (!hasWallet(profile)) {
    throw new HeadlessError('wallet_missing', 'This profile has no wallet yet. Create one with `create_wallet`.');
  }

  return profile;
}
