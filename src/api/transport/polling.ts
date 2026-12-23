import type { ApiAccountAny, ApiChain, ApiNft, OnApiUpdate, OnUpdatingStatusChange } from '../types';
import type {
  AccountInitData,
  BackendTransportPushEventMap,
  TransportAccountSubscription,
  TransportActivitySliceResult,
  TransportNftSliceResult,
} from './types';

import { IS_AIR_APP } from '../../config';
import { isBackendTransportEnabled, isTransportServingChain } from './config';
import { parseAccountId } from '../../util/account';
import { getChainConfig, getOrderedAccountChains } from '../../util/chain';
import { split, unique } from '../../util/iteratees';
import { logDebugError } from '../../util/logs';
import { pause } from '../../util/schedulers';
import { getChainByTokenId } from '../../util/tokens';
import { loadTransportNftList, saveTransportNftList } from '../common/nftSync';
import { balanceRefreshRequests } from '../common/polling/balanceRefresh';
import { applyActivitySidecars, ingestOffCatalogTokens, readPastEmptyActivityPages } from './sidecar';

import { getBackendTransportSdk } from './BackendTransportSdk';

const DEFAULT_NFT_BATCH_LIMIT = 500;
/** The pause before a failed NFT load reads the NFTs again; it doubles with every failure up to the maximum */
const NFT_LOAD_RETRY_MIN_DELAY_MS = 5_000;
const NFT_LOAD_RETRY_MAX_DELAY_MS = 60_000;
/** The native apps keep the NFTs of the accounts themselves */
const ARE_NFT_LISTS_KEPT = !IS_AIR_APP;

type NftsChangePush = Extract<BackendTransportPushEventMap['nfts'], { nfts: ApiNft[] }>;

/**
 * The latest NFT load of a chain. While it pages it holds the `nfts` pushes of its chain, which name changes the pages
 * it reads may lack, and learns of the NFTs activities bring, which its pages may lack too.
 */
type NftLoad = {
  isPaging: boolean;
  heldPushes: NftsChangePush[];
  receivedAddresses: Set<string>;
};

type NftLoadByChain = Partial<Record<ApiChain, NftLoad>>;

/**
 * `activeChains` is given for the account the user has open, and holds what its chains ask to send with its
 * subscription: the backend sends the events of the chains only for that account. `onUpdatingStatusChange` hears that
 * the balances and the activities update from the start of each subscribe until its snapshot is applied.
 */
export function setupTransportConnection(
  accountId: string,
  account: ApiAccountAny,
  onUpdate: OnApiUpdate,
  activeChains?: TransportAccountSubscription['chains'],
  onUpdatingStatusChange?: OnUpdatingStatusChange,
): NoneToVoidFunction {
  if (!isBackendTransportEnabled()) {
    return () => {};
  }

  const { network } = parseAccountId(accountId);
  const scope = buildAccountSubscription(accountId, account, activeChains);
  if (!scope.wallets.length) {
    return () => {};
  }

  const subscribedChains = scope.wallets.map(({ chain }) => chain);
  // The wallet reads the history of a chain the transport does not serve itself
  const isAccountServed = getOrderedAccountChains(account.byChain)
    .every((chain) => isTransportServingChain(chain, network));

  let isDestroyed = false;
  let isUpdating = false;
  const nftLoadByChain: NftLoadByChain = {};

  const setIsUpdating = (value: boolean) => {
    if (value === isUpdating) return;

    isUpdating = value;
    onUpdatingStatusChange?.('balance', value);
    onUpdatingStatusChange?.('activities', value);
  };

  // Only the account the user has open gets its NFTs
  if (activeChains && ARE_NFT_LISTS_KEPT) {
    void showKeptNftLists(accountId, subscribedChains, onUpdate, () => isDestroyed, nftLoadByChain);
  }

  const sdk = getBackendTransportSdk(network);
  const subscription = sdk.subscribe(scope, {
    onUpdate,
    onSubscribe: () => setIsUpdating(true),
    onInit: async (initData) => {
      await applyAccountInitData(initData, onUpdate, () => isDestroyed, subscribedChains, isAccountServed);
      if (isDestroyed) return;

      setIsUpdating(false);

      // Not awaited: the SDK holds the pushes back until the snapshot is applied, and the rest of a large NFT
      // collection takes seconds to page
      startAccountNftLoads(initData, onUpdate, () => isDestroyed, nftLoadByChain);
    },
    onBeforeActivitiesPush: (update) => noteNftsReceivedDuringLoads(update, nftLoadByChain),
    onNftsPush: (update) => handleNftsPush(update, onUpdate, () => isDestroyed, nftLoadByChain),
    onDisconnect: () => {
      logDebugError('Backend transport subscription disconnected', accountId);
    },
  });

  // The backend watches the wallets in place of the balance polling, which a flow of the app asks to poll at once
  const stopRefreshRequests = balanceRefreshRequests.addCallback((requestedAccountId, chain) => {
    if (requestedAccountId !== accountId || !scope.wallets.some((wallet) => wallet.chain === chain)) return;

    sdk.refreshWallet({ accountId, chain }).catch((err) => {
      logDebugError('Backend transport refreshWallet', chain, err);
    });
  });

  return () => {
    isDestroyed = true;
    stopRefreshRequests();
    subscription.destroy();
    setIsUpdating(false);
  };
}

