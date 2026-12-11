import type { ApiPerpsActivityPageRequest, ApiPerpsAssetActivity, ApiPerpsPositionSide } from '../types';

import { Big } from '../../lib/big.js';
import {
  formatHyperliquidDecimal,
  postHyperliquidInfo,
  readHyperliquidRecords,
} from './hyperliquidInfo';
import { getPerpsAssets } from './perpsAssets';

const POSITION_EPS = 1e-12;
const DEFAULT_ACTIVITY_LIMIT = 50;
const MAX_ACTIVITY_LIMIT = 100;
/** A deposit is attached only when it was booked within the bridge wait before the fill. */
const DEPOSIT_LEDGER_WINDOW_MS = 180_000;
/** A withdraw is booked after the fill. Five minutes covers the flat wait plus the withdraw read. */
const WITHDRAW_LEDGER_WINDOW_MS = 5 * 60_000;
/** TWAP fills carry an all-zero hash, which the explorer cannot open. */
const EMPTY_HASH_REGEX = /^(0x)?0*$/;
const DEPOSIT_LEDGER_TYPES = new Set(['deposit', 'cDeposit']);
const WITHDRAW_LEDGER_TYPES = new Set(['withdraw', 'withdrawal', 'sendToEvm']);

type ActivityKind = ApiPerpsAssetActivity['kind'];

type PositionState = {
  signed: number;
  avgEntry: number;
  /** Set only when this response still contains the opening fill. */
  openedAt?: number;
};

type BuiltTrade = Omit<ApiPerpsAssetActivity, 'dex' | 'coin'> & { coin: string };

/**
 * Fills grouped into activities, newest first. A deposit is attached only from before the fill,
 * a withdrawal only from after it.
 */
export function buildHyperliquidActivities(params: {
  /** The account the fills belong to */
  address: string;
  fills: Array<Record<string, unknown>>;
  ledgerUpdates?: Array<Record<string, unknown>>;
  listedAssetIds: ReadonlySet<string>;
}): ApiPerpsAssetActivity[] {
  const activities = buildTrades(params.fills, params.listedAssetIds, params.address);
  const usedLedger = new Set<number>();
  const ledger = params.ledgerUpdates ?? [];

  const merged = activities.map((activity) => {
    let next = activity;
    if ((next.kind === 'open' || next.kind === 'increase') && !next.deposit) {
      const entry = takeDirectionalLedger(ledger, usedLedger, next.timestamp, DEPOSIT_LEDGER_TYPES, 'before');
      if (entry) next = overlayLedger(next, entry, 'deposit');
    }

    // A liquidation withdraws nothing, so a withdrawal booked after one belongs to a later trade
    if ((next.kind === 'reduce' || next.kind === 'close') && !next.isLiquidation && !next.withdrawal) {
      const entry = takeDirectionalLedger(ledger, usedLedger, next.timestamp, WITHDRAW_LEDGER_TYPES, 'after');
      if (entry) next = overlayLedger(next, entry, 'withdraw');
    }
    return next;
  });

  return merged.sort((left, right) => {
    const time = right.timestamp - left.timestamp;

    if (time !== 0) return time;

    return right.id.localeCompare(left.id);
  });
}

export function paginateHyperliquidActivities(
  activities: ApiPerpsAssetActivity[],
  cursor: string | undefined,
  limit = DEFAULT_ACTIVITY_LIMIT,
): { activities: ApiPerpsAssetActivity[]; nextCursor?: string } {
  const pageSize = Math.min(Math.max(1, limit), MAX_ACTIVITY_LIMIT);
  const parsed = parseActivityCursor(cursor);

  const after = parsed
    ? activities.filter((activity) => {
      if (activity.timestamp < parsed.timestamp) return true;
      if (activity.timestamp > parsed.timestamp) return false;

      return activity.id.localeCompare(parsed.id) < 0;
    })
    : activities;

  const page = after.slice(0, pageSize + 1);
  const hasMore = page.length > pageSize;
  const items = hasMore ? page.slice(0, pageSize) : page;
  const last = items[items.length - 1];

  return {
    activities: items,
    ...(hasMore && last ? { nextCursor: `${last.timestamp}:${encodeURIComponent(last.id)}` } : {}),
  };
}

