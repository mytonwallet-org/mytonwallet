import type { ApiActivity, ApiActivityTimestamps, ApiChain } from '../../api/types';
import type { AccountState, GlobalState } from '../types';

import { getActivityContinuationTimestamp, getIsTxIdLocal } from '../../util/activities';
import { compact, mapValues } from '../../util/iteratees';
import { selectAccountState } from './accounts';

export function selectNewestActivityTimestamps(global: GlobalState, accountId: string): ApiActivityTimestamps {
  return mapValues(
    selectAccountState(global, accountId)?.activities?.newestActivitiesByTokenId || {},
    ({ timestamp }) => timestamp,
  );
}

export function selectLastActivityTimestamp(
  global: GlobalState,
  accountId: string,
  tokenId?: string,
): number | undefined {
  const activities = selectAccountState(global, accountId)?.activities;
  if (!activities) return undefined;

  const { byId, idsMain, idsByTokenId } = activities;
  const ids = (tokenId ? idsByTokenId?.[tokenId] : idsMain) || [];

  return getActivityContinuationTimestamp(ids, (id) => byId[id]);
}

export function selectLocalActivitiesSlow(global: GlobalState, accountId: string) {
  const { byId = {}, localActivityIds = [] } = global.byAccountId[accountId]?.activities ?? {};

  return compact(localActivityIds.map((id) => byId[id]));
}

/** Doesn't include local activities. Without a chain, returns the pending activities of every chain. */
export function selectPendingActivitiesSlow(global: GlobalState, accountId: string, chain?: ApiChain) {
  const { byId = {}, pendingActivityIds = {} } = global.byAccountId[accountId]?.activities ?? {};
  const ids = chain
    ? pendingActivityIds[chain] ?? []
    : Object.values(pendingActivityIds).flatMap((pendingIds) => pendingIds ?? []);

  return compact(ids.map((id) => byId[id]));
}

export function selectRecentNonLocalActivitiesSlow(global: GlobalState, accountId: string, maxCount: number) {
  const { byId = {}, idsMain = [] } = global.byAccountId[accountId]?.activities ?? {};
  const result: ApiActivity[] = [];

  for (const id of idsMain) {
    if (result.length >= maxCount) {
      break;
    }
    if (getIsTxIdLocal(id)) {
      continue;
    }
    const activity = byId[id];
    if (activity) {
      result.push(activity);
    }
  }

  return result;
}

export function selectIsHistoryEndReached(global: GlobalState, accountId: string, tokenId?: string) {
  const accountState = selectAccountState(global, accountId);
  const { isMainHistoryEndReached, isHistoryEndReachedByTokenId } = accountState?.activities ?? {};

  return tokenId
    ? !!isHistoryEndReachedByTokenId?.[tokenId]
    : !!isMainHistoryEndReached;
}

/** If returns `undefined`, the activities haven't been loaded yet. If returns `[]`, there are no activities. */
export function selectActivityHistoryIds(global: GlobalState, accountId: string, tokenId?: string) {
  const { idsMain, idsByTokenId } = selectAccountState(global, accountId)?.activities ?? {};

  return tokenId
    ? idsByTokenId?.[tokenId]
    : idsMain;
}

/** Whether the last activity history request failed. Tells an empty list apart from a failed one. */
export function selectHasActivityHistoryError(global: GlobalState, accountId: string, tokenId?: string) {
  const { hasMainHistoryError, hasHistoryErrorByTokenId } = selectAccountState(global, accountId)?.activities ?? {};

  return tokenId
    ? !!hasHistoryErrorByTokenId?.[tokenId]
    : !!hasMainHistoryError;
}

/**
 * An activity can be replaced by another row with a new id, for example a local swap is replaced by the row from
 * the chain. An id remembered before that replacement points to a row that no longer exists. This function walks
 * the chain of replacements and returns the id of the row that is present in `byId` now.
 */
export function resolveReplacedActivityId(activities: AccountState['activities'], id: string) {
  const { byId = {}, activityIdReplacements = {} } = activities ?? {};
  const visitedIds = new Set<string>();
  let resolvedId = id;

  while (!byId[resolvedId] && activityIdReplacements[resolvedId] && !visitedIds.has(resolvedId)) {
    visitedIds.add(resolvedId);
    resolvedId = activityIdReplacements[resolvedId];
  }

  return resolvedId;
}