function buildAccountSubscription(
  accountId: string,
  account: ApiAccountAny,
  activeChains?: TransportAccountSubscription['chains'],
): TransportAccountSubscription {
  const { network } = parseAccountId(accountId);
  const wallets = getOrderedAccountChains(account.byChain).flatMap((chain) => {
    const wallet = account.byChain[chain];
    if (!wallet?.address || !isTransportServingChain(chain, network)) {
      return [];
    }
    return [{ chain, address: wallet.address }];
  });

  return {
    accountId,
    wallets,
    ...(activeChains && { isActive: true, chains: activeChains }),
  };
}

/**
 * The page of the snapshot is that of the account, unless a chain of the account is not in it: one the wallet reads
 * itself (`isAccountServed`), or one whose activities the snapshot failed to read, which the next snapshot brings. The
 * update then names the chains of the page, and a chain that failed reports as a chain that failed to load does, so
 * that the history of the others does not wait for it, even when no chain is left for the page: the chains the wallet
 * reads itself still have theirs. A chain that failed only its balances or NFTs is in the page.
 */
async function applyAccountInitData(
  initData: AccountInitData,
  onUpdate: OnApiUpdate,
  getIsDestroyed: () => boolean,
  subscribedChains: ApiChain[],
  isAccountServed: boolean,
) {
  const { accountId, balancesByChain, activities } = initData;
  const failedChains = subscribedChains.filter((chain) => initData.failedActivityChains?.includes(chain));
  const pageChains = subscribedChains.filter((chain) => !failedChains.includes(chain));
  const isPageOfAccount = isAccountServed && !failedChains.length;

  for (const chain of Object.keys(balancesByChain) as ApiChain[]) {
    const assets = balancesByChain[chain];
    if (!assets) continue;
    await ingestOffCatalogTokens(assets.tokens, onUpdate);
    if (getIsDestroyed()) return;
    onUpdate({
      type: 'updateBalances',
      accountId,
      chain,
      balances: assets.balances,
    });
  }

  if (pageChains.length) {
    const activitySlice = await readPastEmptySnapshotPage(
      accountId,
      activities ?? { activities: [], hasMore: false },
      isPageOfAccount,
    );
    if (getIsDestroyed()) return;
    await ingestOffCatalogTokens(activitySlice.tokens, onUpdate);
    if (getIsDestroyed()) return;
    const { activities: hydratedActivities, hasMore } = applyActivitySidecars(activitySlice);
    onUpdate({
      type: 'initialAccountActivities',
      accountId,
      activities: hydratedActivities,
      hasMore,
      ...(!isPageOfAccount && { chains: pageChains }),
    });
  }

  for (const chain of failedChains) {
    onUpdate({
      type: 'initialActivities',
      accountId,
      chain,
      mainActivities: [],
      byTokenId: {},
    });
  }
}

/**
 * A snapshot whose page shows nothing although the history has more would leave the history empty, as the app asks
 * for a page after the activities it holds. The pages of the account are read on from where it ran out instead; a page
 * of some chains of the account is not one of them. A failed read leaves the page of the snapshot.
 */
async function readPastEmptySnapshotPage(
  accountId: string,
  page: TransportActivitySliceResult,
  isPageOfAccount: boolean,
) {
  if (!isPageOfAccount) return page;

  const sdk = getBackendTransportSdk(parseAccountId(accountId).network);
  try {
    return await readPastEmptyActivityPages(page, undefined, (toTimestamp) => (
      sdk.fetchActivitySlice({ accountId, toTimestamp })
    ));
  } catch (err) {
    logDebugError('readPastEmptySnapshotPage', accountId, err);
    return page;
  }
}

/**
 * Shows the NFTs of each chain that its last complete load kept, while the backend has not answered yet. They are added
 * to the NFTs the app holds, as a page of a load is, and the load of the chain then prunes those the wallet no longer
 * owns. A chain whose load has started shows its own pages instead.
 */
