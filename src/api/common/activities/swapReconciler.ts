import type {
  ApiActivity, ApiActivityPerpsDeposit, ApiActivityReconciliationReason, ApiSwapActivity, ApiTransactionActivity,
} from '../../types';

import { Big } from '../../../lib/big.js';
import {
  getIsBackendSwapId, getIsPerpsDepositSwap, getIsTxIdLocal, isSwapRow, parseTxId,
} from '../../../util/activities';
import { sortActivities } from '../../../util/activities/order';
import { getRelayableCexDepositHash } from '../../../util/swap/cexDepositFee';

/**
 * One swap the wallet knows about is represented up to three times: the local row created at submit
 * (`<backendId>::local`), the backend history row (`<backendId>::backend-swap`) and the actions of the blockchain
 * trace. The swap row is canonical; a chain activity belongs to it when they share an explicit hash (the normalized
 * external message hash or a trace/transaction hash), and the transfer of a Futures deposit also when it names the
 * swap in `extra.perpsDeposit.backendSwapId`. Nothing else (amounts, addresses, timing) is ever compared.
 */

export type SwapProjectionWindow = {
  fromTime: number;
  toTime: number;
};

/** The exchange ended without a credit and, as far as it says, without a refund */
const PERPS_DEPOSIT_FAILED_CEX_STATUSES = new Set(['failed', 'expired', 'overdue']);

const STATUS_RANK: Record<ApiActivity['status'], number> = {
  pending: 1,
  pendingTrusted: 2,
  confirmed: 3,
  completed: 4,
  failed: 4,
  expired: 4,
};

export function preserveActivityStatusProgress<T extends ApiActivity>(
  existing: ApiActivity | undefined,
  incoming: T,
): T {
  if (!existing || existing.kind !== incoming.kind) return incoming;
  // A perps row that replaces another is the backend's, which tells how the operation went. The local row it
  // replaces is this SDK's guess, and may say the operation ended while the backend still follows it.
  if (incoming.kind === 'perps' && existing.id !== incoming.id) return incoming;

  let merged = incoming;

  if (
    existing.kind === 'transaction'
    && incoming.kind === 'transaction'
    && incoming.etaSeconds === undefined
    && existing.etaSeconds !== undefined
  ) {
    merged = { ...incoming, etaSeconds: existing.etaSeconds };
  }

  // The chain already told who paid the fee of this CEX deposit, and the backend row brings its estimate back
  if (existing.kind === 'swap' && incoming.kind === 'swap' && isSameReadCexDeposit(existing, incoming)) {
    merged = {
      ...incoming,
      // A row that names no deposit yet must not erase the hash the next merge recognizes this fee by
      ...(!getRelayableCexDepositHash(incoming) && {
        hashes: existing.hashes,
        transactionIds: { ...incoming.transactionIds, outgoing: existing.transactionIds.outgoing },
      }),
      networkFee: existing.networkFee,
      shouldLoadDetails: undefined,
      extra: { ...incoming.extra, isGasless: existing.extra?.isGasless },
    };
  }

  // The fee paid in the sold token is read from the chain activity that paid it. A row projected without that
  // activity (the page of the bought token, a change of the row after the activity is no longer held) cannot tell.
  if (existing.kind === 'swap' && merged.kind === 'swap' && existing.extra?.isGasless && !merged.extra?.isGasless) {
    merged = { ...merged, networkFee: existing.networkFee, extra: { ...merged.extra, isGasless: true } };
  }

  // The source-chain receipt is not the settlement of a LI.FI swap. Its status may have been
  // projected into a cached row by an older client; a fresh backend swap row corrects it.
  if (incoming.kind === 'swap' && incoming.lifi && getIsBackendSwapId(incoming.id)) {
    if (existing.kind === 'swap' && existing.lifi?.outcome && !incoming.lifi.outcome) {
      return {
        ...merged,
        status: existing.status,
        to: existing.to,
        toAmount: existing.toAmount,
        lifi: existing.lifi,
      };
    }
    return merged;
  }

  if (existing.kind === 'swap' && incoming.kind === 'swap' && existing.layerzero && incoming.layerzero
    && STATUS_RANK[existing.status] > STATUS_RANK[incoming.status]) {
    return { ...merged, status: existing.status, toAmount: existing.toAmount, layerzero: existing.layerzero };
  }

  if (isEarlierViewOfSettledSwap(existing, merged)) return existing as T;

  if (STATUS_RANK[existing.status] <= STATUS_RANK[incoming.status]) return merged;
  if (existing.kind === 'swap' && merged.kind === 'swap' && existing.cex && merged.cex) {
    merged = { ...merged, cex: { ...merged.cex, status: existing.cex.status } };
  }
  return { ...merged, status: existing.status };
}

