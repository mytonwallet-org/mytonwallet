import type {
  ApiActivity,
  ApiActivityReconciliationMetadata,
  ApiFuturesActivity,
  ApiTransactionActivity,
} from '../../types';
import type { ActivityUpdateReconciliation } from './swapReconciler';

import {
  getHasFuturesWalletLeg, getIsBackendPerpsId, getIsHiddenUnderFutures, getIsTxIdLocal, parseTxId,
} from '../../../util/activities';
import { sortActivities } from '../../../util/activities/order';
import { normalizeIdentifier } from './swapReconciler';

/**
 * A perps operation that moves the wallet's money is one row, and the transfer the chain reports for it, the leg, is
 * hidden under that row while the row stands for it. The backend transport builds the row from its journal
 * (`<journalId>::backend-perps`), projects it and pushes every change of it, so such a row is taken as it comes.
 *
 * What is projected here is the local row (`<journalId>::local`) the SDK shows from the moment the wallet sends, until
 * the backend row of the same journal id replaces it. The projection is the backend's (`futuresReconciler.ts` there,
 * which this file follows): a leg belongs to a row by an explicit hash, and only among the transfers that can be the
 * leg by their own shape. A row that stopped short of what the wallet asked for gives the leg back, a backend row
 * too when the backend sends it without the leg.
 */

/** Whether two spellings name one address of the chain the token is on. The chains of the SDK answer it. */
export type FuturesAddressComparator = (tokenId: string, left: string, right: string) => boolean;

const PERPS_REASON = 'perps-transfer';
const ALL_TIME = { fromTime: 0, toTime: Infinity };

function isFuturesRow(activity: ApiActivity): activity is ApiFuturesActivity {
  return activity.kind === 'perps' && (getIsBackendPerpsId(activity.id) || getIsTxIdLocal(activity.id));
}

function isLocalFuturesRow(activity: ApiActivity): activity is ApiFuturesActivity {
  return activity.kind === 'perps' && getIsTxIdLocal(activity.id);
}

function getFuturesRowJournalId(row: ApiFuturesActivity) {
  return parseTxId(row.id).hash;
}

function getFuturesOperationId(row: ApiFuturesActivity) {
  return `perps:${getFuturesRowJournalId(row)}`;
}

/**
 * Whether the chain activity can be the wallet leg of the row at all, whatever hash the row holds. A CCTP deposit and
 * a withdrawal are recognised by the chain parser itself (`perps_deposit`, `perps_withdraw`); a Near Intents deposit
 * is a transfer of the quoted token to the deposit address of the quote. A row that names no deposit address claims
 * none: any transfer of the token would pass otherwise.
 */
function canBeLegOf(
  activity: ApiActivity,
  row: ApiFuturesActivity,
  isSameAddress: FuturesAddressComparator,
): activity is ApiTransactionActivity {
  if (activity.kind !== 'transaction' || activity.tokenId !== row.tokenId) return false;

  if (row.direction === 'withdraw') return activity.isIncoming && activity.type === 'perps_withdraw';
  if (activity.isIncoming) return false;
  if (row.source === 'bridge') return activity.type === 'perps_deposit';

  const depositAddress = row.deposit?.depositAddress;
  if (!depositAddress) return false;

  return isSameAddress(row.tokenId, activity.toAddress, depositAddress);
}

/**
 * Projects a slice of chain activities against the perps rows that may own them. A row is emitted when its timestamp
 * falls inside `window` or when a chain activity of the slice belongs to it. The result is sorted.
 *
 * A leg hidden under a row that is not among `futuresRows` is left as it is: the caller does not know that row, so it
 * cannot tell whether the row still stands for the leg.
 */