async function showKeptNftLists(
  accountId: string,
  chains: ApiChain[],
  onUpdate: OnApiUpdate,
  getIsDestroyed: () => boolean,
  loadByChain: NftLoadByChain,
) {
  await Promise.all(chains.filter((chain) => getChainConfig(chain).isNftSupported).map(async (chain) => {
    const nfts = await loadTransportNftList(accountId, chain);
    if (!nfts?.length || getIsDestroyed() || loadByChain[chain]) return;

    for (const batch of split(nfts, getNftPageLimit(chain))) {
      onUpdate({ type: 'updateNfts', accountId, chain, nfts: batch, isFullLoading: true });
    }
  }));
}

/**
 * Starts the NFT load of every chain the snapshot carries a first page for. A snapshot that comes while a chain is
 * still being paged (a re-subscription) starts that chain over, and the earlier paging stops: its final update would
 * prune the NFTs received since it began.
 */
function startAccountNftLoads(
  { accountId, nftsByChain }: AccountInitData,
  onUpdate: OnApiUpdate,
  getIsDestroyed: () => boolean,
  loadByChain: NftLoadByChain,
) {
  for (const chain of Object.keys(nftsByChain) as ApiChain[]) {
    const firstPage = nftsByChain[chain];
    if (!firstPage) continue;

    startChainNftLoad(accountId, chain, firstPage, onUpdate, getIsDestroyed, loadByChain);
  }
}

/**
 * Without `firstPage` the load reads the first page itself. A load that fails reads the NFTs again from the first page
 * after a pause, unless another load has replaced it meanwhile; the pushes it held name changes that read covers.
 */
function startChainNftLoad(
  accountId: string,
  chain: ApiChain,
  firstPage: TransportNftSliceResult | undefined,
  onUpdate: OnApiUpdate,
  getIsDestroyed: () => boolean,
  loadByChain: NftLoadByChain,
  failureCount = 0,
) {
  const load: NftLoad = { isPaging: true, heldPushes: [], receivedAddresses: new Set() };
  loadByChain[chain] = load;
  const isReplaced = () => getIsDestroyed() || loadByChain[chain] !== load;

  void loadAccountNfts(
    accountId,
    chain,
    firstPage,
    onUpdate,
    isReplaced,
    load.receivedAddresses,
  ).then((nfts) => {
    load.isPaging = false;
    if (isReplaced()) return;

    if (nfts) {
      for (const push of load.heldPushes) applyNftsChange(push, onUpdate);
      if (ARE_NFT_LISTS_KEPT && !isReplaced()) {
        void saveTransportNftList(accountId, chain, replayNftChanges(nfts, load.heldPushes));
      }
      return;
    }

    void pause(Math.min(NFT_LOAD_RETRY_MIN_DELAY_MS * 2 ** failureCount, NFT_LOAD_RETRY_MAX_DELAY_MS)).then(() => {
      if (isReplaced()) return;
      startChainNftLoad(accountId, chain, undefined, onUpdate, getIsDestroyed, loadByChain, failureCount + 1);
    });
  });
}

/**
 * An activity that brings an NFT adds it to the NFTs of the wallet as soon as it is applied, and nothing waits for the
 * NFTs to load. While the NFTs of its chain are still being paged, the load learns of the NFT: its pages may have been
 * read before the activity, and the update that ends the load must not prune the NFT. An NFT an activity takes away
 * may come back with a page read before it, as with the Classic polling, until the next `nfts` push.
 */
function noteNftsReceivedDuringLoads(
  { chain, activities, nfts }: BackendTransportPushEventMap['activities'],
  loadByChain: NftLoadByChain,
) {
  for (const activity of activities) {
    if (activity.kind !== 'transaction' || activity.status === 'failed') continue;

    // The push lists an NFT under a key of its own (`nftAddress`), which names the chain beside the address
    const nftAddress = activity.nft?.address ?? (activity.nftAddress && nfts?.[activity.nftAddress]?.address);
    // For a marketplace trade `isIncoming` tells the direction of the coins, and the NFT goes the other way (Classic)
    const isNftIncoming = activity.type === 'nftTrade' ? !activity.isIncoming : activity.isIncoming;
    if (!nftAddress || !isNftIncoming) continue;

    const load = loadByChain[chain ?? getChainByTokenId(activity.tokenId)];
    if (load?.isPaging) load.receivedAddresses.add(nftAddress);
  }
}