/** An incoming row that tells who paid the fee has read it from the chain (the backend transport's row, the details) */
function isSameReadCexDeposit(existing: ApiSwapActivity, incoming: ApiSwapActivity) {
  const hash = getRelayableCexDepositHash(existing);
  const incomingHash = getRelayableCexDepositHash(incoming);

  // A row fetched before the backend recorded the deposit names no hash yet
  return existing.extra?.isGasless !== undefined
    && incoming.extra?.isGasless === undefined
    && hash !== undefined
    && (!incomingHash || incomingHash === hash);
}

/**
 * A DEX summary takes its status and received amount from the chain legs it hides, not from the backend row. Once
 * it is completed, a row that is still in progress or knows only part of those legs is an earlier view of it.
 * The same legs projected again without their loaded details must not replace the actual fees either.
 */
export function isEarlierViewOfSettledSwap(existing: ApiActivity, incoming: ApiActivity) {
  if (existing.id !== incoming.id || !isLegSettledSwapRow(existing) || !isLegSettledSwapRow(incoming)) return false;
  if (existing.status !== 'completed') return false;
  if (incoming.extra?.reconciliation?.reason === 'ton-partial-failure-deaggregated') return false;

  const knownLegIds = new Set(existing.extra?.reconciliation?.hiddenSourceActionIds);
  if (!knownLegIds.size) return false;
  if (STATUS_RANK[incoming.status] < STATUS_RANK[existing.status]) return true;

  const incomingLegIds = incoming.extra?.reconciliation?.hiddenSourceActionIds ?? [];
  return incomingLegIds.every((id) => knownLegIds.has(id)) && (
    incomingLegIds.length < knownLegIds.size
    || (!existing.shouldLoadDetails && incoming.shouldLoadDetails === true)
  );
}

/** The provider or the bridge settles the other swap rows, so their backend status is the authority */
function isLegSettledSwapRow(activity: ApiActivity): activity is ApiSwapActivity {
  return isSwapRow(activity) && !activity.cex && !activity.lifi && !activity.layerzero;
}

