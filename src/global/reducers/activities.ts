import type { ApiActivity, ApiChain } from '../../api/types';
import type { AccountState, GlobalState } from '../types';

import {
  getActivityChains,
  getActivityTokenIds,
  getIsActivityPending,
  getIsActivitySuitableForFetchingTimestamp,
  getIsTxIdLocal,
} from '../../util/activities';
import { mergeSortedActivityIds } from '../../util/activities/order';
import { getOrderedAccountChains } from '../../util/chain';
import { extractKey, mapValues, unique } from '../../util/iteratees';
import {
  isEarlierViewOfSettledSwap,
  preserveActivityStatusProgress,
} from '../../api/common/activities/swapReconciler';
import { replaceActivityId } from '../helpers/misc';
import { selectAccountOrAuthAccount, selectAccountState } from '../selectors';
import { updateAccountState } from './misc';

const MAX_ACTIVITY_ID_REPLACEMENTS = 500;

/**
 * Handles the `initialActivities` update, which delivers the latest activity history after the account is added.
 * The given activity lists must be sorted and contain no pending or local activities.
 *
 * Each chain reports its initial slice independently. The merged main feed (`idsMain`) is only
 * built once all chains have reported, so partial multi-chain history isn't shown out of order.
 * Until then, only local/pending ids remain visible. Per-chain ids are kept in `mainActivityIdsByChain`
 * (along with each chain's `hasMore` flag) to enable boundary recomputation on subsequent pagination.
 */
export function addInitialActivities(
  global: GlobalState,
  accountId: string,
  mainActivities: ApiActivity[],
  byTokenId: Record<string, ApiActivity[]>,
  chain: ApiChain,
  mainHistoryHasMore?: boolean,
) {
  const { activities } = selectAccountState(global, accountId) || {};
  let {
    byId,
    idsMain,
    isMainHistoryEndReached,
    areInitialActivitiesLoaded,
    mainActivityIdsByChain,
    mainHistoryHasMoreByChain,
  } = activities || {};

  // If the chain has already been marked as loaded and this update carries no data, skip the work
  // to avoid re-rendering on every retry of a persistently failing chain (per-chain pollings
  // emit empty `initialActivities` on each failed attempt to unblock `waitInitialActivityLoading`).
  // Exception: an empty update that defines `mainHistoryHasMore` for the first time is a recovery
  // after a failed attempt - it must be processed, otherwise `isMainHistoryEndReached` can never
  // become true and an empty wallet keeps the loading spinner forever.
  if (
    areInitialActivitiesLoaded?.[chain]
    && mainActivities.length === 0
    && Object.keys(byTokenId).length === 0
    && (mainHistoryHasMore === undefined || mainHistoryHasMoreByChain?.[chain] !== undefined)
  ) {
    return global;
  }

  const mainActivityIds = extractKey(mainActivities, 'id');

  byId = mergeActivitiesByIdPreservingStatusProgress(byId, mainActivities);

  areInitialActivitiesLoaded = {
    ...areInitialActivitiesLoaded,
    [chain]: true,
  };

  mainActivityIdsByChain = {
    ...mainActivityIdsByChain,
    [chain]: mainActivityIds,
  };

  mainHistoryHasMoreByChain = {
    ...mainHistoryHasMoreByChain,
    [chain]: mainHistoryHasMore,
  };

  const areAllLoaded = areAllInitialActivitiesLoaded(global, accountId, areInitialActivitiesLoaded);
  if (areAllLoaded) {
    const initialIdsMain = buildMainActivityIds(byId, mainActivityIdsByChain, mainHistoryHasMoreByChain);
    const initialIds = new Set(Object.values(mainActivityIdsByChain).flat());
    const nonInitialIdsMain = (idsMain ?? []).filter((id) => !initialIds.has(id));

    idsMain = mergeSortedActivityIds(byId, initialIdsMain, nonInitialIdsMain);

    if (areAllMainHistoriesEndReached(global, accountId, mainHistoryHasMoreByChain)) {
      isMainHistoryEndReached = true;
    } else {
      isMainHistoryEndReached = undefined;
    }
  } else {
    // Keep local/pending activities visible while initial multi-chain history is still loading;
    // initial ids are dropped to avoid showing partial history before all chains report in.
    const initialIds = new Set(Object.values(mainActivityIdsByChain).flat());
    const nonInitialIdsMain = (idsMain ?? []).filter((id) => !initialIds.has(id));
    idsMain = nonInitialIdsMain.length > 0 ? nonInitialIdsMain : undefined;
  }

  global = updateAccountState(global, accountId, {
    activities: {
      ...activities,
      idsMain,
      byId,
      isMainHistoryEndReached,
      areInitialActivitiesLoaded,
      mainActivityIdsByChain,
      mainHistoryHasMoreByChain,
    },
  });

  for (const [tokenId, activities] of Object.entries(byTokenId)) {
    global = addPastActivities(global, accountId, tokenId, activities, activities.length === 0);
  }

  return global;
}