/**
 * An `nfts` push names the NFTs that changed since the snapshot listed them. While the NFTs of its chain are still
 * being paged, the load holds it until it ends: the update that ends the load would prune an NFT the push brought, and
 * a later page would bring back one it took away. The pushes of the other kinds go on meanwhile. A reset loads the NFTs
 * of the chain again at once: the new load reads a list no older than the reset, so it replaces the one paging, with
 * the pushes that one held.
 */
function handleNftsPush(
  push: BackendTransportPushEventMap['nfts'],
  onUpdate: OnApiUpdate,
  getIsDestroyed: () => boolean,
  loadByChain: NftLoadByChain,
) {
  const { accountId, chain } = push;

  if ('isReset' in push) {
    startChainNftLoad(accountId, chain, undefined, onUpdate, getIsDestroyed, loadByChain);
    return;
  }

  const load = loadByChain[chain];
  if (load?.isPaging) {
    load.heldPushes.push(push);
  } else {
    applyNftsChange(push, onUpdate);
  }
}

function applyNftsChange({ accountId, chain, nfts, removedAddresses }: NftsChangePush, onUpdate: OnApiUpdate) {
  for (const nftAddress of removedAddresses) {
    // The backend confirms the NFT is gone without naming the new owner, as the Classic NFT sync does
    onUpdate({ type: 'nftSent', accountId, chain, nftAddress, newOwnerAddress: '' });
  }
  for (const nft of nfts) {
    // Adds an NFT the app does not hold, and replaces the data of one it does
    onUpdate({ type: 'nftChanged', accountId, chain, nft });
  }
}

function replayNftChanges(snapshot: ApiNft[], pushes: NftsChangePush[]): ApiNft[] {
  if (!pushes.length) return snapshot;

  const byAddress = new Map(snapshot.map((nft) => [nft.address, nft]));
  for (const { removedAddresses, nfts } of pushes) {
    for (const address of removedAddresses) byAddress.delete(address);
    for (const nft of nfts) byAddress.set(nft.address, nft);
  }
  return [...byAddress.values()];
}

/**
 * Emits the first page, the one of the snapshot or the one it reads, then pages the rest via RPC while `hasMore`.
 * Where the backend keeps the listing, each page continues from the `cursor` of the page before it.
 * Completes with the same prune contract as chain NFT full load (`streamedAddresses`).
 * Returns a complete snapshot when the load succeeds. A cancelled or failed load returns undefined.
 */
async function loadAccountNfts(
  accountId: string,
  chain: ApiChain,
  firstPage: TransportNftSliceResult | undefined,
  onUpdate: OnApiUpdate,
  getIsDestroyed: () => boolean,
  receivedAddresses: ReadonlySet<string>,
): Promise<ApiNft[] | undefined> {
  try {
    const { network } = parseAccountId(accountId);
    const sdk = getBackendTransportSdk(network);
    const batchLimit = getNftPageLimit(chain);
    const pauseMs = getChainConfig(chain).nftBatchPauseMs ?? 0;

    const allNfts: ApiNft[] = [];
    let offset = 0;
    // A first page asked for with no paging is the whole list on some chains, in one answer
    let { nfts: page, hasMore, cursor } = firstPage
      ?? await sdk.getAccountNfts({ accountId, chain, offset: 0, limit: batchLimit });

    while (true) {
      if (getIsDestroyed()) return undefined;

      allNfts.push(...page);
      onUpdate({
        type: 'updateNfts',
        accountId,
        chain,
        nfts: page,
        isFullLoading: true,
      });

      if (!hasMore) break;

      offset += batchLimit;
      if (pauseMs > 0) {
        await pause(pauseMs);
        if (getIsDestroyed()) return undefined;
      }

      ({ nfts: page, hasMore, cursor } = await sdk.getAccountNfts({
        accountId,
        chain,
        ...(cursor ? { cursor } : { offset, limit: batchLimit }),
      }));
    }

    if (getIsDestroyed()) return undefined;

    onUpdate({
      type: 'updateNfts',
      accountId,
      chain,
      nfts: IS_AIR_APP ? [] : allNfts,
      isFullLoading: false,
      // The NFTs activities brought while the pages were read stay, though a page read before them lacks them
      streamedAddresses: unique([...allNfts.map((nft) => nft.address), ...receivedAddresses]),
    });
    return allNfts;
  } catch (err) {
    logDebugError('Backend transport loadAccountNfts', chain, err);
    return undefined;
  }
}

/** How many NFTs a page of the transport listing asks for */
export function getNftPageLimit(chain: ApiChain) {
  return getChainConfig(chain).nftBatchLimit ?? DEFAULT_NFT_BATCH_LIMIT;
}
