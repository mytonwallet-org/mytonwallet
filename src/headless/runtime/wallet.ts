import type { ApiNetwork } from '../../api/types';
import type { OwnerProof } from '../stores/ownerProof';
import type { HeadlessRuntime, WalletProfile } from './runtime';

import {
  duplicateAccountSecret,
  exportAccountSecret,
  importAccountSecret,
  isEnclaveProvisioned,
  provisionEnclave,
  resetEnclave,
  withEnclaveToken,
} from '../enclave/enclaveHost';
import {
  generateSecretRef,
  getNewWalletSecret,
  hasStoredSecret,
  readWalletSecret,
  selectSecretStoreForNewWallet,
} from '../secrets';
import { appendAudit } from '../stores/audit';
import { HeadlessError, logDebugFailure } from './errors';
import { hasWallet } from './profile';
import { openSdkStorage } from './sdk';

/**
 * Creates the profile's wallet from a fresh BIP39 mnemonic, with an address on every supported chain. The mnemonic
 * is sealed in the Enclave under a new wallet secret and never leaves this function: only the owner can see it,
 * through `backup`.
 *
 * Runs under the profile lock, so two processes cannot both create a wallet. A failure undoes only the steps this
 * call completed, and the wallet is recorded only after the secret read back from its store unseals the mnemonic.
 */
export async function createWallet(runtime: HeadlessRuntime, network: ApiNetwork) {
  const { paths } = runtime;

  const accountId = await runtime.profileStore.mutate(async (profile) => {
    if (hasWallet(profile)) {
      throw new HeadlessError('wallet_exists', 'This profile already has a wallet');
    }

    await runtime.ensureEnclave();
    const secretRef = generateSecretRef();
    const secretStore = await selectSecretStoreForNewWallet(paths, secretRef);
    const storedAccounts = await openSdkStorage(paths).getItem('accounts');
    if (
      await isEnclaveProvisioned()
      || (storedAccounts && Object.keys(storedAccounts).length)
      || await hasStoredSecret(secretStore)
    ) {
      throw new HeadlessError(
        'profile_incomplete',
        'This profile holds leftovers of an unfinished wallet. Use a new profile, or remove this one.',
      );
    }

    const walletSecret = getNewWalletSecret(secretStore);
    const sdk = runtime.getSdk();
    const completed = { isSecretWritten: false, isEnclaveProvisioned: false, areAccountsImported: false };

    try {
      await secretStore.write(walletSecret);
      completed.isSecretWritten = true;

      const token = await provisionEnclave(walletSecret);
      completed.isEnclaveProvisioned = true;

      const mnemonic = await sdk.call('generateMnemonic', true);
      const imported = await sdk.call('importMnemonic', [network], mnemonic, true);
      completed.areAccountsImported = true;
      if (!imported || 'error' in imported || !imported.length) {
        throw new HeadlessError('sdk_error', 'The wallet could not be derived');
      }

      const [{ accountId: newAccountId }, ...otherAccounts] = imported;
      const mnemonicString = mnemonic.join(' ');
      await importAccountSecret(newAccountId, mnemonicString, token);
      for (const { accountId: otherAccountId } of otherAccounts) {
        await duplicateAccountSecret(newAccountId, otherAccountId);
      }

      // The wallet counts as created only once the secret its store holds unseals the mnemonic
      const storedSecret = await readWalletSecret(secretStore);
      const storedMnemonic = await withEnclaveToken(
        storedSecret,
        1,
        (verifyToken) => exportAccountSecret(newAccountId, verifyToken),
      );
      if (storedMnemonic !== mnemonicString) {
        throw new HeadlessError('internal', 'The wallet secret could not be verified');
      }

      Object.assign(profile, {
        schemaVersion: 1,
        network,
        accountId: newAccountId,
        secretBackend: secretStore.kind,
        secretRef,
        createdAt: Date.now(),
      });

      return newAccountId;
    } catch (err) {
      // What another process, or an earlier attempt, left in place is not this call's to remove
      await Promise.allSettled([
        completed.areAccountsImported && sdk.call('resetAccounts'),
        completed.isEnclaveProvisioned && resetEnclave(),
        completed.isSecretWritten && secretStore.remove(),
      ]);

      throw err;
    }
  });

  await appendAudit(paths, { event: 'walletCreated', accountId, network }).catch((err: unknown) => {
    logDebugFailure('The wallet creation could not be audited', err);
  });

  return accountId;
}

/** The mnemonic, for the owner to write down. Only the owner-only `backup` command may call this. */
export async function revealMnemonic(runtime: HeadlessRuntime, wallet: WalletProfile, proof: OwnerProof) {
  const walletSecret = await runtime.readWalletSecret(wallet);
  const mnemonic = await withEnclaveToken(
    walletSecret,
    1,
    (token) => exportAccountSecret(wallet.accountId, token),
  );

  await appendAudit(runtime.paths, { event: 'mnemonicRevealed', accountId: wallet.accountId, via: proof.via });

  return mnemonic.split(' ');
}

export async function markBackedUp(runtime: HeadlessRuntime) {
  await runtime.profileStore.mutate((profile) => {
    profile.backedUpAt = Date.now();
  });
}
