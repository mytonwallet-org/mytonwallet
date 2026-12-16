import { Address, Dictionary } from '@ton/core';
import { beginCell, Cell, storeStateInit } from '@ton/core';
import type { WalletContractV5R1 } from '@ton/ton/dist/wallets/WalletContractV5R1';

import type { FetchDemand } from '../../../util/fetchDemand';
import type {
  ApiBalanceByTokenId } from '../../types';
import type { ApiTonPlugin } from '../../types/misc';
import type { ApiTonWalletVersion, ContractInfo } from './types';
import type { TonWallet } from './util/tonCore';
import {
  type ApiAnyDisplayError,
  type ApiNetwork,
  type ApiTonWallet,
  type ApiWalletInfo,
  type ApiWalletWithVersionInfo,
} from '../../types';

import { DEFAULT_WALLET_VERSION, TONCOIN } from '../../../config';
import { raceWithAbortSignal } from '../../../util/abortSignal';
import { parseAccountId } from '../../../util/account';
import { extractKey, findLast } from '../../../util/iteratees';
import withCacheAsync, { withFetchDemandCacheAsync } from '../../../util/withCacheAsync';
import { findKnownContract } from './util/knownContracts';
import {
  getTonClient, toBase64Address, toRawAddress, walletClassMap,
} from './util/tonCore';
import {
  getTelegramWalletSubwalletId as getTelegramWalletDefaultSubwalletId,
  TELEGRAM_WALLET_TRAMPOLINE_CODE_HASH,
  TelegramWallet,
} from './contracts/TelegramWallet';
import { fetchStoredWallet } from '../../common/accounts';
import { base64ToBytes, hexToBytes, sha256 } from '../../common/utils';
import {
  ALL_WALLET_VERSIONS,
  ContractType,
  NETWORK_CONFIG,
  WORKCHAIN,
} from './constants';
import { loadTokenBalances } from './tokens';
import { fetchJettonWallets } from './tokens';
import { getWalletInfos } from './toncenter';

// The cached wrappers take no `AbortSignal`: `withCacheAsync` keys the cache on the arguments, and every signal
// stringifies to the same key, so a cached call cannot honour one. Pass a signal to the `fetch` functions instead.
//
// `'truthy'` deliberately, with no TTL behind the negative half: an address becomes initialized
// by its first outgoing transaction, and the transfer path reads this to decide how to build one.
// A remembered "not initialized" would survive the very deploy it is asked about.
export const isAddressInitialized = withFetchDemandCacheAsync(
  (demand, network: ApiNetwork, walletOrAddress: TonWallet | string) => {
    return fetchIsAddressInitialized(network, walletOrAddress, undefined, demand);
  },
  'truthy',
);

export async function fetchIsAddressInitialized(
  network: ApiNetwork, walletOrAddress: TonWallet | string, signal?: AbortSignal, demand?: FetchDemand,
) {
  return (await getWalletInfo(network, walletOrAddress, signal, demand)).isInitialized;
}

export const isActiveNonWalletContract = withCacheAsync(
  (network: ApiNetwork, address: string) => fetchIsActiveNonWalletContract(network, address),
  (value) => value !== undefined,
);

/**
 * Whether the address holds a contract that is not somebody's wallet. Unlike the wallet type reported by the indexer,
 * this covers every wallet listed in `KnownContracts`, including the ones the app has no implementation for.
 * Undefined for an address that holds nothing, so that the answer is not cached before a contract appears there.
 */
export async function fetchIsActiveNonWalletContract(network: ApiNetwork, address: string, signal?: AbortSignal) {
  const { isInitialized, isWallet } = await getContractInfo(network, address, signal);
  return isInitialized ? !isWallet : undefined;
}

export function publicKeyToAddress(
  network: ApiNetwork,
  publicKey: Uint8Array,
  walletVersion: ApiTonWalletVersion,
  isTestnetSubwalletId?: boolean,
) {
  const wallet = buildWallet(publicKey, walletVersion, isTestnetSubwalletId);
  return toBase64Address(wallet.address, false, network);
}

