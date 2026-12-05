import type { HeadlessRuntime, WalletProfile } from '../runtime/runtime';
import { defineCommand } from './types';

import { APP_VERSION } from '../../config';
import { getChainTitle } from '../../util/chain';
import { ENCLAVE_UNREADABLE_MESSAGE } from '../enclave/enclaveHost';
import { reconcileOperations } from '../operations/execute';
import { createLedgerStore } from '../operations/ledger';
import { hasLegacyWallets } from '../runtime/paths';
import { hasWallet } from '../runtime/profile';
import { createWallet, markBackedUp, revealMnemonic } from '../runtime/wallet';
import { SECRET_BACKEND_CAVEATS } from '../secrets';

const BACKUP_INSTRUCTIONS = 'Write these words down in order and keep them offline. Anyone who has them controls '
  + 'the wallet. Press Enter when you are done; the words will be cleared from the screen.';

export const statusCommand = defineCommand({
  name: 'status',
  cliPath: ['status'],
  title: 'Wallet status',
  description: 'Shows whether this profile has a wallet, its network, where the wallet secret is kept and any '
    + 'warnings. Call it first in a session.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run({ runtime }) {
    const profile = await runtime.readProfile();
    const warnings: string[] = [];

    if (await hasLegacyWallets(runtime.paths)) {
      warnings.push(
        `The earlier My Wallet plugin (4.9.4 or older) left wallets in ${runtime.paths.legacyWalletsDir}. This version `
        + 'does not use them, and any funds in them are still there. Tell the user, who can move them as the plugin\'s '
        + 'README describes under "Coming from the earlier My Wallet plugin". Never delete that folder.',
      );
    }

    if (!hasWallet(profile)) {
      return {
        version: APP_VERSION,
        profile: runtime.paths.profile,
        hasWallet: false,
        warnings,
      };
    }

    const isSecretAvailable = await runtime.isWalletSecretAvailable(profile);
    const isWalletFileReadable = await runtime.isWalletFileReadable();
    await reconcileOperations(runtime);
    const { drafts = {} } = await createLedgerStore(runtime.paths).read();
    const operations = Object.values(drafts);
    const awaitingApprovalCount = operations.filter((draft) => draft.status === 'awaiting_approval').length;
    const indeterminateCount = operations.filter((draft) => draft.status === 'indeterminate').length;
    if (indeterminateCount) {
      warnings.push(
        `${indeterminateCount} transfer(s) have an unknown outcome. Do not send them again; the owner must `
        + 'check the chain and resolve them (`list_operations` shows how).',
      );
    }
    if (!isWalletFileReadable) {
      warnings.push(ENCLAVE_UNREADABLE_MESSAGE);
    }
    if (!isSecretAvailable) {
      warnings.push(
        'The wallet secret cannot be found where it was stored, so the wallet cannot be unlocked or backed up. '
        + 'The recovery phrase, if backed up, is the only way to reach the funds.',
      );
    }
    if (!profile.backedUpAt) {
      warnings.push(
        'The recovery phrase has not been backed up. The owner should run '
        + `\`${runtime.formatOwnerCommand('backup')}\` in a terminal.`,
      );
    }
    if (profile.secretBackend === 'file' || profile.secretBackend === 'env') {
      warnings.push(SECRET_BACKEND_CAVEATS[profile.secretBackend]);
    }

    return {
      version: APP_VERSION,
      profile: runtime.paths.profile,
      hasWallet: true,
      network: profile.network,
      accountId: profile.accountId,
      secretBackend: profile.secretBackend,
      secretBackendNote: SECRET_BACKEND_CAVEATS[profile.secretBackend],
      isSecretAvailable,
      isWalletFileReadable,
      isBackedUp: Boolean(profile.backedUpAt),
      operationsAwaitingApproval: awaitingApprovalCount,
      warnings,
    };
  },
});

export const createWalletCommand = defineCommand({
  name: 'create_wallet',
  cliPath: ['create'],
  title: 'Create the agent wallet',
  description: 'Creates this profile\'s wallet from a new recovery phrase, with an address on every supported chain. '
    + 'Fails if the profile already has a wallet. The recovery phrase is never returned: only the owner can see it, '
    + 'by running the owner command `backup` in a terminal. The wallet starts empty; the owner funds it.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {
    network: {
      type: 'string',
      enum: ['mainnet', 'testnet'] as const,
      maxLength: 8,
      description: 'The network; mainnet unless the owner asked for testnet',
    },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  async run({ runtime }, { network = 'mainnet' }) {
    const accountId = await createWallet(runtime, network);
    const wallet = await runtime.requireWallet();

    return {
      accountId,
      network,
      addresses: await readTitledAddresses(runtime, wallet),
      nextSteps: 'The owner should back up the recovery phrase with '
        + `\`${runtime.formatOwnerCommand('backup')}\` in a terminal before funding the wallet.`,
    };
  },
});

export const backupCommand = defineCommand({
  name: 'backup',
  cliPath: ['backup'],
  title: 'Back up the recovery phrase',
  description: 'Shows the recovery phrase on this terminal. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {},
  async prepare({ runtime }, input) {
    await runtime.assertWalletSecretAvailable(await runtime.requireWallet());

    return input;
  },
  describeOwnerAction: () => 'Show the recovery phrase of this wallet on this screen',
  async run({ runtime, ownerProof, ownerTerminal }) {
    const wallet = await runtime.requireWallet();
    const words = await revealMnemonic(runtime, wallet, ownerProof);
    const numberedWords = words.map((word, index) => `${String(index + 1).padStart(2, ' ')}. ${word}`).join('\n');

    await ownerTerminal.showPrivately(`${numberedWords}\n\n${BACKUP_INSTRUCTIONS}`);
    await markBackedUp(runtime);

    return { isBackedUp: true };
  },
});

export const getAddressesCommand = defineCommand({
  name: 'get_addresses',
  cliPath: ['addresses'],
  title: 'Wallet addresses',
  description: 'Lists the wallet\'s receiving address on each chain. To receive funds, share the address for the '
    + 'chain the sender uses: an address on one chain cannot receive assets sent on another.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {
    chain: { type: 'chain', description: 'Only this chain' },
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run({ runtime }, { chain }) {
    const wallet = await runtime.requireWallet();
    const addresses = await readTitledAddresses(runtime, wallet);

    return {
      network: wallet.network,
      addresses: chain ? addresses.filter((address) => address.chain === chain) : addresses,
    };
  },
});

async function readTitledAddresses(runtime: HeadlessRuntime, wallet: WalletProfile) {
  return (await runtime.readAddresses(wallet)).map(({ chain, address }) => ({
    chain,
    title: getChainTitle(chain),
    address,
  }));
}
