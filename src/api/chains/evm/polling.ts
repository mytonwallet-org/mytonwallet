import type {
  ApiAccountWithChain,
  ApiActivity,
  ApiActivityTimestamps,
  ApiBalanceByTokenId,
  ApiChain,
  ApiNetwork,
  EVMChain,
  OnApiUpdate,
  OnUpdatingStatusChange,
} from '../../types';

import { parseAccountId } from '../../../util/account';
import { getActivityTokenIds } from '../../../util/activities';
import { getChainConfig, getSupportedChains } from '../../../util/chain';
import { compact } from '../../../util/iteratees';
import { logDebugError } from '../../../util/logs';
import { pause } from '../../../util/schedulers';
import { getChainByTokenId } from '../../../util/tokens';
import { fetchEvmWallet } from './util/account';
import { inactiveWallets } from './util/inactiveWallets';
import { NftStream } from './util/nftStream';
import { getAlchemySocket } from './util/socket';
import { balanceRefreshRequests } from '../../common/polling/balanceRefresh';
import {
  activeNftTiming,
  activeWalletTiming,
  inactiveWalletTiming,
} from '../../common/polling/utils';
import { swapReplaceActivities } from '../../common/swap';
import { sendUpdateTokens } from '../../common/tokens';
import { txCallbacks } from '../../common/txCallbacks';
import { BalanceStream } from '../../common/websocket/balanceStream';
import { FIRST_TRANSACTIONS_LIMIT, MINUTE, SEC } from '../../constants';
import { isTransportServingChain } from '../../transport/config';
import { getTokenActivitySlice } from './activities';
import { fetchAccountAssets, fetchCrosschainAccountAssets, getIsWalletActive } from './wallet';

const activeEvmWalletTiming = {
  ...activeWalletTiming,
  forcedPollingPeriod: { focused: 3 * MINUTE, notFocused: 10 * MINUTE },
};

const inactiveEvmWalletTiming = {
  ...inactiveWalletTiming,
  forcedPollingPeriod: { focused: 10 * MINUTE, notFocused: 10 * MINUTE },
};

export function setupActivePolling<C extends EVMChain>(
  chain: C,
  accountId: string,
  account: ApiAccountWithChain<C>,
  onUpdate: OnApiUpdate,
  onUpdatingStatusChange: OnUpdatingStatusChange,
  newestActivityTimestamps: ApiActivityTimestamps,
): NoneToVoidFunction {
  if (isTransportServingChain(chain, parseAccountId(accountId).network)) {
    return () => {};
  }

  const { address } = account.byChain[chain];
  let markWalletActiveForBalancePolling: NoneToVoidFunction = () => {};
  let markWalletActiveForNftPolling: NoneToVoidFunction = () => {};

  const {
    scheduleCrossApiActivityCatchUp,
    cancelCrossApiActivityCatchUp,
  } = setupActivityPolling(
    chain, accountId, newestActivityTimestamps, onUpdate,
    onUpdatingStatusChange.bind(undefined, 'activities'),
    () => {
      markWalletActiveForBalancePolling();
      markWalletActiveForNftPolling();
    },
  );

  const nftPolling = getChainConfig(chain).isNftSupported
    ? setupNftPolling(
      chain, accountId, address, onUpdate,
      () => {
        markWalletActiveForBalancePolling();
        scheduleCrossApiActivityCatchUp('socket');
      },
    )
    : undefined;
  markWalletActiveForNftPolling = () => nftPolling?.activate();

  const balancePolling = setupBalancePolling(
    chain,
    accountId,
    address,
    true,
    scheduleCrossApiActivityCatchUp,
    cancelCrossApiActivityCatchUp,
    onUpdate,
    onUpdatingStatusChange.bind(undefined, 'balance'),
  );
  markWalletActiveForBalancePolling = balancePolling.markWalletActiveAndForcePoll;

  return () => {
    nftPolling?.stop();
    balancePolling.stop();
  };
}

// The activity indexer can lag behind socket balance updates by hours
const BALANCE_ACTIVITY_CATCH_UP_DELAYS = [
  0,
  ...Array<number>(59).fill(2 * SEC),
  30 * SEC,
  MINUTE,
  2 * MINUTE,
  4 * MINUTE,
  8 * MINUTE,
  ...Array<number>(11).fill(15 * MINUTE),
];

