import type { FetchDemand } from '../../../../util/fetchDemand';
import type { ApiNetwork, ApiWalletInfo } from '../../../types';
import type { ApiTonWalletVersion } from '../types';
import type { AccountState, AddressBook, MetadataMap, WalletState, WalletVersion } from './types';

import { TONCENTER_EXTRA_ACTION_TYPE } from '../../../../config';
import { buildTxId } from '../../../../util/activities';
import { fetchJson, type FetchOptions } from '../../../../util/fetch';
import { buildCollectionByKey, split } from '../../../../util/iteratees';
import { toRawAddress } from '../util/tonCore';
import { getEnvironment } from '../../../environment';
import { NETWORK_CONFIG } from '../constants';

type TonWalletInfo = ApiWalletInfo & { hasPublishedReserveKeys?: boolean };

const ADDRESS_BOOK_CHUNK_SIZE = 128;
const VERSION_MAP: Record<WalletVersion, ApiTonWalletVersion> = {
  'wallet v1 r1': 'simpleR1',
  'wallet v1 r2': 'simpleR2',
  'wallet v1 r3': 'simpleR3',
  'wallet v2 r1': 'v2R1',
  'wallet v2 r2': 'v2R2',
  'wallet v3 r1': 'v3R1',
  'wallet v3 r2': 'v3R2',
  // 'wallet v4 r1': '', // Not used in production, wrapper is missing
  'wallet v4 r2': 'v4R2',
  // 'wallet v5 beta': '', // Not used in production, wrapper is missing
  'wallet v5 r1': 'W5',
};

export async function fetchAddressBook(
  network: ApiNetwork,
  addresses: string[],
  signal?: AbortSignal,
): Promise<AddressBook> {
  const chunks = split(addresses, ADDRESS_BOOK_CHUNK_SIZE);

  const results = await Promise.all(chunks.map((chunk) => {
    return callToncenterV3(network, '/addressBook', {
      address: chunk,
    }, signal);
  }));

  return results.reduce((acc, value) => {
    return Object.assign(acc, value);
  }, {} as AddressBook);
}

export async function fixAddressFormat(network: ApiNetwork, address: string, demand?: FetchDemand): Promise<string> {
  const result: { address_book: Record<string, string> } = await callToncenterV3(
    network, '/addressBook', { address }, undefined, demand,
  );
  return result.address_book[address];
}

/**
 * The output dictionary is indexed by the input addresses.
 * Every input address is guaranteed to be a key of the dictionary.
 */
export async function getWalletInfos(
  network: ApiNetwork,
  addresses: string[],
  signal?: AbortSignal,
  demand?: FetchDemand,
): Promise<Record<string, TonWalletInfo>> {
  const { wallets: states, address_book: addressBook } = await callToncenterV3<{
    address_book: AddressBook;
    wallets: WalletState[];
  }>(network, '/walletStates', { address: addresses.join(',') }, signal, demand);

  const walletInfoByRawAddress = Object.fromEntries(states.map((state) => [
    state.address.toLowerCase(),
    buildWalletInfo(state, addressBook),
  ]));

  return Object.fromEntries(addresses.map((inputAddress) => {
    const rawAddress = toRawAddress(inputAddress).toLowerCase();
    return [
      inputAddress,
      walletInfoByRawAddress[rawAddress] ?? {
        address: inputAddress,
        balance: 0n,
        isInitialized: false,
        seqno: 0,
      } satisfies ApiWalletInfo,
    ];
  }));
}

function buildWalletInfo(state: WalletState, addressBook: AddressBook): TonWalletInfo {
  return {
    address: addressBook[state.address].user_friendly,
    version: 'wallet_type' in state ? VERSION_MAP[state.wallet_type] : undefined,
    balance: BigInt(state.balance),
    isInitialized: state.status === 'active',
    hasPublishedReserveKeys: typeof state.pq_keys_published === 'boolean' ? state.pq_keys_published : undefined,
    isSignatureAllowed: 'is_signature_allowed' in state ? state.is_signature_allowed : undefined,
    seqno: 'seqno' in state ? state.seqno : 0,
    lastTxId: state.last_transaction_hash ? buildTxId(state.last_transaction_hash) : undefined,
    domain: addressBook[state.address].domain ?? undefined,
    interface: addressBook[state.address].interfaces
      ? addressBook[state.address]?.interfaces?.[0] ?? undefined
      : undefined,
  };
}

export async function getAccountStates(network: ApiNetwork, addresses: string[], signal?: AbortSignal) {
  const { accounts: states } = await callToncenterV3<{
    addressBook: AddressBook;
    accounts: AccountState[];
  }>(network, '/accountStates', { address: addresses.join(',') }, signal);

  const addressByRaw = Object.fromEntries(addresses.map((address) => [toRawAddress(address), address]));
  for (const state of states) {
    state.address = addressByRaw[state.address.toLowerCase()];
  }
  return buildCollectionByKey(states, 'address');
}

/**
 * Here the keys are lowercase raw addresses, the form `toRawAddress` returns via `Address.toRawString()`. Toncenter
 * itself returns them in upper case, in this response and in the metadata bundled into the other ones. The keys are
 * normalized because the caller looks the metadata up by an address of its own, rather than by a key taken from the
 * response.
 */
export async function fetchMetadata(network: ApiNetwork, addresses: string[]): Promise<MetadataMap> {
  const metadata = await callToncenterV3<MetadataMap>(network, '/metadata', { address: addresses.join(',') });
  return Object.fromEntries(
    Object.entries(metadata).map(([rawAddress, data]) => [rawAddress.toLowerCase(), data]),
  );
}

export function callToncenterV3<T = any>(
  network: ApiNetwork,
  path: string,
  data?: AnyLiteral,
  signal?: AbortSignal,
  demand?: FetchDemand,
  retryPolicy?: Pick<FetchOptions, 'retries' | 'timeouts'>,
) {
  const url = `${NETWORK_CONFIG[network].toncenterUrl}/api/v3${path}`;

  // Keep the WebView HTTP cache from storing or replaying toncenter responses.
  // The unique `_` changes the cache key (reliable, as the `cache` directive is
  // honored inconsistently); `no-store` also prevents storing. toncenter
  // ignores unknown query params.
  return fetchJson(url, { ...data, _: Date.now() }, {
    headers: getToncenterHeaders(network),
    cache: 'no-store',
    signal,
  }, { ...retryPolicy, demand }) as Promise<T>;
}

export function getToncenterHeaders(network: ApiNetwork) {
  const { apiHeaders, byNetwork } = getEnvironment();
  const apiKey = byNetwork[network].toncenterKey;

  return {
    ...apiHeaders,
    ...(apiKey && { 'X-Api-Key': apiKey }),
    'X-Actions-Version': TONCENTER_EXTRA_ACTION_TYPE,
  };
}