/**
 * Some TON wallet contracts encode the target network in their wallet/subwallet id, so one key gives different
 * addresses on mainnet and testnet. This picks the one a wallet being created now needs; other versions ignore the
 * network, hence `undefined`.
 */
export function getIsTestnetSubwalletId(network: ApiNetwork, version: ApiTonWalletVersion) {
  return (version === 'W5' || version === 'telegram') && network === 'testnet' ? true : undefined;
}

export function buildWallet(
  publicKey: Uint8Array | string,
  walletVersion: ApiTonWalletVersion,
  isTestnetSubwalletId?: boolean,
): TonWallet {
  if (typeof publicKey === 'string') {
    publicKey = hexToBytes(publicKey);
  }

  if (walletVersion === 'telegram') {
    return TelegramWallet.create({
      publicKey: Buffer.from(publicKey),
      workchain: WORKCHAIN,
      subwalletId: getTelegramWalletDefaultSubwalletId(isTestnetSubwalletId),
    });
  }

  const WalletClass = walletClassMap[walletVersion];
  if (!WalletClass) {
    throw new Error(`Unsupported wallet contract version "${walletVersion}"`);
  }

  if (walletVersion === 'W5') {
    return (WalletClass as typeof WalletContractV5R1).create({
      publicKey: Buffer.from(publicKey),
      workchain: WORKCHAIN,
      walletId: {
        networkGlobalId: NETWORK_CONFIG[isTestnetSubwalletId ? 'testnet' : 'mainnet'].chainId,
      },
    });
  }

  return WalletClass.create({
    publicKey: Buffer.from(publicKey),
    workchain: WORKCHAIN,
  });
}

export async function getWalletInfo(
  network: ApiNetwork,
  walletOrAddress: TonWallet | string,
  signal?: AbortSignal,
  demand?: FetchDemand,
): Promise<ApiWalletInfo> {
  const address = typeof walletOrAddress === 'string'
    ? walletOrAddress
    : toBase64Address(walletOrAddress.address, undefined, network);

  return (await getWalletInfos(network, [address], signal, demand))[address];
}

export async function fetchBalances(
  network: ApiNetwork,
  address: string,
  sendUpdateTokens: NoneToVoidFunction,
  options?: { signal?: AbortSignal },
): Promise<ApiBalanceByTokenId> {
  const { signal } = options ?? {};
  const [{ balance: tonBalance }, tokenBalances] = await Promise.all([
    getWalletInfo(network, address, signal),
    loadTokenBalances(network, address, sendUpdateTokens, signal),
  ]);

  return {
    [TONCOIN.tokenId]: tonBalance,
    ...tokenBalances,
  };
}

export async function getContractInfo(
  network: ApiNetwork,
  address: string,
  signal?: AbortSignal,
  demand?: FetchDemand,
): Promise<{
    isInitialized: boolean;
    isSwapAllowed?: boolean;
    isWallet?: boolean;
    contractInfo?: ContractInfo;
    codeHash?: string;
    codeHashOld?: string;
  }> {
  const data = await raceWithAbortSignal(() => getTonClient(network, demand).getAddressInfo(address), signal);

  const { code, state } = data;

  // For inactive addresses, `code` is an empty string, and hashing that yields the digest of nothing: a value that
  // looks like a fingerprint of code where there is no code. Cell.fromBase64 throws on an empty string as well.
  const codeHashOld = code && Buffer.from(await sha256(base64ToBytes(code))).toString('hex');
  const codeHash = code && Cell.fromBase64(code).hash().toString('hex');

  const contractInfo = findKnownContract(codeHash, codeHashOld);

  const isInitialized = state === 'active';
  const isWallet = state === 'active' ? contractInfo?.type === ContractType.Wallet : undefined;
  const isSwapAllowed = contractInfo?.isSwapAllowed;

  return {
    isInitialized,
    isWallet,
    isSwapAllowed,
    contractInfo,
    codeHash,
    codeHashOld,
  };
}