function setupActivityPolling(
  chain: EVMChain,
  accountId: string,
  newestActivityTimestamps: ApiActivityTimestamps,
  onUpdate: OnApiUpdate,
  onUpdatingStatusChange: (isUpdating: boolean) => void,
  onActivityDetected: NoneToVoidFunction,
): {
    scheduleCrossApiActivityCatchUp: (source: 'socket' | 'poll') => void;
    cancelCrossApiActivityCatchUp: NoneToVoidFunction;
  } {
  const initialTimestamps = compact(Object.values(newestActivityTimestamps));
  let newestConfirmedActivityTimestamp = initialTimestamps.length ? Math.max(...initialTimestamps) : undefined;

  let lastEmptyTimestamp: number | undefined;
  let balanceCatchUpGeneration = 0;

  async function rawUpdate(isForced?: boolean): Promise<boolean> {
    if (newestConfirmedActivityTimestamp !== undefined && newestConfirmedActivityTimestamp === lastEmptyTimestamp) {
      return false;
    }

    onUpdatingStatusChange(true);

    try {
      if (newestConfirmedActivityTimestamp === undefined) {
        const result = await loadInitialActivities(chain, accountId, onUpdate, isForced);
        const timestamps = compact(Object.values(result));

        newestConfirmedActivityTimestamp = timestamps.length ? Math.max(...timestamps) : undefined;
        if (timestamps.length) {
          onActivityDetected();
        }

        return timestamps.length > 0;
      } else {
        const result = await loadNewActivities(chain, accountId, newestConfirmedActivityTimestamp, onUpdate);
        const newTimestamps = compact(Object.values(result));

        if (newTimestamps.length && Math.max(...newTimestamps) > newestConfirmedActivityTimestamp) {
          newestConfirmedActivityTimestamp = Math.max(newestConfirmedActivityTimestamp, Math.max(...newTimestamps));
          onActivityDetected();
          return true;
        }

        lastEmptyTimestamp = newestConfirmedActivityTimestamp;

        return false;
      }
    } catch (err) {
      logDebugError(`EVM:${chain} setupActivityPolling`, err);
      return false;
    } finally {
      onUpdatingStatusChange(false);
    }
  }

  function scheduleCrossApiActivityCatchUp(source: 'socket' | 'poll') {
    if (source === 'poll') {
      void checkActivitiesOnce();
      return;
    }

    balanceCatchUpGeneration += 1;
    const generation = balanceCatchUpGeneration;

    void (async () => {
      for (const delay of BALANCE_ACTIVITY_CATCH_UP_DELAYS) {
        if (delay) {
          await pause(delay);
        }
        if (generation !== balanceCatchUpGeneration) {
          return;
        }
        lastEmptyTimestamp = undefined;
        // A socket event is proof that something landed on chain, so it overrides the
        // "this address has nothing here" verdict the poll path is allowed to trust.
        const found = await rawUpdate(true);

        if (found) {
          return;
        }
        if (generation !== balanceCatchUpGeneration) {
          return;
        }
      }
    })();
  }

  // A poll snapshot often differs from the socket deltas only by a token the socket does not track, so a poll
  // event that finds nothing leaves a running socket catch-up waiting for the lagging transfer
  async function checkActivitiesOnce() {
    const generation = balanceCatchUpGeneration;
    lastEmptyTimestamp = undefined;
    const found = await rawUpdate();

    if (found && generation === balanceCatchUpGeneration) {
      cancelCrossApiActivityCatchUp();
    }
  }

  function cancelCrossApiActivityCatchUp() {
    balanceCatchUpGeneration += 1;
  }

  if (newestConfirmedActivityTimestamp === undefined) {
    scheduleCrossApiActivityCatchUp('poll');
  }

  return {
    scheduleCrossApiActivityCatchUp,
    cancelCrossApiActivityCatchUp,
  };
}

function setupNftPolling(
  chain: EVMChain,
  accountId: string,
  address: string,
  onUpdate: OnApiUpdate,
  onNftActivity: NoneToVoidFunction,
) {
  const { network } = parseAccountId(accountId);

  const nftStream = new NftStream(chain, network, address, accountId, activeNftTiming);

  nftStream.onUpdate((params) => {
    if (params.direction === 'set') {
      onUpdate({
        type: 'updateNfts',
        accountId,
        nfts: params.nfts,
        chain,
        isFullLoading: params.isFullLoading,
        streamedAddresses: params.streamedAddresses,
      });
      if (!params.hasNewNfts) return;
    }
    if (params.direction === 'send') {
      onUpdate({
        type: 'nftSent',
        accountId,
        chain,
        nftAddress: params.nftAddress,
        newOwnerAddress: params.newOwner,
      });
      onNftActivity();
    }
    if (params.direction === 'receive') {
      onUpdate({
        type: 'nftReceived',
        accountId,
        nft: params.nft,
        nftAddress: params.nft.address,
      });
      onNftActivity();
    }
  });

  return {
    stop() {
      nftStream.destroy();
    },
    activate() {
      nftStream.activate();
    },
  };
}