/**
 * Should be used to add only newly created activities. Otherwise, there can occur gaps in the history, because the
 * given activities are added to all the matching token histories.
 */
export function addNewActivities(
  global: GlobalState,
  accountId: string,
  newActivities: readonly ApiActivity[], // Must be sorted
  chain?: ApiChain, // Necessary when adding pending activities
) {
  if (newActivities.length === 0) {
    return global;
  }

  const { activities } = selectAccountState(global, accountId) || {};
  let {
    byId, idsByTokenId, idsMain, newestActivitiesByTokenId, localActivityIds, pendingActivityIds,
  } = activities || {};

  byId = mergeActivitiesByIdPreservingStatusProgress(byId, newActivities);

  // Activities from different blockchains arrive separately, which causes the order to be disrupted
  idsMain = mergeSortedActivityIds(byId, idsMain ?? [], extractKey(newActivities, 'id'));

  const newIdsByTokenId = buildActivityIdsByTokenId(newActivities);
  idsByTokenId = mergeIdsByTokenId(idsByTokenId, newIdsByTokenId, byId);

  newestActivitiesByTokenId = getNewestActivitiesByTokenId(
    { byId, idsByTokenId, newestActivitiesByTokenId },
    Object.keys(newIdsByTokenId),
  );

  localActivityIds = unique([
    ...(localActivityIds ?? []),
    ...extractKey(newActivities, 'id').filter(getIsTxIdLocal)],
  );

  if (chain) {
    pendingActivityIds = {
      ...pendingActivityIds,
      [chain]: unique([
        ...(pendingActivityIds?.[chain] ?? []),
        ...extractKey(newActivities, 'id'),
      ]).filter((id) => {
        const activity = byId[id];
        return activity && getIsActivityPending(activity) && !getIsTxIdLocal(activity.id);
      }),
    };
  }

  return updateAccountState(global, accountId, {
    activities: {
      ...activities,
      idsMain,
      byId,
      idsByTokenId,
      newestActivitiesByTokenId,
      localActivityIds,
      pendingActivityIds,
    },
  });
}