export function projectFuturesActivities(
  activities: readonly ApiActivity[],
  futuresRows: readonly ApiFuturesActivity[],
  window: { fromTime: number; toTime: number },
  isSameAddress: FuturesAddressComparator,
): ApiActivity[] {
  if (!futuresRows.length) return activities as ApiActivity[];

  const rowIds = new Set(futuresRows.map(({ id }) => id));
  const operationIds = new Set(futuresRows.map(getFuturesOperationId));
  const chainActivities = activities.filter(({ id }) => !rowIds.has(id));
  const keysByRowId = new Map(futuresRows.map((row) => [row.id, getRowTraceKeys(row, chainActivities)]));

  const legsByRowId = new Map<string, ApiTransactionActivity[]>();
  for (const activity of chainActivities) {
    if (!isClaimable(activity)) continue;

    const keys = getActivityTraceKeys(activity);
    const owners = futuresRows.filter((row) => (
      canBeLegOf(activity, row, isSameAddress) && keys.some((key) => keysByRowId.get(row.id)!.has(key))
    ));
    // A transfer several rows name stays visible until its owner is unambiguous
    if (owners.length !== 1) continue;

    const [{ id: rowId }] = owners;
    legsByRowId.set(rowId, [...(legsByRowId.get(rowId) ?? []), activity]);
  }

  const projectedRows: ApiFuturesActivity[] = [];
  const projectedLegs = new Map<string, ApiActivity>();
  for (const row of futuresRows) {
    const legs = legsByRowId.get(row.id) ?? [];
    const isInWindow = row.timestamp >= window.fromTime && row.timestamp <= window.toTime;
    if (!legs.length && !isInWindow) continue;

    const legIds = legs.map(({ id }) => id);
    const isClaiming = getHasFuturesWalletLeg(row);
    const reconciliation: ApiActivityReconciliationMetadata = {
      operationId: getFuturesOperationId(row),
      sourceActionIds: [row.id, ...legIds],
      hiddenSourceActionIds: isClaiming ? legIds : [],
      reason: PERPS_REASON,
    };

    projectedRows.push({ ...row, extra: { ...row.extra, reconciliation } });
    for (const leg of legs) {
      projectedLegs.set(leg.id, isClaiming
        ? { ...leg, shouldHide: true, extra: { ...leg.extra, reconciliation } }
        : releaseLeg(leg, row));
    }
  }

  return sortActivities([
    ...projectedRows,
    ...chainActivities.map((activity) => projectedLegs.get(activity.id) ?? releaseUnclaimed(activity, operationIds)),
  ]);
}

/**
 * Applies the perps rows to a live update the swap reconciler has already projected.
 *
 * - A local row whose backend row is known is replaced by it: the backend row stands for the operation from then on.
 * - A local row still on its own is projected over what the platform holds: its leg is hidden under it, and given
 *   back when the SDK reports that the operation stopped short.
 * - The leg the platform holds under a backend row that stopped short is given back. The backend gives it back itself
 *   only along with a leg it holds, and it holds none of an operation older than the page the subscription began
 *   with: the row of such an operation comes alone (`refreshHeldActivities`).
 *
 * Other backend rows and the legs hidden under them are left as they came. `previous` holds the platform's local and
 * pending rows, `context` the rest of what it shows.
 */
export function reconcileFuturesUpdate(
  reconciliation: ActivityUpdateReconciliation,
  previous: readonly ApiActivity[],
  context: readonly ApiActivity[],
  isSameAddress: FuturesAddressComparator,
): ActivityUpdateReconciliation {
  const removedIds = new Set(reconciliation.removeIds);
  // What the platform holds once the update is applied: the earlier rows, then the rows of the update over them
  const viewById = new Map<string, ApiActivity>();
  for (const activity of [
    ...context,
    ...previous,
    ...reconciliation.upsert,
    ...(reconciliation.pendingActivities ?? []),
    ...reconciliation.confirmedActivities,
  ]) {
    if (!removedIds.has(activity.id)) viewById.set(activity.id, activity);
  }

  const view = [...viewById.values()];
  const futuresRows = view.filter(isFuturesRow);
  if (!futuresRows.length) return reconciliation;

  const backendRowIdByJournalId = new Map(futuresRows
    .filter(({ id }) => getIsBackendPerpsId(id))
    .map((row) => [getFuturesRowJournalId(row), row.id]));
  const localRows = futuresRows.filter(isLocalFuturesRow);

  const replacedIds = { ...reconciliation.replacedIds };
  const replacedLocalIds: string[] = [];
  for (const row of localRows) {
    const backendRowId = backendRowIdByJournalId.get(getFuturesRowJournalId(row));
    if (!backendRowId) continue;

    replacedLocalIds.push(row.id);
    replacedIds[row.id] ??= backendRowId;
  }

  const activeLocalRows = localRows.filter(({ id }) => !replacedLocalIds.includes(id));
  const chainActivities = view.filter((activity) => !isFuturesRow(activity));
  const projectedById = new Map(
    projectFuturesActivities(sortActivities(chainActivities), activeLocalRows, ALL_TIME, isSameAddress)
      .map((activity) => [activity.id, activity]),
  );
  const stoppedRowByOperationId = new Map(futuresRows
    .filter((row) => getIsBackendPerpsId(row.id) && !getHasFuturesWalletLeg(row))
    .map((row) => [getFuturesOperationId(row), row]));

  // A row or a leg whose projection is what the platform already holds is left alone, so nothing is stored again
  const changedById = new Map<string, ApiActivity>();
  for (const [id, projection] of projectedById) {
    const projected = releaseLegOfStoppedRow(projection, stoppedRowByOperationId);
    const held = viewById.get(id)!;
    if (projected !== held && !hasSameProjection(held, projected)) changedById.set(id, projected);
  }

  if (!changedById.size && !replacedLocalIds.length) return reconciliation;

  const project = (activity: ApiActivity) => changedById.get(activity.id) ?? activity;
  const upsertIds = new Set(reconciliation.upsert.map(({ id }) => id));
  const upsert = [
    ...reconciliation.upsert.map(project),
    ...[...changedById.values()].filter(({ id }) => !upsertIds.has(id)),
  ].filter(({ id }) => !replacedLocalIds.includes(id));

  return {
    confirmedActivities: reconciliation.confirmedActivities.map(project),
    pendingActivities: reconciliation.pendingActivities?.map(project),
    upsert,
    removeIds: unique([...reconciliation.removeIds, ...replacedLocalIds]),
    replacedIds,
  };
}