function setupBalancePolling(
  chain: EVMChain,
  accountId: string,
  address: string,
  isActive: boolean,
  scheduleCrossApiActivityCatchUp: (source: 'socket' | 'poll') => void,
  cancelCrossApiActivityCatchUp: NoneToVoidFunction,
  onUpdate: OnApiUpdate,
  onUpdatingStatusChange?: (isUpdating: boolean) => void,
) {
  const { network } = parseAccountId(accountId);
  const checkIsWalletActive = async () => {
    return getIsWalletActive(network, chain, address);
  };

  const balanceStream = new BalanceStream({
    chain,
    wsClient: getAlchemySocket(network, chain),
    network,
    address,
    sendUpdateTokens: () => sendUpdateTokens(onUpdate),
    fallbackPollingOptions: isActive ? activeEvmWalletTiming : inactiveEvmWalletTiming,
    fetchBalancesCb: (...args) => fetchAccountAssets(chain, ...args),
    fetchCrosschainBalancesCb: fetchCrosschainAccountAssets,
    importUnknownTokens: undefined,
    loadingConcurrencyLimiter: undefined,
    ensureIsPollingNeeded: checkIsWalletActive,
  });

  balanceStream.onUpdate((balances, updateSource) => {
    if (updateSource === 'socket') {
      inactiveWallets.forget(network, chain, address);
    }

    const crosschainAssetsByChain = new Map<ApiChain, ApiBalanceByTokenId>();

    const knownChains = getSupportedChains();

    for (const [tokenId, balance] of Object.entries(balances)) {
      const assetChain = getChainByTokenId(tokenId);

      if (!knownChains.includes(assetChain)) {
        continue;
      }

      crosschainAssetsByChain.set(assetChain, {
        ...crosschainAssetsByChain.get(assetChain),
        [tokenId]: balance,
      });
    }

    for (const [assetChain, balances] of crosschainAssetsByChain.entries()) {
      onUpdate({
        type: 'updateBalances',
        accountId,
        chain: assetChain,
        balances,
      });
    }

    scheduleCrossApiActivityCatchUp(updateSource);
  });

  if (onUpdatingStatusChange) {
    balanceStream.onLoadingChange(onUpdatingStatusChange);
  }
  balanceStream.start();
  const stopRefreshRequests = balanceRefreshRequests.addCallback((requestedAccount, requestedChain) => {
    if (requestedAccount !== accountId || requestedChain !== chain) return;
    inactiveWallets.forget(network, chain, address);
    balanceStream.markWalletActiveAndForcePoll();
  });

  return {
    stop() {
      stopRefreshRequests();
      cancelCrossApiActivityCatchUp();
      balanceStream.destroy();
    },
    markWalletActiveAndForcePoll() {
      inactiveWallets.forget(network, chain, address);
      balanceStream.markWalletActiveAndForcePoll();
    },
  };
}

export function setupInactivePolling<C extends EVMChain>(
  chain: C,
  accountId: string,
  account: ApiAccountWithChain<C>,
  onUpdate: OnApiUpdate,
): NoneToVoidFunction {
  if (isTransportServingChain(chain, parseAccountId(accountId).network)) {
    return () => {};
  }

  const { address } = account.byChain[chain];

  const balancePolling = setupBalancePolling(
    chain,
    accountId,
    address,
    false,
    () => {},
    () => {},
    onUpdate,
  );

  return balancePolling.stop;
}

// The gate is a cost optimisation, so a probe that cannot answer does not get to decide. It
// reads from the RPC provider, which is separate from the history provider, and an outage there
// says nothing about whether history exists - blanking the feed on it would trade a saved request
// for a wallet that looks empty while its history is perfectly reachable.
async function canSkipInitialActivities(network: ApiNetwork, chain: EVMChain, address: string) {
  try {
    return !(await getIsWalletActive(network, chain, address));
  } catch (err) {
    logDebugError('canSkipInitialActivities', err);
    return false;
  }
}