export function addPastActivities(
  global: GlobalState,
  accountId: string,
  tokenId: string | undefined, // undefined for main activities
  pastActivities: ApiActivity[], // Must be sorted and contain no pending or local activities
  isEndReached?: boolean,
) {
  const { activities } = selectAccountState(global, accountId) || {};
  let {
    byId, idsByTokenId, idsMain, newestActivitiesByTokenId, isMainHistoryEndReached, isHistoryEndReachedByTokenId,
    mainActivityIdsByChain, mainHistoryHasMoreByChain,
  } = activities || {};

  byId = mergeActivitiesByIdPreservingStatusProgress(byId, pastActivities);

  if (tokenId) {
    idsByTokenId = mergeIdsByTokenId(idsByTokenId, { [tokenId]: extractKey(pastActivities, 'id') }, byId);
    newestActivitiesByTokenId = getNewestActivitiesByTokenId(
      { byId, idsByTokenId, newestActivitiesByTokenId },
      [tokenId],
    );

    if (isEndReached) {
      isHistoryEndReachedByTokenId = {
        ...isHistoryEndReachedByTokenId,
        [tokenId]: true,
      };
    }
  } else {
    // Track per-chain main-feed ids continuously so the boundary can be recomputed on each
    // pagination event. Otherwise items trimmed at initial load could never come back to the
    // merged feed even though they live in `byId`.
    const newIdsByChain = groupMainPastIdsByChain(pastActivities);
    for (const [chain, chainIds] of Object.entries(newIdsByChain) as [ApiChain, string[]][]) {
      const prev = mainActivityIdsByChain?.[chain] ?? [];
      mainActivityIdsByChain = {
        ...mainActivityIdsByChain,
        [chain]: mergeSortedActivityIds(byId, prev, chainIds),
      };
    }

    // `isEndReached` for the main feed means every chain returned no more activities; promote
    // that to per-chain hasMore=false so the boundary collapses and previously trimmed items
    // can be re-included on the recompute below.
    if (isEndReached && mainHistoryHasMoreByChain) {
      mainHistoryHasMoreByChain = mapValues(mainHistoryHasMoreByChain, () => false);
    }

    if (mainActivityIdsByChain) {
      const recomputedMainIds = buildMainActivityIds(
        byId,
        mainActivityIdsByChain,
        mainHistoryHasMoreByChain ?? {},
      );
      const trackedIds = new Set(Object.values(mainActivityIdsByChain).flat());
      const untrackedIdsMain = (idsMain ?? []).filter((id) => !trackedIds.has(id));
      idsMain = mergeSortedActivityIds(byId, recomputedMainIds, untrackedIdsMain);
    } else {
      idsMain = mergeSortedActivityIds(byId, idsMain ?? [], extractKey(pastActivities, 'id'));
    }

    if (isEndReached) {
      isMainHistoryEndReached = true;
    }
  }

  return updateAccountState(global, accountId, {
    activities: {
      ...activities,
      idsMain,
      byId,
      idsByTokenId,
      newestActivitiesByTokenId,
      isMainHistoryEndReached,
      isHistoryEndReachedByTokenId,
      mainActivityIdsByChain,
      mainHistoryHasMoreByChain,
    },
  });
}

/**
 * Records whether the last past-activity request failed. Without it a failed request is
 * indistinguishable from one still in flight, and the list shows a spinner that never ends.
 */
export function updateActivitiesLoadError(
  global: GlobalState,
  accountId: string,
  tokenId: string | undefined, // undefined for main activities
  hasError: boolean,
): GlobalState {
  const { activities } = selectAccountState(global, accountId) || {};

  if (tokenId) {
    if (Boolean(activities?.hasHistoryErrorByTokenId?.[tokenId]) === hasError) {
      return global;
    }

    return updateAccountState(global, accountId, {
      activities: {
        byId: {},
        ...activities,
        hasHistoryErrorByTokenId: {
          ...activities?.hasHistoryErrorByTokenId,
          [tokenId]: hasError,
        },
      },
    });
  }

  if (Boolean(activities?.hasMainHistoryError) === hasError) {
    return global;
  }

  return updateAccountState(global, accountId, {
    activities: {
      byId: {},
      ...activities,
      hasMainHistoryError: hasError,
    },
  });
}

function groupMainPastIdsByChain(pastActivities: ApiActivity[]) {
  // A swap activity touches multiple chains, but it must be attributed to exactly one of them
  // for boundary computation. Attributing it to all of its chains would push its timestamp into
  // every chain's perceived "oldest loaded item", artificially advancing chains that haven't
  // actually paginated that deep — breaking the invariant that the boundary represents a
  // uniform depth across paginating chains and producing a feed with chain-shaped gaps.
  const byChain: Partial<Record<ApiChain, string[]>> = {};
  for (const activity of pastActivities) {
    const [primaryChain] = getActivityChains(activity);
    if (!primaryChain) continue;
    (byChain[primaryChain] ??= []).push(activity.id);
  }
  return byChain;
}

function buildActivityIdsByTokenId(activities: readonly ApiActivity[]) {
  return activities.reduce<Record<string, string[]>>((acc, activity) => {
    for (const tokenId of getActivityTokenIds(activity)) {
      acc[tokenId] ??= [];
      acc[tokenId].push(activity.id);
    }

    return acc;
  }, {});
}