/**
 * Fills and non-funding ledger updates from Hyperliquid, mapped into the activities snapshot.
 * Journal rows — failed trades, Near Intents origin hashes, build context — are not part of this read.
 */
export async function fetchHyperliquidActivities(
  address: string,
  query: ApiPerpsActivityPageRequest = {},
  source?: 'public',
): Promise<{ address: string; activities: ApiPerpsAssetActivity[]; nextCursor?: string }> {
  const fillsBody = buildFillsBody(address, query);

  const [fillsPayload, ledgerPayload, assets] = await Promise.all([
    postHyperliquidInfo(fillsBody, source),
    postHyperliquidInfo(buildLedgerBody(address, query), source),
    getPerpsAssets(),
  ]);

  const listedAssetIds = new Set((assets.assetsByChain.hyperliquid ?? []).map((asset) => asset.id));
  const built = buildHyperliquidActivities({
    address,
    fills: orderFillsOldestFirst(fillsBody, readHyperliquidRecords(fillsPayload)),
    ledgerUpdates: readHyperliquidRecords(ledgerPayload),
    listedAssetIds,
  });

  const page = paginateHyperliquidActivities(built, query.cursor, query.limit);

  return { address, ...page };
}

function buildFillsBody(address: string, query: ApiPerpsActivityPageRequest): Record<string, unknown> {
  if (query.startTime !== undefined || query.endTime !== undefined) {
    return {
      type: 'userFillsByTime',
      user: address,
      startTime: query.startTime ?? 0,
      ...(query.endTime !== undefined ? { endTime: query.endTime } : {}),
    };
  }

  return { type: 'userFills', user: address };
}

function buildLedgerBody(address: string, query: ApiPerpsActivityPageRequest): Record<string, unknown> {
  return {
    type: 'userNonFundingLedgerUpdates',
    user: address,
    ...(query.startTime !== undefined ? { startTime: query.startTime } : {}),
    ...(query.endTime !== undefined ? { endTime: query.endTime } : {}),
  };
}

/**
 * `userFills` lists fills from the newest one and `userFillsByTime` from the oldest one, within a block too.
 * Fills of one block share their time, so this order is the only record of how they were executed.
 */
function orderFillsOldestFirst(
  body: Record<string, unknown>,
  fills: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return body.type === 'userFills' ? [...fills].reverse() : fills;
}

function buildTrades(
  fills: Array<Record<string, unknown>>,
  listedAssetIds: ReadonlySet<string>,
  address: string,
): ApiPerpsAssetActivity[] {
  const groups = groupFillsByOrder(fills);
  const positions = new Map<string, PositionState>();
  const trades: BuiltTrade[] = [];
  const usedIds = new Set<string>();

  for (const group of groups) {
    const coin = readFillCoin(group[0]);

    const built = buildTradeFromFills(group, positions.get(coin), listedAssetIds, address);
    built.trade.id = buildUniqueTradeId(built.trade, usedIds);
    usedIds.add(built.trade.id);
    trades.push(built.trade);

    if (built.position) positions.set(coin, built.position);

    else positions.delete(coin);
  }

  return trades.map(buildActivity);
}

function buildActivity(trade: BuiltTrade): ApiPerpsAssetActivity {
  const { coin, ...rest } = trade;
  return { ...rest, coin, dex: readPerpsDex(coin) };
}

function readPerpsDex(coin: string): string {
  const colon = coin.indexOf(':');
  return colon <= 0 ? '' : coin.slice(0, colon);
}

function readPerpsSymbol(coin: string): string {
  const colon = coin.lastIndexOf(':');
  if (colon === -1) return coin;

  return coin.slice(colon + 1) || coin;
}

