import type {
  ApiActivity,
  ApiBalanceByTokenId,
  ApiChain,
  ApiFetchActivitySliceOptions,
  ApiNetwork,
  ApiNft,
  ApiNftCollection,
  OnApiUpdate,
} from '../types';
import type { TransportActivitySliceResult, TransportNftSliceResult } from './types';

import { isBackendTransportEnabled, isTransportServingChain } from './config';
import { raceWithAbortSignal } from '../../util/abortSignal';
import { parseAccountId } from '../../util/account';
import { getActivityChains } from '../../util/activities';
import { getIsSupportedChain } from '../../util/chain';
import chains from '../chains';
import { updateActivityMetadata } from '../common/helpers';
import { getNftPageLimit } from './polling';
import { applyActivitySidecars, ingestOffCatalogTokens, readPastEmptyActivityPages } from './sidecar';

import { getBackendTransportSdk } from './BackendTransportSdk';

type ActivitySliceChainSdkFetcher = (
  options: ApiFetchActivitySliceOptions,
) => Promise<TransportActivitySliceResult>;

type ActivityDetailsChainSdkFetcher = (
  accountId: string,
  activity: ApiActivity,
  signal?: AbortSignal,
) => Promise<ApiActivity>;

/**
 * Dual-path read helpers. Flag off keeps the existing ChainSdk call sites; flag on routes to transport, for the chains
 * the transport serves on the network (`isTransportServingChain`).
 * Callers pass the legacy implementation so methods keep their merge/trim logic when the transport does not serve.
 */

/** `chains` are those the slice covers: the chain of its token, or every chain of the account */
export async function fetchActivitySliceViaDataSource(
  options: ApiFetchActivitySliceOptions,
  sliceChains: readonly ApiChain[],
  fetchFromChainSdk: ActivitySliceChainSdkFetcher,
  onUpdate?: OnApiUpdate,
): Promise<Pick<TransportActivitySliceResult, 'activities' | 'hasMore'>> {
  const { network } = parseAccountId(options.accountId);
  if (!sliceChains.every((chain) => isTransportServingChain(chain, network))) {
    return fetchFromChainSdk(options);
  }

  // A socket request cannot be cancelled, so the caller stops waiting for it instead
  const { signal, ...params } = options;
  const sdk = getBackendTransportSdk(network);
  const slice = await readPastEmptyActivityPages(
    await raceWithAbortSignal(sdk.fetchActivitySlice(params), signal),
    params.toTimestamp,
    (toTimestamp) => raceWithAbortSignal(sdk.fetchActivitySlice({ ...params, toTimestamp }), signal),
  );
  await ingestOffCatalogTokens(slice.tokens, onUpdate);
  return applyActivitySidecars(slice);
}

export async function fetchActivityDetailsViaDataSource(
  accountId: string,
  activity: ApiActivity,
  signal: AbortSignal | undefined,
  fetchFromChainSdk: ActivityDetailsChainSdkFetcher,
): Promise<ApiActivity> {
  const { network } = parseAccountId(accountId);
  // The far side of a swap can be an asset of no chain the wallet has, which nothing of the wallet reads
  const chains = getActivityChains(activity).filter(getIsSupportedChain);
  if (!chains.every((chain) => isTransportServingChain(chain, network))) {
    return fetchFromChainSdk(accountId, activity, signal);
  }

  const details = await raceWithAbortSignal(
    getBackendTransportSdk(network).fetchActivityDetails({ accountId, activity }),
    signal,
  );
  return updateActivityMetadata(details);
}

/**
 * Names the pending activities the app holds that the snapshot of the account's subscription did not carry: a swap or
 * a perps operation older than the first page of the history, which no snapshot and no later push would settle. The
 * backend pushes the current state of the rows it owns among them, and answers with the swaps it has no row of.
 * Without the transport the app polls its swaps itself.
 */
export async function refreshHeldActivitiesViaTransport(accountId: string, activityIds: string[]): Promise<string[]> {
  if (!isBackendTransportEnabled() || !activityIds.length) return [];

  const { network } = parseAccountId(accountId);
  const result = await getBackendTransportSdk(network).refreshHeldActivities({ accountId, activityIds });

  return result?.missingActivityIds ?? [];
}

/**
 * All the NFTs of a collection the wallet of the account holds. The transport lists them a page at a time, and a page
 * continues from the `cursor` of the page before where the backend keeps the listing.
 */
export async function getCollectionNftsViaDataSource(
  accountId: string,
  { address: collectionAddress, chain }: ApiNftCollection,
  fetchFromChainSdk: () => Promise<ApiNft[]>,
): Promise<ApiNft[]> {
  const { network } = parseAccountId(accountId);
  if (!isTransportServingChain(chain, network)) {
    return fetchFromChainSdk();
  }

  const sdk = getBackendTransportSdk(network);
  const limit = getNftPageLimit(chain);
  const nfts: ApiNft[] = [];
  let offset = 0;
  let cursor: string | undefined;

  while (true) {
    const page: TransportNftSliceResult = await sdk.getAccountNfts({
      accountId,
      chain,
      collectionAddress,
      ...(cursor ? { cursor } : { offset, limit }),
    });
    nfts.push(...page.nfts);

    if (!page.hasMore) return nfts;

    offset += limit;
    cursor = page.cursor;
  }
}

export async function getWalletAssetsViaDataSource(
  network: ApiNetwork,
  chain: ApiChain,
  address: string,
  sendUpdateTokens: NoneToVoidFunction,
  options?: { signal?: AbortSignal },
): Promise<ApiBalanceByTokenId> {
  if (!isTransportServingChain(chain, network)) {
    return chains[chain].getWalletAssets(network, address, sendUpdateTokens, options);
  }

  const { balances, tokens } = await getBackendTransportSdk(network).getWalletAssets({
    network,
    chain,
    address,
  });
  // Sidecar replaces chain `collect`/`updateFetchedTokens`; then notify like those paths do.
  await ingestOffCatalogTokens(tokens);
  if (tokens && Object.keys(tokens).length) {
    sendUpdateTokens();
  }
  return balances;
}

export async function getWalletBalanceViaDataSource(
  network: ApiNetwork,
  chain: ApiChain,
  address: string,
): Promise<bigint> {
  if (!isTransportServingChain(chain, network)) {
    return chains[chain].getWalletBalance(network, address);
  }

  return getBackendTransportSdk(network).getWalletBalance({ network, chain, address });
}