async function loadInitialActivities(
  chain: EVMChain,
  accountId: string,
  onUpdate: OnApiUpdate,
  isForced?: boolean,
): Promise<ApiActivityTimestamps> {
  try {
    const { network } = parseAccountId(accountId);
    const { address } = await fetchEvmWallet(accountId, chain);

    // An address with no balance and no inbound transfer on this chain has no history to
    // return, so the load is skipped rather than paid for. This matters most on an account
    // that holds every EVM chain but uses none of them: an empty chain records no newest
    // timestamp, so it takes this full-load path on every launch rather than an incremental
    // poll. The probe answers from the RPC provider, not the history provider, and already
    // gates balance polling for the same address. A socket event is evidence that something
    // landed on chain, so it forces the load past this check.
    if (!isForced && await canSkipInitialActivities(network, chain, address)) {
      // The feed waits on `areInitialActivitiesLoaded[chain]`, so staying silent hangs it.
      // `mainHistoryHasMore: false` is what separates this from the failure path below, which
      // emits the same shape without it: an omitted flag reads as "this attempt told us
      // nothing", leaves the chain's end state undefined and sends the UI to
      // `fetchPastActivities` - straight back to the history call this skip exists to avoid.
      onUpdate({
        type: 'initialActivities',
        chain,
        accountId,
        mainActivities: [],
        mainHistoryHasMore: false,
        byTokenId: {},
      });

      return {};
    }

    const { activities: rawActivities, hasMore: mainHistoryHasMore } = await getTokenActivitySlice(
      chain,
      network,
      address,
      undefined,
      undefined,
      undefined,
      FIRST_TRANSACTIONS_LIMIT,
    );
    // Merge cross-chain CEX swaps into the feed, the way TON/Solana/Tron do on initial load. The
    // on-chain leg of such a swap arrives here as a plain transfer; without this the live EVM feed
    // shows it un-merged until the user paginates deep enough to hit the shared history path
    // (`fetchPastActivities`), which already applies the same replacement.
    const activities = await swapReplaceActivities(accountId, rawActivities, undefined, true);

    activities
      .slice()
      .reverse()
      .forEach((activity) => {
        txCallbacks.runCallbacks(activity);
      });

    // Record the newest activity of every token tokenId, not just the native one. A token- or
    // swap-led wallet can have no native-coin activity on its first page, so a native-only marker
    // would stay unset and make every launch repeat the full initial fetch instead of an
    // incremental poll. An empty wallet still yields an empty `byTokenId`, so the reducer's
    // empty-update guard short-circuits.
    const result: ApiActivityTimestamps = {};
    const byTokenId: Record<string, ApiActivity[]> = {};
    for (const activity of activities) {
      for (const tokenId of getActivityTokenIds(activity)) {
        (byTokenId[tokenId] ??= []).push(activity);
        result[tokenId] ??= activity.timestamp; // `activities` is sorted newest-first
      }
    }

    // `getActivityTokenIds` returns no tokenIds for NFT transfers, so a first page made entirely of
    // NFT activity leaves `result` empty and `newestConfirmedActivityTimestamp` stuck at `undefined`,
    // forcing every subsequent poll to repeat this expensive initial load. Stamp a native-token
    // fallback timestamp (without touching `byTokenId`) so that doesn't happen, mirroring the
    // unconditional stamp in `loadNewActivities`.
    if (!Object.keys(result).length && activities.length) {
      result[getChainConfig(chain).nativeToken.tokenId] = activities[0].timestamp;
    }

    onUpdate({
      type: 'initialActivities',
      chain,
      accountId,
      mainActivities: activities,
      mainHistoryHasMore,
      byTokenId,
    });

    return result;
  } catch (err) {
    // Ensure `areInitialActivitiesLoaded[chain] = true` even on failure so
    // `waitInitialActivityLoading` unblocks and other chains stay visible.
    onUpdate({
      type: 'initialActivities',
      chain,
      accountId,
      mainActivities: [],
      byTokenId: {},
    });
    throw err;
  }
}

async function loadNewActivities(
  chain: EVMChain,
  accountId: string,
  newestActivityTimestamp: number,
  onUpdate: OnApiUpdate,
): Promise<ApiActivityTimestamps> {
  const { network } = parseAccountId(accountId);
  const { address } = await fetchEvmWallet(accountId, chain);

  const { activities: rawActivities } = await getTokenActivitySlice(
    chain,
    network,
    address,
    undefined,
    undefined,
    newestActivityTimestamp,
    FIRST_TRANSACTIONS_LIMIT,
  );
  const result: ApiActivityTimestamps = {};
  if (!rawActivities.length) return result;

  // Advance the polling cursor from the RAW on-chain slice, before the swap merge. A merged
  // cross-chain CEX swap can carry a backend timestamp newer than every on-chain leg in this slice;
  // anchoring the cursor on it would push `min_mined_at` past a genuine on-chain tx whose timestamp
  // falls in between, so that tx is never fetched on the next poll and silently misses the live feed.
  // Tron keeps its cursor on the raw slice for the same reason; the merge below is display-only.
  result[getChainConfig(chain).nativeToken.tokenId] = rawActivities[0].timestamp;

  // Merge cross-chain CEX swaps so a freshly polled swap leg is shown as a swap, not a plain
  // transfer, consistent with the initial load and the shared pagination path.
  const activities = await swapReplaceActivities(accountId, rawActivities, undefined, true, undefined, 'live');

  activities
    .slice()
    .reverse()
    .forEach((activity) => {
      txCallbacks.runCallbacks(activity);
    });

  onUpdate({
    type: 'newActivities',
    chain,
    activities,
    accountId,
  });

  return result;
}