function mergeActivitiesByIdPreservingStatusProgress(
  byId: Record<string, ApiActivity> | undefined,
  incomingActivities: readonly ApiActivity[],
) {
  const nextById = { ...byId };
  for (const activity of incomingActivities) {
    const existing = nextById[activity.id];
    if (shouldPreserveApproval(existing, activity)) continue;

    nextById[activity.id] = preserveActivityStatusProgress(existing, activity);
  }

  return nextById;
}

function shouldPreserveApproval(existing: ApiActivity | undefined, incoming: ApiActivity) {
  return existing?.kind === 'transaction' && existing.type === 'approval'
    && incoming.kind === 'transaction' && incoming.type === 'callContract';
}

export function removeActivities(
  global: GlobalState,
  accountId: string,
  _ids: Iterable<string>,
) {
  const { activities } = selectAccountState(global, accountId) || {};
  if (!activities) {
    return global;
  }

  const ids = new Set(_ids); // Don't use `_ids` again, because the iterable may be disposable
  if (ids.size === 0) {
    return global;
  }

  let {
    byId,
    idsByTokenId,
    idsMain,
    newestActivitiesByTokenId,
    localActivityIds,
    pendingActivityIds,
    mainActivityIdsByChain,
  } = activities;

  const affectedTokenIds = getActivityListTokenIds(ids, byId);

  idsByTokenId = { ...idsByTokenId };
  for (const tokenId of affectedTokenIds) {
    if (tokenId in idsByTokenId) {
      idsByTokenId[tokenId] = idsByTokenId[tokenId].filter((id) => !ids.has(id));

      if (!idsByTokenId[tokenId].length) {
        delete idsByTokenId[tokenId];
      }
    }
  }

  newestActivitiesByTokenId = getNewestActivitiesByTokenId(
    { byId, idsByTokenId, newestActivitiesByTokenId },
    affectedTokenIds,
  );

  idsMain = idsMain?.filter((id) => !ids.has(id));
  mainActivityIdsByChain = mainActivityIdsByChain
    && mapValues(mainActivityIdsByChain, (chainIds) => chainIds?.filter((id) => !ids.has(id)));

  byId = { ...byId };
  for (const id of ids) {
    delete byId[id];
  }

  localActivityIds = localActivityIds?.filter((id) => !ids.has(id));

  pendingActivityIds = pendingActivityIds
    && mapValues(pendingActivityIds, (pendingIds) => pendingIds.filter((id) => !ids.has(id)));

  return updateAccountState(global, accountId, {
    activities: {
      ...activities,
      byId,
      idsByTokenId,
      idsMain,
      mainActivityIdsByChain,
      newestActivitiesByTokenId,
      localActivityIds,
      pendingActivityIds,
    },
  });
}

/** Applies an SDK reconciliation patch verbatim and mirrors its explicit visibility in presentation indexes. */
export function applyActivitiesPatch(
  global: GlobalState,
  accountId: string,
  patch: { upsert: readonly ApiActivity[]; removeIds: readonly string[] },
) {
  // The SDK worked on a snapshot taken before its call, and a swap may have settled in the store since then
  const storedById = selectAccountState(global, accountId)?.activities?.byId ?? {};
  const upsert = patch.upsert.map((activity) => {
    const stored = storedById[activity.id];
    return stored && isEarlierViewOfSettledSwap(stored, activity) ? stored : activity;
  });

  const visibleUpserts = upsert.filter(({ shouldHide }) => shouldHide !== true);
  const hiddenUpsertIds = upsert
    .filter(({ shouldHide }) => shouldHide === true)
    .map(({ id }) => id);

  // A hidden activity remains available by id for details/reconciliation context, but must not remain in any
  // presentation, local or pending index. `removeActivities` updates all of those indexes; the authoritative
  // upsert below restores the hidden row only in `byId`.
  global = removeActivities(global, accountId, unique([...patch.removeIds, ...hiddenUpsertIds]));
  global = addNewActivities(global, accountId, visibleUpserts);

  const { activities } = selectAccountState(global, accountId) || {};
  if (!activities) return global;

  const byId = { ...activities.byId };
  for (const activity of upsert) {
    byId[activity.id] = activity;
  }

  const affectedVisibleTokenIds = getActivityListTokenIds(
    visibleUpserts.map(({ id }) => id),
    byId,
  );
  const newestActivitiesByTokenId = getNewestActivitiesByTokenId(
    {
      byId,
      idsByTokenId: activities.idsByTokenId,
      newestActivitiesByTokenId: activities.newestActivitiesByTokenId,
    },
    affectedVisibleTokenIds,
  );

  return updateAccountState(global, accountId, {
    activities: {
      ...activities,
      byId,
      newestActivitiesByTokenId,
    },
  });
}