export async function getWalletBalance(
  network: ApiNetwork,
  walletOrAddress: TonWallet | string,
  signal?: AbortSignal,
): Promise<bigint> {
  return (await getWalletInfo(network, walletOrAddress, signal)).balance;
}

export async function getWalletSeqno(network: ApiNetwork, walletOrAddress: TonWallet | string): Promise<number> {
  const { seqno } = await getWalletInfo(network, walletOrAddress);
  return seqno || 0;
}

type BestWalletVersion = {
  wallet: TonWallet;
  version: ApiTonWalletVersion;
  balance: bigint;
  isInitialized?: boolean;
  lastTxId?: string;
  withJettonBalances?: boolean;
};

export async function pickBestWalletVersion(
  network: ApiNetwork,
  publicKey: Uint8Array,
  shouldSkipDiscovery?: boolean,
): Promise<BestWalletVersion> {
  if (shouldSkipDiscovery) {
    return {
      wallet: buildWallet(
        publicKey,
        DEFAULT_WALLET_VERSION,
        getIsTestnetSubwalletId(network, DEFAULT_WALLET_VERSION),
      ),
      version: DEFAULT_WALLET_VERSION,
      balance: 0n,
    };
  }

  const allWallets = await getWalletVersionInfos(network, publicKey);
  const defaultWallets = allWallets.filter(({ version }) => version === DEFAULT_WALLET_VERSION);
  const defaultWallet = defaultWallets.find(
    ({ isTestnetSubwalletId }) => isTestnetSubwalletId,
  ) ?? defaultWallets[0];

  if (defaultWallet.lastTxId) {
    return defaultWallet;
  }

  const withBiggestBalance = allWallets.reduce<typeof allWallets[0] | undefined>((best, current) => {
    return current.balance > (best?.balance ?? 0n) ? current : best;
  }, undefined);

  if (withBiggestBalance) {
    return withBiggestBalance;
  }

  const withLastTx = findLast(allWallets, ({ lastTxId }) => !!lastTxId);

  if (withLastTx) {
    return withLastTx;
  }

  // Workaround for NOT holders who do not have transactions
  const v4Wallet = allWallets.find(({ version }) => version === 'v4R2')!;
  const { jettonWallets: v4JettonBalances = [] } = await fetchJettonWallets(network, v4Wallet.address, 1);
  if (v4JettonBalances.length > 0) {
    return { ...v4Wallet, withJettonBalances: true };
  }

  return defaultWallet;
}

export async function pickBestWallet(
  network: ApiNetwork,
  variants: { publicKey: Uint8Array; derivation?: { path: string; index: number } }[],
): Promise<BestWalletVersion & { derivation?: { path: string; index: number } }> {
  const bestWalletsByKey: (
    BestWalletVersion & { derivation?: { path: string; index: number } }
  )[] = await Promise.all(variants.map(async ({ publicKey, derivation }) => {
    const {
      wallet, version, balance, isInitialized, lastTxId, withJettonBalances,
    } = await pickBestWalletVersion(network, publicKey);

    return {
      wallet,
      version,
      balance,
      isInitialized,
      lastTxId,
      withJettonBalances,
      derivation,
    };
  }));

  // Handle TON-only wallet or privateKey import
  if (bestWalletsByKey.length === 1 && !bestWalletsByKey[0].derivation) {
    return bestWalletsByKey[0];
  }

  const withBiggestBalance = bestWalletsByKey.reduce<BestWalletVersion | undefined>((best, current) => {
    return current.balance > (best?.balance ?? 0n) ? current : best;
  }, undefined);

  if (withBiggestBalance) {
    return withBiggestBalance;
  }

  const withLastTx = findLast(bestWalletsByKey, ({ lastTxId }) => !!lastTxId);
  if (withLastTx) {
    return withLastTx;
  }

  const withJettonBalances = findLast(bestWalletsByKey, ({ withJettonBalances }) => !!withJettonBalances);
  if (withJettonBalances) {
    return withJettonBalances;
  }

  return bestWalletsByKey
    .find(({ derivation }) => derivation?.index === 0)
    || bestWalletsByKey[0];
}

