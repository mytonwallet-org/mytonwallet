import type { ApiActivity, ApiChain, ApiFuturesActivity } from '../../api/types';
import type { AccountState, GlobalState } from '../types';

import {
  getActivityChains,
  getActivityTokenIds,
  getIsActivityPending,
  getIsActivitySuitableForFetchingTimestamp,
  getIsHiddenUnderFutures,
  getIsTxIdLocal,
} from '../../util/activities';
import { mergeSortedActivityIds } from '../../util/activities/order';
import { getOrderedAccountChains } from '../../util/chain';
import { extractKey, mapValues, pickTruthy, unique } from '../../util/iteratees';
import { getChainByTokenId } from '../../util/tokens';
import { releaseFuturesLegs } from '../../api/common/activities/futuresReconciler';
import {
  isEarlierViewOfSettledSwap,
  preserveActivityStatusProgress,
} from '../../api/common/activities/swapReconciler';
import { replaceActivityId } from '../helpers/misc';
import { selectAccountOrAuthAccount, selectAccountState } from '../selectors';
import { updateAccountState } from './misc';

const MAX_ACTIVITY_ID_REPLACEMENTS = 500;

/**
 * Handles the transport `initialAccountActivities` update: one backend-merged main-history page.
 * Skips per-chain `mainActivityIdsByChain` bookkeeping so later main-feed pages from
 * `fetchActivitySlice` append by timestamp without client-side chain-boundary trimming.
 *
 * The page is also the pending list of every chain. The backend pushes nothing the snapshot carries, and the next
 * pending list of a chain only when it differs from the snapshot's. So a pending activity the snapshot lacks was
 * finalized under another id or dropped while the subscription was away, and no later update removes it.
 *
 * The page holds every activity newer than its oldest one. The history held before it stays when the page reaches
 * it, which an activity they share shows. Otherwise what happened between the two is in neither, and the history
 * would be paged on from below that gap, so it is forgotten and read again. A page that is the whole history leaves
 * no gap, whatever it lacks.
 *
 * The page is added to the token histories that are loaded: the activities that came while the subscription was
 * away are in none of them, and nothing else adds an activity above the ones a history holds.
 *
 * With `pageChains` the page is that of those chains alone, and the wallet reads the history of the others itself
 * (`addInitialActivities`). All of the above then concerns these chains only, and the page is their first one, as
 * a chain reports it: the main history is merged chain by chain, as the pages that follow are.
 */