export function updateActivity(global: GlobalState, accountId: string, activity: ApiActivity, chain?: ApiChain) {
  const { id } = activity;

  const { activities } = selectAccountState(global, accountId) || {};
  const { byId } = activities ?? {};

  if (!byId || !(id in byId)) {
    return global;
  }

  if (shouldPreserveApproval(byId[id], activity)) return global;

  // The caller read the activity before a request, and the stored one may have moved on while it was in flight.
  // A swap that settled meanwhile keeps its settlement and takes only the fees the details request loaded.
  const current = byId[id];
  const merged = preserveActivityStatusProgress(current, activity);
  activity = merged === current && current.kind === 'swap' && activity.kind === 'swap' && activity !== current
    ? {
      ...current,
      networkFee: activity.networkFee,
      ourFee: activity.ourFee,
      shouldLoadDetails: activity.shouldLoadDetails,
    }
    : merged;

  let pendingActivityIds = activities?.pendingActivityIds;
  const affectedChains = chain ? [chain] : getActivityChains(activity);
  for (const affectedChain of affectedChains) {
    const currentIds = pendingActivityIds?.[affectedChain] ?? [];
    const nextIds = getIsActivityPending(activity) && !getIsTxIdLocal(activity.id)
      ? unique([...currentIds, id])
      : currentIds.filter((pendingId) => pendingId !== id);

    if (nextIds !== currentIds) {
      pendingActivityIds = {
        ...pendingActivityIds,
        [affectedChain]: nextIds,
      };
    }
  }

  return updateAccountState(global, accountId, {
    activities: {
      ...activities,
      byId: {
        ...byId,
        [id]: activity,
      },
      pendingActivityIds,
    },
  });
}

/** Replaces all pending activities in the given account and chain */
export function replacePendingActivities(
  global: GlobalState,
  accountId: string,
  chain: ApiChain,
  pendingActivities: readonly ApiActivity[],
) {
  const { pendingActivityIds } = selectAccountState(global, accountId)?.activities || {};
  global = removeActivities(global, accountId, pendingActivityIds?.[chain] ?? []);
  global = addNewActivities(global, accountId, pendingActivities, chain);
  return global;
}

function getNewestActivitiesByTokenId(
  {
    byId, idsByTokenId, newestActivitiesByTokenId,
  }: Pick<Exclude<AccountState['activities'], undefined>, 'byId' | 'idsByTokenId' | 'newestActivitiesByTokenId'>,
  tokenIds: Iterable<string>,
) {
  newestActivitiesByTokenId = { ...newestActivitiesByTokenId };

  for (const tokenId of tokenIds) {
    // The `idsByTokenId` arrays must be sorted from the newest to the oldest
    const ids = idsByTokenId?.[tokenId] ?? [];
    const newestActivityId = ids.find((id) => getIsActivitySuitableForFetchingTimestamp(byId[id]));
    if (newestActivityId) {
      newestActivitiesByTokenId[tokenId] = byId[newestActivityId];
    } else {
      delete newestActivitiesByTokenId[tokenId];
    }
  }

  return newestActivitiesByTokenId;
}

function getActivityListTokenIds(activityIds: Iterable<string>, byId: Record<string, ApiActivity>) {
  const tokenIds = new Set<string>();

  for (const id of activityIds) {
    const activity = byId[id];
    if (activity) {
      for (const tokenId of getActivityTokenIds(activity)) {
        tokenIds.add(tokenId);
      }
    }
  }

  return tokenIds;
}