export async function getWalletVersionInfos(
  network: ApiNetwork,
  publicKey: Uint8Array,
  versions: ApiTonWalletVersion[] = ALL_WALLET_VERSIONS,
): Promise<(ApiWalletWithVersionInfo & { wallet: TonWallet })[]> {
  const items = getWalletVersions(network, publicKey, versions);
  const walletInfos = await getWalletInfos(network, extractKey(items, 'address'));

  return resolveWalletVersionInfos(network, publicKey, items, walletInfos);
}

/**
 * Joins the wallets a key has under some versions with what the chain knows about each, by address. The address of
 * the Telegram Wallet version is left out unless such a wallet of this key lives at it.
 */
export async function resolveWalletVersionInfos(
  network: ApiNetwork,
  publicKey: Uint8Array,
  items: ApiTonWalletVersionInfo[],
  walletInfos: Record<string, ApiWalletInfo>,
): Promise<(ApiWalletWithVersionInfo & { wallet: TonWallet })[]> {
  const result = await Promise.all(items.map(async (item) => {
    const walletInfo = {
      ...walletInfos[item.address],
      ...item,
    };

    if (item.version !== 'telegram') {
      return walletInfo;
    }

    const telegramInfo = await getTelegramWalletInfo(
      network,
      item.address,
      publicKey,
      item.isTestnetSubwalletId,
      walletInfo,
    );
    if (!telegramInfo.isTelegramWallet || telegramInfo.isPublicKeyMismatch) {
      return undefined;
    }

    return walletInfo;
  }));

  return result.filter(Boolean);
}

export type ApiTonWalletVersionInfo = {
  wallet: TonWallet;
  address: string;
  version: ApiTonWalletVersion;
  isTestnetSubwalletId?: boolean;
};

export function getWalletVersions(
  network: ApiNetwork,
  publicKey: Uint8Array,
  versions: ApiTonWalletVersion[] = ALL_WALLET_VERSIONS,
): ApiTonWalletVersionInfo[] {
  return versions.flatMap((version): ApiTonWalletVersionInfo | ApiTonWalletVersionInfo[] => {
    if (version === 'W5' && network === 'testnet') {
      // Support wallets with both `subwallet_id` values for testnet to keep backwards compatibility
      const testnetWallet = buildWallet(publicKey, version, true);
      const testnetAddress = toBase64Address(testnetWallet.address, false, 'testnet');

      const mainnetWallet = buildWallet(publicKey, version, false);
      const mainnetAddress = toBase64Address(mainnetWallet.address, false, 'testnet');

      return [{
        wallet: testnetWallet,
        address: testnetAddress,
        version,
        isTestnetSubwalletId: true,
      }, {
        wallet: mainnetWallet,
        address: mainnetAddress,
        version,
        isTestnetSubwalletId: false,
      }];
    }

    const isTestnetSubwalletId = getIsTestnetSubwalletId(network, version);
    const wallet = buildWallet(publicKey, version, isTestnetSubwalletId);
    const address = toBase64Address(wallet.address, false, network);

    return {
      wallet,
      address,
      version,
      isTestnetSubwalletId,
    };
  });
}

/**
 * The wallets a key has under `versions`, other than `except`, that are active or have sent or received anything.
 * A wallet that sent its whole balance away with the destroy flag is no longer active but keeps its history.
 */