function buildAssetId(coin: string): string {
  if (coin.startsWith('hyperliquid:')) return coin;

  const dex = readPerpsDex(coin);
  return `hyperliquid:${dex === '' ? 'hl' : dex}:${readPerpsSymbol(coin)}`;
}

function readListedAssetId(coin: string, listedAssetIds: ReadonlySet<string>): string | undefined {
  if (coin === '') return undefined;
  const assetId = buildAssetId(coin);

  return listedAssetIds.has(assetId) ? assetId : undefined;
}

function readNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;

  if (typeof value === 'string' && value !== '') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }

  return Number.NaN;
}

function readOptionalNumber(value: unknown): number | undefined {
  const parsed = readNumber(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function readFillCoin(fill: Record<string, unknown>): string {
  return typeof fill.coin === 'string' ? fill.coin : '';
}

function readFillTime(fill: Record<string, unknown>): number {
  return typeof fill.time === 'number' && Number.isFinite(fill.time) ? fill.time : 0;
}

function readFillOrderId(fill: Record<string, unknown>): number | undefined {
  return typeof fill.oid === 'number' && Number.isInteger(fill.oid) ? fill.oid : undefined;
}

function readFillId(fill: Record<string, unknown>): number | undefined {
  return typeof fill.tid === 'number' && Number.isInteger(fill.tid) ? fill.tid : undefined;
}

function readFillHash(fill: Record<string, unknown>): string | undefined {
  return typeof fill.hash === 'string' && !EMPTY_HASH_REGEX.test(fill.hash) ? fill.hash : undefined;
}

function isBuy(fill: Record<string, unknown>): boolean {
  return fill.side === 'B';
}

function readFillSize(fill: Record<string, unknown>): number {
  const size = readNumber(fill.sz);
  return Number.isFinite(size) ? Math.abs(size) : 0;
}

function readSignedStart(fill: Record<string, unknown>): number {
  const start = readNumber(fill.startPosition);
  return Number.isFinite(start) ? start : 0;
}

function readSignedDelta(fill: Record<string, unknown>): number {
  const size = readFillSize(fill);
  return isBuy(fill) ? size : -size;
}

function readSignedAfter(fill: Record<string, unknown>): number {
  return readSignedStart(fill) + readSignedDelta(fill);
}

/**
 * Hyperliquid puts the `liquidation` payload on the fills of both sides of a liquidation, and on the fills of an
 * account it deleverages, so a payload that names another account does not mark a liquidation of this one.
 */
function isLiquidationFill(fill: Record<string, unknown>, address: string): boolean {
  const liquidatedUser = (fill.liquidation as Record<string, unknown> | undefined)?.liquidatedUser;
  if (typeof liquidatedUser === 'string') return liquidatedUser.toLowerCase() === address.toLowerCase();

  return Boolean(fill.liquidation) || (typeof fill.dir === 'string' && /liquidat/i.test(fill.dir));
}

function readSide(signed: number): ApiPerpsPositionSide {
  return signed < 0 ? 'short' : 'long';
}

function isNearlyZero(value: number): boolean {
  return Math.abs(value) < POSITION_EPS;
}

/**
 * A `liquidation` ends the position. Hyperliquid liquidates a position above 100k USDC in steps of 20%, and a thin
 * book may fill a liquidation order only in part, so a liquidation fill that leaves the position open is a `reduce`.
 */
function classifyTradeKind(before: number, after: number, liquidation: boolean): ActivityKind {
  if (isNearlyZero(before)) return 'open';
  if (isNearlyZero(after) || Math.sign(before) !== Math.sign(after)) return liquidation ? 'liquidation' : 'close';
  if (Math.abs(after) > Math.abs(before)) return 'increase';
  return 'reduce';
}

function buildTradeId(params: { orderId?: number; fillIds?: number[]; fallback: string }): string {
  if (params.orderId !== undefined) return `oid:${params.orderId}`;
  if (params.fillIds && params.fillIds.length > 0) return `tid:${params.fillIds.join(',')}`;
  return params.fallback;
}

function readVolumeWeightedPrice(sizePx: Array<{ size: number; px: number }>): number | undefined {
  let notional = 0;
  let size = 0;
  for (const fill of sizePx) {
    if (!(fill.size > 0) || !Number.isFinite(fill.px)) continue;
    notional += fill.size * fill.px;
    size += fill.size;
  }
  if (size <= 0) return undefined;
  return notional / size;
}

function splitFlipFill(fill: Record<string, unknown>): Array<Record<string, unknown>> {
  const before = readSignedStart(fill);
  const after = readSignedAfter(fill);
  if (isNearlyZero(before) || isNearlyZero(after) || Math.sign(before) === Math.sign(after)) return [fill];

  const closeSize = Math.abs(before);
  const openSize = Math.abs(after);
  return [
    { ...fill, sz: String(closeSize), startPosition: String(before) },
    { ...fill, sz: String(openSize), startPosition: '0', closedPnl: '0' },
  ];
}

/**
 * Puts the fills in the order they were executed. The input is already oldest first, so within a block that order
 * is the execution order. Each fill then has to start where the previous fill of the same coin ended.
 */
function arrangeFills(fills: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const oldestFirst = [...fills].sort((left, right) => readFillTime(left) - readFillTime(right));
  const result: Array<Record<string, unknown>> = [];
  const positionByCoin = new Map<string, Big>();
  let blockStart = 0;

  while (blockStart < oldestFirst.length) {
    const time = readFillTime(oldestFirst[blockStart]);
    let blockEnd = blockStart;
    while (blockEnd < oldestFirst.length && readFillTime(oldestFirst[blockEnd]) === time) blockEnd++;

    const fillsByCoin = new Map<string, Array<Record<string, unknown>>>();
    for (const fill of oldestFirst.slice(blockStart, blockEnd)) {
      const coinFills = fillsByCoin.get(readFillCoin(fill));
      if (coinFills) {
        coinFills.push(fill);
      } else {
        fillsByCoin.set(readFillCoin(fill), [fill]);
      }
    }

    for (const [coin, coinFills] of fillsByCoin) {
      const chain = orderFillsByPosition(coinFills, positionByCoin.get(coin));
      const positionAfter = readDecimalAfter(chain[chain.length - 1]);
      if (positionAfter) {
        positionByCoin.set(coin, positionAfter);
      } else {
        positionByCoin.delete(coin);
      }
      result.push(...chain);
    }

    blockStart = blockEnd;
  }

  return result;
}

/**
 * Orders the fills of one coin so the next fill starts where the previous one ended.
 * When the position before the block is unknown, the first fill is the one that no other fill ends at.
 */
function orderFillsByPosition(
  fills: Array<Record<string, unknown>>,
  positionBefore: Big | undefined,
): Array<Record<string, unknown>> {
  const remaining = fills.map((fill) => ({
    fill,
    start: readDecimal(fill.startPosition),
    after: readDecimalAfter(fill),
  }));

  const chain: Array<Record<string, unknown>> = [];
  let position = positionBefore;

  while (remaining.length > 0) {
    const current = position;
    let index = current === undefined
      ? -1
      : remaining.findIndex(({ start }) => isSamePosition(start, current));
    if (index < 0) {
      index = remaining.findIndex((link) => !remaining.some((other) => (
        other !== link && isSamePosition(other.after, link.start)
      )));
    }
    const [next] = remaining.splice(Math.max(index, 0), 1);
    chain.push(next.fill);
    position = next.after;
  }

  return chain;
}

function readDecimalAfter(fill: Record<string, unknown>): Big | undefined {
  const start = readDecimal(fill.startPosition);
  const size = readDecimal(fill.sz)?.abs();

  if (!start || !size) return undefined;

  return isBuy(fill) ? start.plus(size) : start.minus(size);
}

function readDecimal(value: unknown): Big | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;

  try {
    return Big(value);
  } catch {
    return undefined;
  }
}

function isSamePosition(position?: Big, other?: Big): boolean {
  return position !== undefined && other !== undefined && position.eq(other);
}

function groupFillsByOrder(fills: Array<Record<string, unknown>>): Array<Array<Record<string, unknown>>> {
  const ordered = arrangeFills(fills);
  const groups: Array<Array<Record<string, unknown>>> = [];
  let current: Array<Record<string, unknown>> = [];
  let currentKey: string | undefined;

  const flush = () => {
    if (current.length > 0) {
      groups.push(current);
      current = [];
    }
  };

  for (const fill of ordered) {
    const orderId = readFillOrderId(fill);
    const key = orderId !== undefined ? `${readFillCoin(fill)}:${orderId}` : undefined;
    if (key === undefined || key !== currentKey) {
      flush();
      currentKey = key;
    }
    current.push(fill);
  }
  flush();

  return groups.flatMap((group) => {
    const expanded = group.flatMap(splitFlipFill);
    const pieces: Array<Array<Record<string, unknown>>> = [];
    let piece: Array<Record<string, unknown>> = [];

    for (const fill of expanded) {
      if (piece.length > 0 && isNearlyZero(readSignedStart(fill))) {
        pieces.push(piece);
        piece = [];
      }
      piece.push(fill);
    }
    if (piece.length > 0) pieces.push(piece);
    return pieces;
  });
}

function buildTradeFromFills(
  fills: Array<Record<string, unknown>>,
  position: PositionState | undefined,
  listedAssetIds: ReadonlySet<string>,
  address: string,
): { trade: BuiltTrade; position: PositionState | undefined } {
  const first = fills[0];
  const last = fills[fills.length - 1];
  const before = readSignedStart(first);
  const after = readSignedAfter(last);
  const liquidation = fills.some((fill) => isLiquidationFill(fill, address));
  const kind = classifyTradeKind(before, after, liquidation);
  const coin = readFillCoin(first);

  const side = kind === 'open' || kind === 'increase'
    ? readSide(isNearlyZero(after) ? readSignedDelta(first) : after)
    : readSide(isNearlyZero(before) ? readSignedDelta(first) : before);

  const sizePx = fills.map((fill) => ({ size: readFillSize(fill), px: readNumber(fill.px) }));

  const size = sizePx.reduce((sum, fill) => sum + fill.size, 0);

  const fillPrice = readVolumeWeightedPrice(sizePx);
  const fillIds = fills.map(readFillId).filter((tid): tid is number => tid !== undefined);
  const txHash = fills.map(readFillHash).find((hash) => hash !== undefined);
  const orderId = readFillOrderId(first);
  const timestamp = readFillTime(last);

  const realizedPnl = fills.reduce((sum, fill) => sum + (readOptionalNumber(fill.closedPnl) ?? 0), 0);
  // A fee of zero is a known fee, which the net result of the trade needs
  const hasTradingFee = fills.some((fill) => readOptionalNumber(fill.fee) !== undefined);
  const tradingFee = fills.reduce((sum, fill) => sum + (readOptionalNumber(fill.fee) ?? 0), 0);
  const builderFee = fills.reduce((sum, fill) => sum + (readOptionalNumber(fill.builderFee) ?? 0), 0);

  let nextPosition: PositionState | undefined;
  let entryPrice: number | undefined;
  let exitPrice: number | undefined;
  let positionOpenedAt = position?.openedAt;

  if (kind === 'open' || kind === 'increase') {
    entryPrice = fillPrice;
    const prevAbs = Math.abs(before);
    const newAbs = Math.abs(after);
    const prevEntry = position?.avgEntry ?? 0;

    const avgEntry = newAbs > 0 && fillPrice !== undefined
      ? (prevAbs * prevEntry + size * fillPrice) / newAbs
      : fillPrice ?? prevEntry;

    const openedAt = kind === 'open' ? timestamp : position?.openedAt;
    // The entry price of a position opened before these fills is unknown, and an increase does not make it known
    nextPosition = kind === 'increase' && !position
      ? undefined
      : { signed: after, avgEntry, ...(openedAt !== undefined ? { openedAt } : {}) };
    positionOpenedAt = openedAt;
  } else {
    exitPrice = fillPrice;
    entryPrice = position?.avgEntry;
    positionOpenedAt = position?.openedAt;
    nextPosition = kind === 'reduce' && position ? { ...position, signed: after } : undefined;
  }

  const priceForNotional = (kind === 'open' || kind === 'increase' ? entryPrice : exitPrice) ?? fillPrice;
  const notional = priceForNotional !== undefined ? size * priceForNotional : undefined;
  const fees = {
    ...(hasTradingFee ? { trading: formatHyperliquidDecimal(tradingFee) } : {}),
    ...(builderFee ? { builder: formatHyperliquidDecimal(builderFee) } : {}),
  };

  const trade: BuiltTrade = {
    id: buildTradeId({ orderId, fillIds, fallback: `${coin}:${timestamp}` }),
    ...(orderId !== undefined ? { orderId } : {}),
    ...(fillIds.length > 0 ? { fillIds } : {}),
    ...(txHash !== undefined ? { txHash } : {}),
    assetId: readListedAssetId(coin, listedAssetIds),
    kind,
    ...(liquidation && kind === 'reduce' ? { isLiquidation: true } : {}),
    side,
    timestamp,
    ...(entryPrice !== undefined ? { entryPrice: formatHyperliquidDecimal(entryPrice) } : {}),
    ...(exitPrice !== undefined ? { exitPrice: formatHyperliquidDecimal(exitPrice) } : {}),
    ...(size > 0 ? { size: formatHyperliquidDecimal(size) } : {}),
    ...(notional !== undefined ? { notional: formatHyperliquidDecimal(notional) } : {}),
    ...(realizedPnl !== 0 || kind === 'close' || kind === 'reduce' || kind === 'liquidation'
      ? { realizedPnl: formatHyperliquidDecimal(realizedPnl) }
      : {}),
    ...(Object.keys(fees).length > 0 ? { fees } : {}),
    ...(positionOpenedAt !== undefined ? { positionOpenedAt } : {}),
    ...((kind === 'increase' || kind === 'reduce')
      ? {
        positionSizeBefore: formatHyperliquidDecimal(Math.abs(before)) ?? '0',
        positionSizeAfter: formatHyperliquidDecimal(Math.abs(after)) ?? '0',
      }
      : {}),
    coin,
  };

  return { trade, position: nextPosition };
}

/**
 * One order makes several trades when it flips the position, or when another order fills between its fills.
 * A repeated id takes the id of its first fill, and a counter keeps the two sides of a flip apart.
 */
function buildUniqueTradeId(trade: BuiltTrade, usedIds: ReadonlySet<string>): string {
  if (!usedIds.has(trade.id)) return trade.id;

  const base = trade.fillIds?.length ? `${trade.id}:tid:${trade.fillIds[0]}` : trade.id;
  let id = base;
  for (let copy = 2; usedIds.has(id); copy++) id = `${base}:${copy}`;
  return id;
}

function readLedgerType(entry: Record<string, unknown>): string {
  const delta = entry.delta;
  if (!delta || typeof delta !== 'object') return '';
  const type = (delta as Record<string, unknown>).type;
  return typeof type === 'string' ? type : '';
}

function readLedgerAmount(entry: Record<string, unknown>): number | undefined {
  const delta = entry.delta;
  if (!delta || typeof delta !== 'object') return undefined;
  const record = delta as Record<string, unknown>;
  return readOptionalNumber(record.usdc) ?? readOptionalNumber(record.amount);
}

function readLedgerFee(entry: Record<string, unknown>): number | undefined {
  const delta = entry.delta;
  if (!delta || typeof delta !== 'object') return undefined;
  return readOptionalNumber((delta as Record<string, unknown>).fee);
}

function readLedgerHash(entry: Record<string, unknown>): string | undefined {
  return typeof entry.hash === 'string' && entry.hash !== '' ? entry.hash : undefined;
}

function readLedgerTime(entry: Record<string, unknown>): number {
  return typeof entry.time === 'number' && Number.isFinite(entry.time) ? entry.time : 0;
}

function takeDirectionalLedger(
  entries: Array<Record<string, unknown>>,
  used: Set<number>,
  timestamp: number,
  types: ReadonlySet<string>,
  side: 'before' | 'after',
): Record<string, unknown> | undefined {
  let best: { index: number; entry: Record<string, unknown>; distance: number } | undefined;

  entries.forEach((entry, index) => {
    if (used.has(index) || !types.has(readLedgerType(entry))) return;
    const time = readLedgerTime(entry);
    const distance = side === 'before' ? timestamp - time : time - timestamp;
    const limit = side === 'before' ? DEPOSIT_LEDGER_WINDOW_MS : WITHDRAW_LEDGER_WINDOW_MS;
    if (distance < 0 || distance > limit) return;
    if (!best || distance < best.distance) best = { index, entry, distance };
  });

  if (!best) return undefined;
  used.add(best.index);
  return best.entry;
}

function overlayLedger(
  trade: ApiPerpsAssetActivity,
  entry: Record<string, unknown>,
  kind: 'deposit' | 'withdraw',
): ApiPerpsAssetActivity {
  const amount = readLedgerAmount(entry);
  const fee = readLedgerFee(entry);
  const hash = readLedgerHash(entry);

  if (kind === 'deposit') {
    if (trade.deposit || amount === undefined) return trade;
    const bridgeFee = fee ?? 0;
    const credited = amount;
    const gross = credited + bridgeFee;
    return {
      ...trade,
      ...(trade.kind === 'increase' ? { transferredAmount: formatHyperliquidDecimal(credited) ?? '0' } : {}),
      deposit: {
        grossAmount: formatHyperliquidDecimal(gross) ?? '0',
        bridgeFee: formatHyperliquidDecimal(bridgeFee) ?? '0',
        creditedAmount: formatHyperliquidDecimal(credited) ?? '0',
        ...(hash !== undefined ? { txHash: hash } : {}),
      },
      fees: {
        ...trade.fees,
        ...(bridgeFee ? { bridge: formatHyperliquidDecimal(bridgeFee) } : {}),
      },
    };
  }

  if (trade.withdrawal || amount === undefined) return trade;
  const bridgeFee = fee ?? 0;
  const received = Math.max(0, amount - bridgeFee);

  return {
    ...trade,
    ...(trade.kind === 'reduce' ? { transferredAmount: formatHyperliquidDecimal(amount) ?? '0' } : {}),
    withdrawal: {
      amount: formatHyperliquidDecimal(amount) ?? '0',
      bridgeFee: formatHyperliquidDecimal(bridgeFee) ?? '0',
      receivedAmount: formatHyperliquidDecimal(received) ?? '0',
      status: 'completed',
      ...(hash !== undefined ? { txHash: hash } : {}),
    },
    fees: {
      ...trade.fees,
      ...(bridgeFee ? { bridge: formatHyperliquidDecimal(bridgeFee) } : {}),
    },
  };
}

function parseActivityCursor(cursor: string | undefined): { timestamp: number; id: string } | undefined {
  if (!cursor) return undefined;
  const separator = cursor.indexOf(':');
  if (separator <= 0) return undefined;
  const timestamp = Number.parseInt(cursor.slice(0, separator), 10);
  if (!Number.isFinite(timestamp)) return undefined;

  try {
    return { timestamp, id: decodeURIComponent(cursor.slice(separator + 1)) };
  } catch {
    return undefined;
  }
}