export function addInitialAccountActivities(
  global: GlobalState,
  accountId: string,
  mainActivities: ApiActivity[],
  hasMore: boolean,
  pageChains?: ApiChain[],
) {
  const initialIds = extractKey(mainActivities, 'id');
  const initialIdSet = new Set(initialIds);

  const previous = selectAccountState(global, accountId)?.activities;
  const previousPendingIds = Object.values(previous?.pendingActivityIds ?? {})
    .flatMap((pendingIds) => pendingIds ?? [])
    .filter((id) => !pageChains || (previous!.byId[id] && getIsActivityOfChains(previous!.byId[id], pageChains)));
  global = removeActivities(global, accountId, previousPendingIds.filter((id) => !initialIdSet.has(id)));

  const held = selectAccountState(global, accountId)?.activities;
  const doesPageReachHistory = (held?.idsMain ?? []).some((id) => (
    initialIdSet.has(id) && getIsActivitySuitableForFetchingTimestamp(held!.byId[id])
  ));
  if (hasMore && !doesPageReachHistory) {
    global = dropActivitiesBeyondPage(global, accountId, initialIdSet, pageChains);
  }

  const { activities } = selectAccountState(global, accountId) || {};
  const byChain = selectAccountOrAuthAccount(global, accountId)?.byChain ?? {};
  const chains = getOrderedAccountChains(byChain);

  const byId = mergeActivitiesByIdPreservingStatusProgress(activities?.byId, mainActivities);

  const pageIdsByTokenId = pickTruthy(
    buildActivityIdsByTokenId(mainActivities),
    Object.keys(activities?.idsByTokenId ?? {}),
  );
  const idsByTokenId = mergeIdsByTokenId(activities?.idsByTokenId, pageIdsByTokenId, byId);
  const newestActivitiesByTokenId = getNewestActivitiesByTokenId(
    { byId, idsByTokenId, newestActivitiesByTokenId: activities?.newestActivitiesByTokenId },
    Object.keys(pageIdsByTokenId),
  );
  const pendingActivityIds = groupPendingActivityIdsByChain(byId, initialIds);

  if (pageChains) {
    const pageIdsByChain = groupPageIdsByChain(mainActivities, pageChains);

    return updateAccountState(global, accountId, {
      activities: {
        ...activities,
        byId,
        idsByTokenId,
        newestActivitiesByTokenId,
        pendingActivityIds: mergePendingIdsOfChains(
          activities?.pendingActivityIds,
          byId,
          initialIdSet,
          pendingActivityIds,
          pageChains,
        ),
        ...buildMainHistoryOfChains(
          global,
          accountId,
          activities,
          byId,
          pageIdsByChain,
          getPageHasMoreByChain(pageIdsByChain, mainActivities, hasMore),
          getChainsWithHeldHistory(previous, chains, pageChains),
        ),
      },
    });
  }

  const nonInitialIdsMain = (activities?.idsMain ?? []).filter((id) => !initialIdSet.has(id));
  const idsMain = mergeSortedActivityIds(byId, initialIds, nonInitialIdsMain);

  const areInitialActivitiesLoaded = Object.fromEntries(
    chains.map((chain) => [chain, true]),
  ) as Partial<Record<ApiChain, boolean>>;

  return updateAccountState(global, accountId, {
    activities: {
      ...activities,
      byId,
      idsMain,
      idsByTokenId,
      newestActivitiesByTokenId,
      pendingActivityIds,
      isMainHistoryEndReached: !hasMore ? true : undefined,
      areInitialActivitiesLoaded,
      // Cleared so `addPastActivities` uses plain sorted merge for transport pagination.
      mainActivityIdsByChain: undefined,
      mainHistoryHasMoreByChain: undefined,
    },
  });
}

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
  const { areInitialActivitiesLoaded, mainHistoryHasMoreByChain } = activities || {};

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
  const byId = mergeActivitiesByIdPreservingStatusProgress(activities?.byId, mainActivities);

  global = updateAccountState(global, accountId, {
    activities: {
      ...activities,
      byId,
      ...buildMainHistoryOfChains(
        global,
        accountId,
        activities,
        byId,
        { [chain]: mainActivityIds },
        { [chain]: mainHistoryHasMore },
      ),
    },
  });

  for (const [tokenId, activities] of Object.entries(byTokenId)) {
    global = addPastActivities(global, accountId, tokenId, activities, activities.length === 0);
  }

  return global;
}

/**
 * Adds newly created activities to the main history and to the histories of their tokens, and updates the ones the
 * account already lists where they are.
 *
 * A listed activity enters no history it is not in. It is reported again when it changes (a swap the backend settled,
 * however old), and a history that is not loaded as far as that activity would hold it below a gap, or alone, and
 * then be paged from it past everything that came after.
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

  const mainIdSet = new Set(idsMain);
  const newIdsByTokenId = buildActivityIdsByTokenId(newActivities);
  const listedIds = new Set(newActivities.filter((activity) => (
    mainIdSet.has(activity.id)
    || getActivityTokenIds(activity).some((tokenId) => getIsInTokenHistory(idsByTokenId, activity.id, tokenId))
  )).map(({ id }) => id));

  byId = mergeActivitiesByIdPreservingStatusProgress(byId, newActivities);

  // Activities from different blockchains arrive separately, which causes the order to be disrupted. A listed
  // activity is merged into the histories it is in as well: its place there may have changed with it.
  const mainIds = extractKey(newActivities, 'id').filter((id) => !listedIds.has(id) || mainIdSet.has(id));
  if (mainIds.length) {
    idsMain = mergeSortedActivityIds(byId, idsMain ?? [], mainIds);
  }

  const enteredIdsByTokenId: Record<string, string[]> = {};
  for (const [tokenId, ids] of Object.entries(newIdsByTokenId)) {
    const enteredIds = ids.filter((id) => !listedIds.has(id) || getIsInTokenHistory(idsByTokenId, id, tokenId));
    if (enteredIds.length) enteredIdsByTokenId[tokenId] = enteredIds;
  }
  idsByTokenId = mergeIdsByTokenId(idsByTokenId, enteredIdsByTokenId, byId);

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

/** The pending activities among the given ones, by the chain whose pending list they belong to */
function groupPendingActivityIdsByChain(byId: Record<string, ApiActivity>, ids: readonly string[]) {
  const idsByChain: Partial<Record<ApiChain, string[]>> = {};

  for (const id of ids) {
    const activity = byId[id];
    // A hidden activity is in no pending index, as `applyActivitiesPatch` keeps it
    if (!activity || !getIsIndexed(activity) || getIsTxIdLocal(id) || !getIsActivityPending(activity)) continue;

    const [chain] = getActivityChains(activity);
    if (chain) (idsByChain[chain] ??= []).push(id);
  }

  return idsByChain;
}