export async function getWalletVersionsWithHistory(
  network: ApiNetwork,
  publicKey: Uint8Array,
  versions: ApiTonWalletVersion[],
  except: string,
  signal?: AbortSignal,
) {
  const excluded = Address.parse(except);
  const addresses = getWalletVersions(network, publicKey, versions)
    .map(({ address }) => address)
    .filter((address) => !Address.parse(address).equals(excluded));
  if (!addresses.length) return [];

  const infos = await raceWithAbortSignal(getWalletInfos(network, addresses, signal), signal);
  return addresses.filter((address) => infos[address].isInitialized || infos[address].lastTxId);
}

export function getWalletStateInit(storedWallet: ApiTonWallet) {
  const wallet = getTonWallet(storedWallet);

  return beginCell()
    .storeWritable(storeStateInit(wallet.init))
    .endCell();
}

export function pickWalletByAddress(network: ApiNetwork, publicKey: Uint8Array, address: string) {
  address = toBase64Address(address, false, network);

  const allWallets = getWalletVersions(network, publicKey);

  return allWallets.find((w) => w.address === address)!;
}

/**
 * Check if the wallet is with testnet-sensitive wallet/subwallet ID.
 * @returns `undefined` if the wallet is not network-sensitive,
 * `true` if the wallet is with testnet subwallet ID, `false` otherwise
 */
function checkIsTestnetSubwalletId(
  publicKey: Uint8Array,
  version: ApiTonWalletVersion,
  address: string,
): boolean | undefined {
  if (version !== 'W5' && version !== 'telegram') {
    return undefined;
  }

  const testnetSubwalletAddress = publicKeyToAddress('testnet', publicKey, version, true);

  return address === testnetSubwalletAddress;
}

export function getTonWallet(tonWallet: ApiTonWallet) {
  const { publicKey, version, address } = tonWallet;
  if (!publicKey) {
    throw new Error('Public key is missing');
  }
  if (!version) {
    throw new Error('Wallet version is missing');
  }

  // For W5 and Telegram wallets, determine the correct subwallet ID by comparing addresses
  if (version === 'W5' || version === 'telegram') {
    const isTestnetSubwalletId = checkIsTestnetSubwalletId(hexToBytes(publicKey), version, address);
    return buildWallet(publicKey, version, isTestnetSubwalletId);
  }

  return buildWallet(publicKey, version);
}

async function getTelegramWalletPublicKey(network: ApiNetwork, address: string) {
  const { stack, exit_code } = await getTonClient(network).runMethodWithError(Address.parse(address), 'get_public_key');
  if (exit_code !== 0) return undefined;

  return hexToBytes(stack.readBigNumber().toString(16).padStart(64, '0'));
}

async function getTelegramWalletSubwalletId(network: ApiNetwork, address: string) {
  const { stack, exit_code } = await getTonClient(network).runMethodWithError(
    Address.parse(address),
    'get_subwallet_id',
  );
  if (exit_code !== 0) return undefined;

  return Number(stack.readBigNumber());
}

export async function getTelegramWalletInfo(
  network: ApiNetwork,
  address: string,
  expectedPublicKey?: Uint8Array,
  isTestnetSubwalletId?: boolean,
  walletInfo?: Pick<ApiWalletInfo, 'balance' | 'lastTxId'>,
) {
  const { codeHash, isInitialized } = await getContractInfo(network, address);

  const expectedSubwalletId = getTelegramWalletDefaultSubwalletId(isTestnetSubwalletId);

  if (!isInitialized) {
    const resolvedWalletInfo = walletInfo ?? await getWalletInfo(network, address);
    const expectedAddress = expectedPublicKey
      ? publicKeyToAddress(network, expectedPublicKey, 'telegram', isTestnetSubwalletId)
      : undefined;
    const hasOnChainPresence = resolvedWalletInfo.balance > 0n || !!resolvedWalletInfo.lastTxId;
    const isExpectedTelegramAddress = !!expectedAddress && toRawAddress(expectedAddress) === toRawAddress(address);
    const isTelegramWallet = hasOnChainPresence && isExpectedTelegramAddress;

    return {
      isTelegramWallet,
      isInitialized,
      publicKey: isTelegramWallet ? expectedPublicKey : undefined,
      subwalletId: isTelegramWallet ? expectedSubwalletId : undefined,
      isPublicKeyMismatch: false,
    };
  }

  const [publicKey, subwalletId] = await Promise.all([
    getTelegramWalletPublicKey(network, address),
    getTelegramWalletSubwalletId(network, address),
  ]);

  return {
    isTelegramWallet: isInitialized
      && codeHash === TELEGRAM_WALLET_TRAMPOLINE_CODE_HASH
      && subwalletId === expectedSubwalletId
      && !!publicKey,
    isInitialized,
    publicKey,
    subwalletId,
    isPublicKeyMismatch: !!expectedPublicKey
      && !!publicKey
      && !Buffer.from(publicKey).equals(Buffer.from(expectedPublicKey)),
  };
}