/** replaceMap: keys - old (removed) activity ids, value - new (added) activity ids */
export function replaceCurrentActivityId(global: GlobalState, accountId: string, replaceMap: Record<string, string>) {
  if (!Object.keys(replaceMap).length) return global;

  const accountState = selectAccountState(global, accountId);
  const activities = accountState?.activities;

  return updateAccountState(global, accountId, {
    currentActivityId: replaceActivityId(accountState?.currentActivityId, replaceMap),
    ...(activities ? {
      activities: {
        ...activities,
        activityIdReplacements: mergeActivityIdReplacements(activities.activityIdReplacements, replaceMap),
      },
    } : undefined),
  });
}

function mergeActivityIdReplacements(
  existing: Record<string, string> | undefined,
  incoming: Record<string, string>,
) {
  const incomingIds = new Set(Object.keys(incoming));
  const entries = [
    ...Object.entries(existing ?? {}).filter(([oldId]) => !incomingIds.has(oldId)),
    ...Object.entries(incoming).filter(([oldId, newId]) => oldId !== newId),
  ];

  return Object.fromEntries(entries.slice(-MAX_ACTIVITY_ID_REPLACEMENTS));
}

function mergeIdsByTokenId(
  oldIdsByTokenId: Record<string, string[]> | undefined,
  newIdsByTokenId: Record<string, string[]>,
  activityById: Record<string, ApiActivity>,
) {
  return {
    ...oldIdsByTokenId,
    ...mapValues(newIdsByTokenId, (newIds, tokenId) => {
      // There may be newer local transactions in `idsByTokenId`, so a sorting is needed
      return mergeSortedActivityIds(activityById, newIds, oldIdsByTokenId?.[tokenId] ?? []);
    }),
  };
}

function areAllInitialActivitiesLoaded(
  global: GlobalState,
  accountId: string,
  newAreInitialActivitiesLoaded: Partial<Record<ApiChain, boolean>>,
) {
  // The initial activities may be loaded and added before the authentication completes.
  // `getOrderedAccountChains` filters stored keys to those still in CHAIN_CONFIG, so a key
  // for a removed chain (whose `loaded` flag is never delivered) doesn't pin this at `false`.
  const byChain = selectAccountOrAuthAccount(global, accountId)?.byChain ?? {};
  const chains = getOrderedAccountChains(byChain);

  return chains.every((chain) => newAreInitialActivitiesLoaded[chain]);
}

function areAllMainHistoriesEndReached(
  global: GlobalState,
  accountId: string,
  mainHistoryHasMoreByChain: Partial<Record<ApiChain, boolean>>,
) {
  const byChain = selectAccountOrAuthAccount(global, accountId)?.byChain ?? {};
  const chains = getOrderedAccountChains(byChain);

  return chains.every((chain) => mainHistoryHasMoreByChain[chain] === false);
}

/**
 * Builds the merged main-feed id list across all chains, applying a pagination boundary
 * to chains that still have unloaded history.
 *
 * The boundary is the latest "oldest known timestamp" among chains still paginating. Below
 * that boundary, any of those chains might have intermediate items not yet loaded, so we
 * trim their below-boundary ids to avoid showing a partial slice of their history.
 *
 * Exhausted chains are exempt: we know their full history, so their oldest items are kept
 * and become visible immediately. They will reappear in correct chronological order as the
 * paginating chains catch up via `addPastActivities`.
 */
function buildMainActivityIds(
  byId: Record<string, ApiActivity>,
  mainActivityIdsByChain: Partial<Record<ApiChain, string[]>>,
  mainHistoryHasMoreByChain: Partial<Record<ApiChain, boolean>>,
) {
  const loadedIdLists = Object.entries(mainActivityIdsByChain) as [ApiChain, string[]][];
  const paginationBoundary = Math.max(
    -Infinity,
    ...loadedIdLists
      .filter(([chain, ids]) => mainHistoryHasMoreByChain[chain] === true && ids.length)
      .map(([, ids]) => byId[ids[ids.length - 1]]?.timestamp ?? -Infinity),
  );

  const idLists = loadedIdLists.map(([chain, chainIds]) => {
    if (mainHistoryHasMoreByChain[chain] !== true) return chainIds;
    return chainIds.filter((id) => (byId[id]?.timestamp ?? -Infinity) >= paginationBoundary);
  });

  return mergeSortedActivityIds(byId, ...idLists);
}