/** EVM hex identifiers are case-insensitive; TON base64 hashes are not, so only hex is lowercased. */
export function normalizeIdentifier(value: string | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^(0x)?[\da-f]{40,}$/iu.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

export function getSwapRowBackendId(swap: ApiSwapActivity) {
  return parseTxId(swap.id).hash;
}

export function getSwapRowKeys(swap: ApiSwapActivity) {
  return unique([...swap.hashes, swap.msgHash, swap.externalMsgHashNorm].map(normalizeIdentifier));
}

function getChainActivityKeys(activity: ApiActivity) {
  const { hash } = parseTxId(activity.id);
  return unique([activity.externalMsgHashNorm, isSwapRow(activity) ? undefined : hash].map(normalizeIdentifier));
}

/**
 * Projects a slice of chain activities against the swap rows that may represent them. Matched chain activities are
 * hidden under their swap row. A history `window` also admits rows created inside it; without a window a row needs
 * an identified source in the slice. The result is sorted.
 *
 * A chain activity no swap row claims loses the swap projection it carried, unless `shouldKeepUnclaimed` is set:
 * then someone else has projected the activities, and `swapRows` are not all the swaps there are.
 */
export function projectSwapActivities(
  activities: readonly ApiActivity[],
  swapRows: readonly ApiSwapActivity[],
  window?: SwapProjectionWindow,
  shouldKeepUnclaimed = false,
): ApiActivity[] {
  const swapRowById = new Map(swapRows.map((swap) => [swap.id, swap]));
  const swapIdsByKey = new Map<string, Set<string>>();
  for (const swap of swapRows) {
    for (const key of getSwapRowKeys(swap)) {
      swapIdsByKey.set(key, new Set([...(swapIdsByKey.get(key) ?? []), swap.id]));
    }
  }

  const depositSwapIdByBackendId = new Map(swapRows.filter(getIsPerpsDepositSwap).map((swap) => {
    return [getSwapRowBackendId(swap), swap.id];
  }));

  const matchedBySwapId = new Map<string, ApiActivity[]>();
  const chainActivities: ApiActivity[] = [];
  for (const activity of activities) {
    if (swapRowById.has(activity.id)) continue;
    chainActivities.push(activity);

    const swapIds = new Set(getChainActivityKeys(activity).flatMap((key) => [...(swapIdsByKey.get(key) ?? [])]));
    // The transfer of a Futures deposit names its swap, which may carry no hash of that transfer
    const namedSwapId = depositSwapIdByBackendId.get(activity.extra?.perpsDeposit?.backendSwapId ?? '');
    if (namedSwapId) swapIds.add(namedSwapId);
    // A chain activity claimed by several swap rows stays visible until the backend makes ownership unambiguous
    if (swapIds.size !== 1) continue;
    const [swapId] = swapIds;
    matchedBySwapId.set(swapId, [...(matchedBySwapId.get(swapId) ?? []), activity]);
  }

  const projectedSwaps: ApiSwapActivity[] = [];
  const hiddenById = new Map<string, ApiActivity>();
  const depositById = new Map<string, ApiActivity>();
  for (const swap of swapRows) {
    const sources = matchedBySwapId.get(swap.id) ?? [];
    const isInWindow = window && swap.timestamp >= window.fromTime && swap.timestamp <= window.toTime;
    if (!sources.length && !isInWindow) continue;

    // A Futures deposit is the other way round: the transfer is the activity, and its swap is what stays hidden
    if (getIsPerpsDepositSwap(swap)) {
      projectedSwaps.push(hidePerpsDepositSwap(swap, sources));
      for (const source of sources) {
        if (isPerpsDepositTransfer(source)) depositById.set(source.id, attachPerpsDeposit(source, swap));
      }
      continue;
    }

    // A DEX route that failed in part is not summarized: the summary leaves the feed and the actions stay raw
    if (!swap.cex && !swap.lifi && !swap.layerzero && sources.some(hasFailed)) {
      projectedSwaps.push(buildFailedRouteSummary(swap, sources));
      continue;
    }

    const projectedSwap = buildProjectedSwap(swap, sources);
    projectedSwaps.push(projectedSwap);
    for (const source of sources) {
      hiddenById.set(source.id, {
        ...source,
        shouldHide: true,
        extra: { ...source.extra, reconciliation: projectedSwap.extra!.reconciliation },
      });
    }
  }

  return sortActivities([
    ...projectedSwaps,
    ...chainActivities.map((activity) => (
      hiddenById.get(activity.id)
      ?? depositById.get(activity.id)
      ?? (shouldKeepUnclaimed ? activity : clearSwapProjection(activity))
    )),
  ]);
}

export type ActivityUpdateReconciliation = {
  confirmedActivities: ApiActivity[];
  pendingActivities?: ApiActivity[];
  upsert: ApiActivity[];
  removeIds: string[];
  replacedIds: Record<string, string>;
};

/**
 * Live-update projection. `previous` holds the platform's local and pending rows, `context` the rest of what it
 * shows; `confirmed` and `pending` are the incoming rows (already enriched with backend swap rows where the source
 * fetches them). Swap rows from all of them are candidates, and a visible row the platform already holds becomes a
 * hidden source when an incoming swap row claims it. A row hidden under a swap this update does not know is never
 * touched. Returns the rows to add and the authoritative patch: every incoming row after projection, the swap rows
 * that gained sources, the held rows that got hidden, the previous ids that are replaced by an incoming row, and the
 * ids to remove.
 *
 * With `isProjectedByBackend` the rows come from the backend transport, which has projected them and is the only one
 * to settle its swap rows and to hide activities under them. It knows sources the platform never gets, so a backend
 * swap row projected here again would lose them. Such rows are left as they came, hidden ones included, and only the
 * platform's own local swap rows, which the backend has not seen, are projected.
 */
export function reconcileActivityUpdate(
  previous: readonly ApiActivity[],
  confirmed: readonly ApiActivity[],
  pending?: readonly ApiActivity[],
  context: readonly ApiActivity[] = [],
  { isProjectedByBackend = false }: { isProjectedByBackend?: boolean } = {},
): ActivityUpdateReconciliation {
  const incoming = uniqueById([...(pending ?? []), ...confirmed]);
  const incomingIds = new Set(incoming.map(({ id }) => id));
  const known = uniqueById([...previous, ...context]);
  const held = known.filter(({ id }) => !incomingIds.has(id));
  const swapRows = uniqueSwapRows([...incoming.filter(isSwapRow), ...held.filter(isSwapRow)]);
  const incomingChainRows = incoming.filter((activity) => !isSwapRow(activity));
  const heldVisibleChainRows = held.filter((activity) => !isSwapRow(activity) && activity.shouldHide !== true);
  const chainRows = [...incomingChainRows, ...heldVisibleChainRows];
  // A local row whose swap has a backend row is not among them: the backend row stands for the swap
  const projectedSwapRows = isProjectedByBackend ? swapRows.filter(({ id }) => getIsTxIdLocal(id)) : swapRows;
  const finalSwapRows = isProjectedByBackend
    ? swapRows.filter(({ id }) => !getIsTxIdLocal(id) && incomingIds.has(id))
    : [];

  // Replacements are one to one: an incoming row stands in for at most one previous row
  const replacedIds: Record<string, string> = {};
  const usedNextIds = new Set<string>();
  for (const previousActivity of previous) {
    const replacement = findReplacement(previousActivity, swapRows, incomingChainRows);
    if (!replacement || usedNextIds.has(replacement)) continue;
    replacedIds[previousActivity.id] = replacement;
    usedNextIds.add(replacement);
  }
  const retiredLocalIds = getSupersededLocalTransactionIds(previous, incomingChainRows, replacedIds);

  const previousById = new Map(previous.map((activity) => [activity.id, activity]));
  const previousIdByNextId = new Map(Object.entries(replacedIds).map(([previousId, nextId]) => [nextId, previousId]));
  // The projection below sees no hidden leg the platform holds, so a DEX summary comes out of it knowing only the
  // legs of this update. It is merged with the version the platform holds, or with itself as it arrived.
  const knownVersionById = new Map([...incoming, ...known].map((activity) => [activity.id, activity]));
  // An enriched incoming summary can already know the settled legs while the stored version is still pending.
  for (const activity of incoming.filter(isLegSettledSwapRow)) {
    knownVersionById.set(activity.id, preserveActivityStatusProgress(knownVersionById.get(activity.id), activity));
  }
  const projectedRows = projectSwapActivities(
    chainRows,
    projectedSwapRows,
    { fromTime: 0, toTime: Infinity },
    isProjectedByBackend,
  );
  const projected = (finalSwapRows.length ? sortActivities([...finalSwapRows, ...projectedRows]) : projectedRows)
    .map((activity) => preserveActivityStatusProgress(
      previousById.get(previousIdByNextId.get(activity.id) ?? activity.id),
      activity,
    ))
    .map((activity) => (
      isLegSettledSwapRow(activity)
        ? preserveActivityStatusProgress(knownVersionById.get(activity.id), activity)
        : activity
    ));
  const projectedById = new Map(projected.map((activity) => [activity.id, activity]));
  const project = (activity: ApiActivity) => projectedById.get(activity.id) ?? activity;

  const deposits = getLabeledPerpsDeposits([...previous, ...incoming, ...context]);
  const label = (rows: ApiActivity[]) => labelPerpsDepositActivities(rows, deposits);

  return {
    confirmedActivities: label(confirmed.map(project)),
    pendingActivities: pending && label(pending.map(project)),
    upsert: label(projected.filter((activity) => {
      if (incomingIds.has(activity.id)) return true;
      if (activity === knownVersionById.get(activity.id)) return false;
      if (isSwapRow(activity)) {
        return Boolean(activity.extra?.reconciliation?.hiddenSourceActionIds.length) || activity.shouldHide === true;
      }
      // A held transfer of a Futures deposit is sent again when its swap says something new about it
      return activity.shouldHide === true || Boolean(activity.extra?.perpsDeposit);
    })),
    removeIds: unique([...Object.keys(replacedIds), ...retiredLocalIds]),
    replacedIds,
  };
}

/**
 * A local transaction row is this client's prediction of one action of a trace it submitted, and several of them
 * share the trace's external message hash, so no chain action pairs with them one to one. A finalized trace speaks
 * for the whole message: every prediction still standing under its hash is retired. Local swap rows stay: the backend
 * row replaces them.
 */
function getSupersededLocalTransactionIds(
  previous: readonly ApiActivity[],
  incomingChainRows: readonly ApiActivity[],
  replacedIds: Record<string, string>,
) {
  const finalizedHashes = new Set(unique(incomingChainRows
    .filter(({ status }) => status === 'completed' || status === 'failed')
    .map(({ externalMsgHashNorm }) => normalizeIdentifier(externalMsgHashNorm))));

  return previous.filter((activity) => {
    const hash = normalizeIdentifier(activity.externalMsgHashNorm);
    return activity.kind === 'transaction'
      && getIsTxIdLocal(activity.id)
      && !replacedIds[activity.id]
      && Boolean(hash)
      && finalizedHashes.has(hash);
  }).map(({ id }) => id);
}

function findReplacement(
  previousActivity: ApiActivity,
  swapRows: readonly ApiSwapActivity[],
  chainRows: readonly ApiActivity[],
) {
  if (isSwapRow(previousActivity)) {
    if (!getIsTxIdLocal(previousActivity.id)) return undefined;
    const backendId = getSwapRowBackendId(previousActivity);
    const backendRow = swapRows.find((swap) => getIsBackendSwapId(swap.id) && getSwapRowBackendId(swap) === backendId);
    return backendRow?.id;
  }

  const keys = getChainActivityKeys(previousActivity);
  const matches = chainRows.filter((activity) => {
    return activity.kind === previousActivity.kind
      && activity.id !== previousActivity.id
      && getChainActivityKeys(activity).some((key) => keys.includes(key));
  });
  return matches.length === 1 ? matches[0].id : undefined;
}

/**
 * One row per backend swap id: the backend row wins over the local one, an earlier entry over a later one. The
 * identity of the swap is the union of what every row of it knows: the local row learns the submitted hash before
 * the backend echoes it, and a backend row fetched in that gap must not lose it.
 */
export function uniqueSwapRows(swapRows: readonly ApiSwapActivity[]) {
  const byBackendId = new Map<string, ApiSwapActivity>();
  for (const swap of swapRows) {
    const backendId = getSwapRowBackendId(swap);
    const existing = byBackendId.get(backendId);
    if (!existing) {
      byBackendId.set(backendId, swap);
      continue;
    }
    const isBackendOverLocal = getIsTxIdLocal(existing.id) && getIsBackendSwapId(swap.id);
    const [winner, other] = isBackendOverLocal ? [swap, existing] : [existing, swap];
    const externalMsgHashNorm = winner.externalMsgHashNorm ?? other.externalMsgHashNorm;
    byBackendId.set(backendId, {
      ...winner,
      hashes: unique([...winner.hashes, ...other.hashes]),
      msgHash: winner.msgHash ?? other.msgHash,
      externalMsgHashNorm,
      traceId: getTraceIdOfMessage(externalMsgHashNorm, [winner, other]),
    });
  }
  return [...byBackendId.values()];
}

/** The explorer link opens the trace id and the details loader reads the message hash, so both name one trace */
function getTraceIdOfMessage(externalMsgHashNorm: string | undefined, rows: readonly (ApiActivity | undefined)[]) {
  const key = normalizeIdentifier(externalMsgHashNorm);
  return rows.find((row) => row?.traceId && normalizeIdentifier(row.externalMsgHashNorm) === key)?.traceId;
}

function uniqueById(activities: readonly ApiActivity[]) {
  const byId = new Map<string, ApiActivity>();
  for (const activity of activities) byId.set(activity.id, activity);
  return [...byId.values()];
}

function buildProjectedSwap(swap: ApiSwapActivity, sources: readonly ApiActivity[]): ApiSwapActivity {
  const backendId = getSwapRowBackendId(swap);
  const hiddenSourceActionIds = sources.map(({ id }) => id);
  const legs = sources.filter((source): source is ApiSwapActivity => source.kind === 'swap');
  const status = swap.cex || swap.lifi || swap.layerzero ? swap.status : getDexStatus(swap, sources, legs);
  const toAmount = status === 'completed' && !swap.lifi && !swap.layerzero
    ? getSettledToAmount(swap, legs) ?? swap.toAmount : swap.toAmount;
  // The chain leg paid this fee in the sold token. The backend row only carries the native fee, which is zero.
  const gaslessNetworkFee = getGaslessNetworkFee(legs);
  const reason: ApiActivityReconciliationReason = swap.cex
    ? 'cex-swap'
    : getIsTxIdLocal(swap.id) ? 'local-intent' : 'ton-aggregated-swap';

  // The trace hash lets the details loader read the trace of a DEX summary
  const traceSource = swap.cex ? undefined : sources.find((source) => source.externalMsgHashNorm);
  const externalMsgHashNorm = traceSource?.externalMsgHashNorm ?? swap.externalMsgHashNorm;
  const traceId = getTraceIdOfMessage(externalMsgHashNorm, [traceSource, swap]);

  return {
    ...swap,
    status,
    toAmount,
    ...(gaslessNetworkFee !== undefined && { networkFee: gaslessNetworkFee }),
    shouldHide: undefined,
    ...(externalMsgHashNorm && { externalMsgHashNorm }),
    traceId,
    extra: {
      ...swap.extra,
      ...(gaslessNetworkFee !== undefined && { isGasless: true }),
      ...(legs.length && !swap.cex && {
        mtwAggregator: {
          traceId: parseTxId(legs[0].id).hash,
          swapIds: legs.map(({ id }) => id),
          from: swap.from,
          to: swap.to,
        },
      }),
      reconciliation: {
        operationId: `swap:${backendId}`,
        sourceActionIds: [swap.id, ...hiddenSourceActionIds],
        hiddenSourceActionIds,
        reason,
      },
    },
  };
}

function getGaslessNetworkFee(legs: readonly ApiSwapActivity[]) {
  return legs.find((leg) => leg.extra?.isGasless)?.networkFee;
}

function getDexStatus(
  swap: ApiSwapActivity,
  sources: readonly ApiActivity[],
  legs: readonly ApiSwapActivity[],
): ApiSwapActivity['status'] {
  if (!sources.length) return swap.status;
  if (sources.some(({ status }) => status === 'pending' || status === 'pendingTrusted')) return 'pendingTrusted';
  if (sources.some(({ status }) => status === 'confirmed')) return 'confirmed';
  if (legs.some(({ status }) => status === 'completed')) return 'completed';
  return swap.status;
}

function hasFailed(activity: ApiActivity) {
  return activity.status === 'failed'
    || activity.status === 'expired'
    || (activity.kind === 'transaction' && activity.type === 'bounced');
}

function buildFailedRouteSummary(swap: ApiSwapActivity, sources: readonly ApiActivity[]): ApiSwapActivity {
  return {
    ...swap,
    status: 'failed',
    shouldHide: true,
    extra: {
      ...swap.extra,
      reconciliation: {
        operationId: `swap:${getSwapRowBackendId(swap)}`,
        sourceActionIds: [swap.id, ...sources.map(({ id }) => id)],
        hiddenSourceActionIds: [],
        reason: 'ton-partial-failure-deaggregated',
      },
    },
  };
}

/** The amount the wallet actually received: the target token netted over the swap legs of the trace. */
function getSettledToAmount(swap: ApiSwapActivity, legs: readonly ApiSwapActivity[]) {
  let total = Big(0);
  for (const leg of legs) {
    if (leg.to === swap.to) total = total.add(leg.toAmount);
    if (leg.from === swap.to) total = total.minus(leg.fromAmount);
  }
  return total.gt(0) ? total.toString() : undefined;
}

/**
 * The swap the backend keeps for a Futures deposit never shows: what it says is written on the transfer. A platform
 * that holds the hidden row polls it like any pending swap, and the transfer names it in `backendSwapId` for one
 * that no longer does.
 */
function hidePerpsDepositSwap(swap: ApiSwapActivity, sources: readonly ApiActivity[]): ApiSwapActivity {
  return {
    ...swap,
    shouldHide: true,
    extra: {
      ...swap.extra,
      reconciliation: {
        operationId: `swap:${getSwapRowBackendId(swap)}`,
        sourceActionIds: [swap.id, ...sources.map(({ id }) => id)],
        hiddenSourceActionIds: [],
        reason: 'cex-swap',
      },
    },
  };
}

/**
 * The transfer that pays for the deposit. The other rows of its trace are left as the chain reports them, and so is a
 * row that is hidden.
 */
function isPerpsDepositTransfer(activity: ApiActivity): activity is ApiTransactionActivity {
  return activity.kind === 'transaction' && !activity.isIncoming && activity.shouldHide !== true;
}

/** Writes what the swap of a Futures deposit says on the transfer */
function attachPerpsDeposit(transfer: ApiTransactionActivity, swap: ApiSwapActivity): ApiTransactionActivity {
  const { cex } = swap;
  if (!cex) return transfer;

  return writePerpsDeposit(transfer, {
    backendSwapId: getSwapRowBackendId(swap),
    swapId: cex.transactionId,
    depositAddress: cex.payinAddress,
    ...(cex.payinExtraId && { depositMemo: cex.payinExtraId }),
    status: getPerpsDepositStatus(swap),
  });
}

/**
 * The transfer of a Futures deposit with what is known of the deposit written on it. The transfer keeps the status
 * the chain gave it, which is not the deposit's: the deposit is pending while `extra.perpsDeposit` says so. The two
 * meet at the ends. A deposit the exchange gave up makes the transfer read as failed, since it bought nothing, and a
 * transfer the chain failed never reached the exchange, so its deposit has failed whatever the exchange still waits
 * for. A transfer that already says all of it is returned as it came.
 */
function writePerpsDeposit(transfer: ApiTransactionActivity, deposit: ApiActivityPerpsDeposit): ApiTransactionActivity {
  const perpsDeposit: ApiActivityPerpsDeposit = transfer.status === 'failed' && deposit.status === 'pending'
    ? { ...deposit, status: 'failed' }
    : deposit;
  const status = perpsDeposit.status === 'failed' || perpsDeposit.status === 'refunded' ? 'failed' : transfer.status;
  const current = transfer.extra?.perpsDeposit;

  if (
    transfer.type === 'perps_deposit' && transfer.status === status && current
    && current.backendSwapId === perpsDeposit.backendSwapId
    && current.swapId === perpsDeposit.swapId && current.depositAddress === perpsDeposit.depositAddress
    && current.depositMemo === perpsDeposit.depositMemo && current.status === perpsDeposit.status
  ) {
    return transfer;
  }

  return {
    ...transfer,
    type: 'perps_deposit',
    status,
    extra: { ...transfer.extra, perpsDeposit },
  };
}

function getPerpsDepositStatus({ status, cex }: ApiSwapActivity): ApiActivityPerpsDeposit['status'] {
  if (cex?.status === 'refunded') return 'refunded';
  if (status === 'failed' || status === 'expired' || (cex && PERPS_DEPOSIT_FAILED_CEX_STATUSES.has(cex.status))) {
    return 'failed';
  }
  if (status === 'completed' || cex?.status === 'finished') return 'completed';
  return 'pending';
}

/** A Futures deposit paid through NEAR Intents, named by one hash of its transfer */
export type PerpsDepositSource = {
  hash: string;
  /** Unknown for a deposit that is only known by its hash */
  swap?: ApiActivityPerpsDeposit;
};

/**
 * A Near Intents perps deposit is the origin transfer the backend already named with `depositTxHash`.
 * That value is one hash of the trace: the normalized message hash the wallet knew at submit, or the
 * included transaction (`trace_id`) the chain activity is named by. The rows of a trace carry both,
 * and a hash on any of them names the whole trace, the same way a Near Intents swap row claims every
 * chain row that shares one of its hashes. A row already hidden under a swap keeps that projection.
 * A labeled row also gets the swap of its deposit, where a source names it, and a row named by the journal alone
 * takes the swap the backend keeps from a source that names it.
 */
export function labelPerpsDepositActivities(
  activities: readonly ApiActivity[],
  deposits: readonly PerpsDepositSource[],
): ApiActivity[] {
  const swapByHash = new Map<string, ApiActivityPerpsDeposit | undefined>();
  for (const { hash, swap } of deposits) {
    const key = normalizeIdentifier(hash);
    if (key) swapByHash.set(key, pickFullerDeposit(swap, swapByHash.get(key)));
  }

  if (!swapByHash.size) return activities as ApiActivity[];

  // A row that shares one known hash contributes the rest of its trace, so the message hash stored at
  // submit reaches the transaction the activity id is built from, and the other way round.
  let grew = true;
  while (grew) {
    grew = false;
    for (const activity of activities) {
      if (activity.kind !== 'transaction') continue;
      const keys = activityTraceHashes(activity);
      if (!keys.some((key) => swapByHash.has(key))) continue;
      const swap = findSwap(keys, swapByHash);
      for (const key of keys) {
        // A known hash is revisited only to learn what another hash of its trace says more of
        if (swapByHash.has(key) && pickFullerDeposit(swapByHash.get(key), swap) === swapByHash.get(key)) continue;
        swapByHash.set(key, swap);
        grew = true;
      }
    }
  }

  const matchedIds = new Set(activities.flatMap((activity) => (
    isPerpsDepositCandidate(activity) && activityTraceHashes(activity).some((key) => swapByHash.has(key))
      ? [activity.id]
      : []
  )));

  if (!matchedIds.size) return activities as ApiActivity[];

  return activities.map((activity) => {
    if (activity.kind !== 'transaction' || !matchedIds.has(activity.id)) return activity;
    const perpsDeposit = findSwap(activityTraceHashes(activity), swapByHash);
    if (perpsDeposit) return writePerpsDeposit(activity, perpsDeposit);
    return activity.type === 'perps_deposit' ? activity : { ...activity, type: 'perps_deposit' };
  });
}

function findSwap(keys: readonly string[], swapByHash: ReadonlyMap<string, ApiActivityPerpsDeposit | undefined>) {
  return keys.map((key) => swapByHash.get(key)).reduce(pickFullerDeposit, undefined);
}

/**
 * Of two things known about one deposit, the one that names the swap the backend keeps says more: the journal names
 * the exchange alone. Otherwise the first holds.
 */
function pickFullerDeposit(first?: ApiActivityPerpsDeposit, second?: ApiActivityPerpsDeposit) {
  if (!first || !second) return first ?? second;
  return !first.backendSwapId && second.backendSwapId ? second : first;
}

/** The hashes one trace row already carries: its message, its root transaction and its own id. */
function activityTraceHashes(activity: ApiActivity) {
  return unique([
    activity.traceId,
    activity.externalMsgHashNorm,
    parseTxId(activity.id).hash,
  ].map(normalizeIdentifier));
}

/** A row the journal alone has named still takes the swap that a row of its trace names */
function isPerpsDepositCandidate(activity: ApiActivity): activity is ApiTransactionActivity {
  return isPerpsDepositTransfer(activity)
    && (activity.type !== 'perps_deposit' || !activity.extra?.perpsDeposit?.backendSwapId);
}

/** The deposits the rows already labeled stand for, so that a row that replaces one of them takes its place */
function getLabeledPerpsDeposits(activities: readonly ApiActivity[]): PerpsDepositSource[] {
  return activities.flatMap((activity) => (
    activity.kind === 'transaction' && activity.type === 'perps_deposit'
      ? getChainActivityKeys(activity).map((hash) => ({ hash, swap: activity.extra?.perpsDeposit }))
      : []
  ));
}

function clearSwapProjection(activity: ApiActivity): ApiActivity {
  const reason = activity.extra?.reconciliation?.reason;
  if (reason !== 'cex-swap' && reason !== 'ton-aggregated-swap' && reason !== 'local-intent') return activity;

  const { reconciliation, mtwAggregator, ...extra } = activity.extra!;
  return {
    ...activity,
    shouldHide: activity.extra?.isOurSwapFee ? true : undefined,
    extra: Object.keys(extra).length ? extra : undefined,
  };
}

function unique(values: readonly (string | undefined)[]) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}