export async function getW5WalletExtensionAddresses(
  network: ApiNetwork,
  walletAddress: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const client = getTonClient(network);

  const { stack, exit_code } = await raceWithAbortSignal(
    () => client.runMethodWithError(Address.parse(walletAddress), 'get_extensions'),
    signal,
  );

  if (exit_code !== 0) return [];

  const cell = stack.readCellOpt();
  if (!cell) return [];

  const dict = Dictionary.loadDirect(
    Dictionary.Keys.BigUint(256),
    Dictionary.Values.BigInt(1),
    cell,
  );

  const extensions = dict.keys().map((key) =>
    `0:${key.toString(16).padStart(64, '0')}`,
  );

  return extensions;
}

export async function getV4WalletPluginAddresses(network: ApiNetwork, walletAddress: string): Promise<string[]> {
  const client = getTonClient(network);
  const { stack, exit_code } = await client.runMethodWithError(Address.parse(walletAddress), 'get_plugin_list');

  if (exit_code !== 0) return [];

  const tuple = stack.readTuple();
  const pluginAddresses: string[] = [];

  while (tuple.remaining >= 2) {
    const workchain = Number(tuple.readBigNumber());
    const hash = tuple.readBigNumber();
    const hashHex = hash.toString(16).padStart(64, '0');

    pluginAddresses.push(
      toBase64Address(Address.parse(`${workchain}:${hashHex}`), true, network),
    );
  }

  return pluginAddresses;
}

const PLUGIN_SUPPORTED_VERSIONS = new Set<ApiTonWalletVersion>(['v4R2', 'W5']);

export async function fetchWalletPlugins(
  network: ApiNetwork,
  address: string,
): Promise<ApiTonPlugin[]> {
  const { version } = await getWalletInfo(network, address);

  if (!version || !PLUGIN_SUPPORTED_VERSIONS.has(version)) return [];

  const pluginAddresses = version === 'W5'
    ? await getW5WalletExtensionAddresses(network, address)
    : await getV4WalletPluginAddresses(network, address);

  if (!pluginAddresses.length) return [];

  const infos = await getWalletInfos(network, pluginAddresses);

  return pluginAddresses.map((addr) => {
    const info = infos[addr];

    return {
      address: info?.address ?? addr,
      name: info?.interface || 'Unknown Plugin',
      balance: info?.balance ?? 0n,
      isInitialized: info?.isInitialized ?? false,
    };
  });
}

export async function verifyLedgerWalletAddress(accountId: string): Promise<string | { error: ApiAnyDisplayError }> {
  if (process.env.NO_LEDGER === '1') throw new Error('Ledger is disabled');

  const { network } = parseAccountId(accountId);
  const [wallet, { verifyLedgerTonAddress }] = await Promise.all([
    fetchStoredWallet(accountId, 'ton'),
    import('./ledger'),
  ]);
  return verifyLedgerTonAddress(network, wallet);
}