/** The legs the given rows hide, as the feed shows them once the rows are gone */
export function releaseFuturesLegs(activities: readonly ApiActivity[], rows: readonly ApiFuturesActivity[]) {
  const rowByOperationId = new Map(rows.map((row) => [getFuturesOperationId(row), row]));

  return activities.flatMap((activity) => {
    const released = releaseLegOfStoppedRow(activity, rowByOperationId);
    return released === activity ? [] : [released];
  });
}

/** A chain transfer no other projection hides: one a perps row may claim, or already claims */
function isClaimable(activity: ApiActivity): activity is ApiTransactionActivity {
  return activity.kind === 'transaction' && (activity.shouldHide !== true || getIsHiddenUnderFutures(activity));
}

/**
 * The hashes of the row, plus the rest of each trace one of them names: the row holds the message hash the wallet
 * knew at submit or the hash of the included transaction, while a chain activity is named by either. A hash on any
 * row of a trace names the whole trace, as it does for a swap row.
 */
function getRowTraceKeys(row: ApiFuturesActivity, activities: readonly ApiActivity[]) {
  const known = new Set(row.hashes.map(normalizeIdentifier).filter((hash): hash is string => Boolean(hash)));
  if (!known.size) return known;

  let hasGrown = true;
  while (hasGrown) {
    hasGrown = false;
    for (const activity of activities) {
      if (activity.kind !== 'transaction') continue;

      const keys = getActivityTraceKeys(activity);
      if (!keys.some((key) => known.has(key))) continue;

      for (const key of keys) {
        if (known.has(key)) continue;
        known.add(key);
        hasGrown = true;
      }
    }
  }

  return known;
}

/** The hashes one trace row already carries: its message, its root transaction and its own id */
function getActivityTraceKeys(activity: ApiActivity) {
  return unique([
    activity.traceId,
    activity.externalMsgHashNorm,
    parseTxId(activity.id).hash,
  ].map(normalizeIdentifier));
}

/** The leg of a row that no longer stands for it, as the feed shows it without the row */
function releaseLeg(leg: ApiTransactionActivity, row: ApiFuturesActivity): ApiActivity {
  const released = clearFuturesProjection(leg) as ApiTransactionActivity;

  // A CCTP burn is typed by the chain parser; the origin transfer of a Near Intents deposit is typed here
  return row.direction === 'deposit' && released.type !== 'perps_deposit'
    ? { ...released, type: 'perps_deposit' }
    : released;
}

/** The activity, or the leg it is given back as when it is hidden under one of the given rows, which stopped short */
function releaseLegOfStoppedRow(
  activity: ApiActivity,
  stoppedRowByOperationId: ReadonlyMap<string, ApiFuturesActivity>,
) {
  if (activity.kind !== 'transaction' || !getIsHiddenUnderFutures(activity)) return activity;

  const row = stoppedRowByOperationId.get(activity.extra?.reconciliation?.operationId ?? '');
  return row ? releaseLeg(activity, row) : activity;
}

/** A chain activity no row claims any more is shown again, if the row that hid it is one of the given rows */
function releaseUnclaimed(activity: ApiActivity, operationIds: ReadonlySet<string>) {
  if (!getIsHiddenUnderFutures(activity)) return activity;
  if (!operationIds.has(activity.extra?.reconciliation?.operationId ?? '')) return activity;

  return clearFuturesProjection(activity);
}

function clearFuturesProjection(activity: ApiActivity): ApiActivity {
  if (!activity.extra || activity.extra.reconciliation?.reason !== PERPS_REASON) return activity;

  const { reconciliation, ...extra } = activity.extra;
  return {
    ...activity,
    shouldHide: undefined,
    extra: Object.keys(extra).length ? extra : undefined,
  };
}

/** Whether the perps projection of an activity is the one it already carries */
function hasSameProjection(held: ApiActivity, projected: ApiActivity) {
  const heldSources = held.extra?.reconciliation?.reason === PERPS_REASON
    ? held.extra.reconciliation.hiddenSourceActionIds
    : undefined;
  const projectedSources = projected.extra?.reconciliation?.reason === PERPS_REASON
    ? projected.extra.reconciliation.hiddenSourceActionIds
    : undefined;

  return Boolean(held.shouldHide) === Boolean(projected.shouldHide)
    && (heldSources ?? []).join() === (projectedSources ?? []).join()
    && Boolean(heldSources) === Boolean(projectedSources)
    && (held.kind !== 'transaction' || projected.kind !== 'transaction' || held.type === projected.type);
}

function unique(values: readonly (string | undefined)[]) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}