/**
 * Whether the activity stays in the presentation, local and pending indexes. A hidden one does not, except the
 * transfer a perps row hides: the lists hold it beside the row, and show whichever the wallet has a screen for
 * (`getIsActivityHiddenFromList`). The transfer the SDK predicted stays among the local ones the same way, so
 * that it is given back when its operation stops short and replaced when the chain reports the transfer.
 */
function getIsIndexed(activity: ApiActivity) {
  return activity.shouldHide !== true || getIsHiddenUnderFutures(activity);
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

/**
 * Leaves the account only the activities of a snapshot page and its local ones, listed or hidden: the history beyond
 * the page is read again from the backend as the user scrolls, main and token lists alike. With `pageChains` only the
 * activities of those chains are left so.
 */
export function dropActivitiesBeyondPage(
  global: GlobalState,
  accountId: string,
  pageIds: ReadonlySet<string>,
  pageChains?: ApiChain[],
) {
  const activities = selectAccountState(global, accountId)?.activities;
  if (!activities) return global;

  global = removeActivities(
    global,
    accountId,
    Object.values(activities.byId)
      .filter(({ id }) => !pageIds.has(id) && !getIsTxIdLocal(id))
      .filter((activity) => !pageChains || getIsActivityOfChains(activity, pageChains))
      .map(({ id }) => id),
  );

  return updateAccountState(global, accountId, {
    activities: {
      ...selectAccountState(global, accountId)!.activities!,
      hasMainHistoryError: undefined,
      isHistoryEndReachedByTokenId: undefined,
      hasHistoryErrorByTokenId: undefined,
    },
  });
}

/**
 * Forgets in every account the perps rows, which nothing follows once the backend transport is off: those the backend
 * built (`::backend-perps`) and the local ones only a backend row would replace. The transfers they hid show again.
 * The backend swap rows stay: the app follows them itself.
 */
export function removeFuturesActivities(global: GlobalState) {
  for (const accountId of Object.keys(global.byAccountId)) {
    const activities = Object.values(selectAccountState(global, accountId)?.activities?.byId ?? {});
    const rows = activities.filter((activity): activity is ApiFuturesActivity => activity.kind === 'perps');
    if (!rows.length) continue;

    global = applyActivitiesPatch(global, accountId, {
      upsert: releaseFuturesLegs(activities, rows),
      removeIds: extractKey(rows, 'id'),
    });
  }

  return global;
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

  const visibleUpserts = upsert.filter(getIsIndexed);
  const hiddenUpsertIds = upsert
    .filter((activity) => !getIsIndexed(activity))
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

/**
 * The main history once the given chains have reported their first pages. It is built when every chain of the account
 * has, and holds only the activities of no first page until then, so that the history of some chains is not shown out
 * of order. Each chain keeps its ids and `hasMore`, which bound the history until the pages that follow reach as far.
 * The chains of `heldHistoryChains` report no first page, and count as loaded with the history the account holds.
 */
function buildMainHistoryOfChains(
  global: GlobalState,
  accountId: string,
  activities: AccountState['activities'],
  byId: Record<string, ApiActivity>,
  idsByChain: Partial<Record<ApiChain, string[]>>,
  hasMoreByChain: Partial<Record<ApiChain, boolean | undefined>>,
  heldHistoryChains: readonly ApiChain[] = [],
) {
  const areInitialActivitiesLoaded = {
    ...activities?.areInitialActivitiesLoaded,
    ...Object.fromEntries(heldHistoryChains.map((chain) => [chain, true])),
    ...mapValues(idsByChain, () => true),
  } as Partial<Record<ApiChain, boolean>>;
  const mainActivityIdsByChain = { ...activities?.mainActivityIdsByChain, ...idsByChain };
  const mainHistoryHasMoreByChain = { ...activities?.mainHistoryHasMoreByChain, ...hasMoreByChain };
  const initialIds = new Set(Object.values(mainActivityIdsByChain).flat());
  const nonInitialIdsMain = (activities?.idsMain ?? []).filter((id) => !initialIds.has(id));
  const chainsState = { areInitialActivitiesLoaded, mainActivityIdsByChain, mainHistoryHasMoreByChain };

  if (!areAllInitialActivitiesLoaded(global, accountId, areInitialActivitiesLoaded)) {
    return {
      ...chainsState,
      idsMain: nonInitialIdsMain.length > 0 ? nonInitialIdsMain : undefined,
      isMainHistoryEndReached: activities?.isMainHistoryEndReached,
    };
  }

  return {
    ...chainsState,
    idsMain: mergeSortedActivityIds(
      byId,
      buildMainActivityIds(byId, mainActivityIdsByChain, mainHistoryHasMoreByChain),
      nonInitialIdsMain,
    ),
    isMainHistoryEndReached: areAllMainHistoriesEndReached(global, accountId, mainHistoryHasMoreByChain) || undefined,
  };
}

/**
 * The pending lists a page of the given chains leaves: the held pending activities that touch none of its chains stay,
 * beside the pending activities of the page listed under the same chain
 */
function mergePendingIdsOfChains(
  heldIdsByChain: Partial<Record<ApiChain, string[]>> | undefined,
  byId: Record<string, ApiActivity>,
  pageIds: ReadonlySet<string>,
  pageIdsByChain: Partial<Record<ApiChain, string[]>>,
  pageChains: ApiChain[],
) {
  const idsByChain: Partial<Record<ApiChain, string[]>> = {};

  for (const [chain, ids] of Object.entries(heldIdsByChain ?? {}) as [ApiChain, string[]][]) {
    const keptIds = ids.filter((id) => !pageIds.has(id) && byId[id] && !getIsActivityOfChains(byId[id], pageChains));
    if (keptIds.length) idsByChain[chain] = keptIds;
  }
  for (const [chain, ids] of Object.entries(pageIdsByChain) as [ApiChain, string[]][]) {
    idsByChain[chain] = [...idsByChain[chain] ?? [], ...ids];
  }

  return idsByChain;
}

/** Whether the activity touches one of the chains, a swap by either side */
function getIsActivityOfChains(activity: ApiActivity, chains: readonly ApiChain[]) {
  return getActivityChains(activity).some((chain) => chains.includes(chain));
}

/** The ids of a page of the given chains, by chain. A swap is the page's through the chain of its wallet. */
function groupPageIdsByChain(activities: readonly ApiActivity[], pageChains: ApiChain[]) {
  const idsByChain: Partial<Record<ApiChain, string[]>> = Object.fromEntries(pageChains.map((chain) => [chain, []]));

  for (const activity of activities) {
    const chain = getActivityChains(activity).find((activityChain) => pageChains.includes(activityChain));
    idsByChain[chain ?? pageChains[0]]!.push(activity.id);
  }

  return idsByChain;
}

/**
 * The chains, besides those of a page, that the wallet reads from their newest activity the account held when it was
 * activated: it sends no first page of them (`newestActivityTimestamps`), and their history is the one held
 */
function getChainsWithHeldHistory(
  activities: AccountState['activities'],
  chains: readonly ApiChain[],
  pageChains: readonly ApiChain[],
) {
  const heldChains = new Set(Object.keys(activities?.newestActivitiesByTokenId ?? {}).map(getChainByTokenId));

  return chains.filter((chain) => !pageChains.includes(chain) && heldChains.has(chain));
}

/**
 * Whether each chain of a page has more activities than the page holds. The page holds every activity of its chains
 * newer than its oldest one, so only the chain of that activity is bounded by the page: a chain whose oldest activity
 * is newer would bound the main history there, hiding the older activities of the page.
 */
function getPageHasMoreByChain(
  pageIdsByChain: Partial<Record<ApiChain, string[]>>,
  pageActivities: readonly ApiActivity[],
  hasMore: boolean,
) {
  const oldestId = pageActivities.reduce<ApiActivity | undefined>(
    (oldest, activity) => (!oldest || activity.timestamp < oldest.timestamp ? activity : oldest),
    undefined,
  )?.id;

  return mapValues(pageIdsByChain, (ids) => hasMore && (!oldestId || ids.includes(oldestId)));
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

function getIsInTokenHistory(idsByTokenId: Record<string, string[]> | undefined, id: string, tokenId: string) {
  return Boolean(idsByTokenId?.[tokenId]?.includes(id));
}
