import type { ApiPerpsGetAssetsResult } from '../types';

import { HYPERLIQUID_INFO_URL } from '../../config';
import { fetchJson } from '../../util/fetch';
import {
  buildHyperliquidActivities,
  fetchHyperliquidActivities,
  paginateHyperliquidActivities,
} from './hyperliquidActivities';
import { getPerpsAssets } from './perpsAssets';

jest.mock('../../util/fetch', () => ({ fetchJson: jest.fn() }));
jest.mock('./perpsAssets', () => ({ getPerpsAssets: jest.fn() }));

const BTC = 'hyperliquid:hl:BTC';
const LISTED = new Set([BTC, 'hyperliquid:xyz:TSLA']);
// Hyperliquid reports addresses in lower case, and the address of the account can be checksummed
const ADDRESS = '0xUser';

function fill(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    coin: 'BTC', px: '100', sz: '1', side: 'B', time: 1_000, startPosition: '0',
    dir: 'Open Long', closedPnl: '0', oid: 11, tid: 101, fee: '0.02',
    ...overrides,
  };
}

function byId<T extends { id: string }>(activities: T[]) {
  return Object.fromEntries(activities.map((activity) => [activity.id, activity])) as Record<string, T>;
}

test('classifies open, increase, reduce and close and keeps positionOpenedAt', () => {
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 1, tid: 1 }),
      fill({ time: 200, oid: 2, tid: 2, startPosition: '1', sz: '1', dir: 'Open Long' }),
      fill({
        time: 300, oid: 3, tid: 3, side: 'A', startPosition: '2', sz: '0.5',
        dir: 'Close Long', closedPnl: '5', px: '110',
      }),
      fill({
        time: 400, oid: 4, tid: 4, side: 'A', startPosition: '1.5', sz: '1.5',
        dir: 'Close Long', closedPnl: '3', px: '108',
      }),
    ],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect(activities.map((activity) => activity.kind)).toEqual(['close', 'reduce', 'increase', 'open']);
  expect(trades['oid:1']).toMatchObject({ side: 'long', assetId: BTC, entryPrice: '100', positionOpenedAt: 100 });
  expect(trades['oid:2']).toMatchObject({ kind: 'increase', positionSizeBefore: '1', positionSizeAfter: '2' });
  expect(trades['oid:3']).toMatchObject({
    positionSizeBefore: '2', positionSizeAfter: '1.5', exitPrice: '110', realizedPnl: '5',
  });
  expect(trades['oid:4']).toMatchObject({ kind: 'close', positionOpenedAt: 100, fees: { trading: '0.02' } });
});

test('groups multiple fills of one order and splits a flip into close then open', () => {
  const grouped = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ oid: 9, tid: 1, sz: '0.4', time: 10 }),
      fill({ oid: 9, tid: 2, sz: '0.6', startPosition: '0.4', time: 11 }),
    ],
    listedAssetIds: LISTED,
  });
  expect(grouped).toHaveLength(1);
  expect(grouped[0]).toMatchObject({ kind: 'open', size: '1', fillIds: [1, 2] });

  const flipped = byId(buildHyperliquidActivities({
    address: ADDRESS,
    fills: [fill({
      oid: 8, tid: 3, side: 'A', startPosition: '1', sz: '2', time: 50, dir: 'Long > Short',
    })],
    listedAssetIds: LISTED,
  }));
  expect(flipped['oid:8']).toMatchObject({ kind: 'close', side: 'long', size: '1' });
  expect(flipped['oid:8:tid:3']).toMatchObject({ kind: 'open', side: 'short', size: '1' });
});

test('keeps the first transaction hash of a trade and none for a TWAP trade', () => {
  const firstHash = `0x${'a'.repeat(64)}`;
  const trades = byId(buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ oid: 5, tid: 1, sz: '0.4', time: 10, hash: firstHash }),
      fill({ oid: 5, tid: 2, sz: '0.6', startPosition: '0.4', time: 11, hash: `0x${'b'.repeat(64)}` }),
      fill({ oid: 6, tid: 3, startPosition: '1', time: 20, hash: `0x${'0'.repeat(64)}` }),
    ],
    listedAssetIds: LISTED,
  }));

  expect(trades['oid:5'].txHash).toBe(firstHash);
  expect(trades['oid:6'].txHash).toBeUndefined();
});

test('orders fills of one block by the position they start from', () => {
  const trades = byId(buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 1, tid: 950, side: 'A', sz: '0.00067', dir: 'Open Short' }),
      fill({ time: 200, oid: 2, tid: 718, side: 'A', sz: '0.00016', startPosition: '-0.00067', dir: 'Open Short' }),
      fill({ time: 300, oid: 3, tid: 961, side: 'B', sz: '0.00049', startPosition: '-0.00083', dir: 'Close Short' }),
      fill({ time: 300, oid: 3, tid: 646, side: 'B', sz: '0.00034', startPosition: '-0.00034', dir: 'Close Short' }),
      fill({ time: 400, oid: 4, tid: 403, sz: '0.00113', startPosition: '0.00019' }),
      fill({ time: 400, oid: 4, tid: 629, sz: '0.00019', startPosition: '0' }),
    ],
    listedAssetIds: LISTED,
  }));

  expect(trades['oid:1'].kind).toBe('open');
  expect(trades['oid:2'].kind).toBe('increase');
  expect(trades['oid:3']).toMatchObject({ kind: 'close', size: '0.00083' });
  expect(trades['oid:4']).toMatchObject({ kind: 'open', size: '0.00132' });
});

test('links large positions exactly', () => {
  const trades = byId(buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 2, tid: 2, sz: '1', startPosition: '97407351.355080' }),
      fill({
        time: 100, oid: 1, tid: 1, side: 'A', sz: '0.417213', startPosition: '97407351.772293', dir: 'Close Long',
      }),
    ],
    listedAssetIds: LISTED,
  }));

  expect(trades['oid:1'].kind).toBe('reduce');
  expect(trades['oid:2'].kind).toBe('increase');
});

test('gives every trade of a repeated order its own id', () => {
  const trades = byId(buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 7, tid: 1, sz: '1', startPosition: '-2', dir: 'Close Short' }),
      fill({ time: 100, oid: 8, tid: 2, side: 'A', sz: '0.5', startPosition: '-1', dir: 'Open Short' }),
      fill({ time: 100, oid: 7, tid: 3, sz: '3', startPosition: '-1.5', dir: 'Short > Long' }),
    ],
    listedAssetIds: LISTED,
  }));

  expect(trades['oid:7'].kind).toBe('reduce');
  expect(trades['oid:8'].kind).toBe('increase');
  expect(trades['oid:7:tid:3'].kind).toBe('close');
  expect(trades['oid:7:tid:3:2'].kind).toBe('open');
});

test('keeps one order together when another order fills between its fills', () => {
  const trades = byId(buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 600, oid: 1, tid: 1, sz: '1', startPosition: '0', px: '120' }),
      fill({ time: 600, oid: 2, tid: 2, sz: '1', startPosition: '1', px: '200' }),
      fill({ time: 600, oid: 1, tid: 3, sz: '1', startPosition: '2', px: '120' }),
      fill({ time: 700, oid: 4, tid: 4, side: 'A', sz: '1', startPosition: '3', dir: 'Close Long', px: '150' }),
    ],
    listedAssetIds: LISTED,
  }));

  expect(trades['oid:1'].kind).toBe('open');
  expect(trades['oid:2'].kind).toBe('increase');
  expect(trades['oid:1:tid:3'].kind).toBe('increase');
  expect(trades['oid:4'].entryPrice).toBe('146.666667');
});

test('marks liquidations from dir or the liquidation payload', () => {
  const fromDir = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [fill({ startPosition: '1', side: 'A', dir: 'Liquidated Isolated Long', oid: 7, tid: 7 })],
    listedAssetIds: LISTED,
  });
  expect(fromDir[0].kind).toBe('liquidation');

  const fromField = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [fill({
      startPosition: '1', side: 'A', dir: 'Close Long', liquidation: { method: 'market' }, oid: 6,
    })],
    listedAssetIds: LISTED,
  });
  expect(fromField[0].kind).toBe('liquidation');
});

test('leaves a fill of the liquidation of another account as an ordinary trade', () => {
  // Hyperliquid puts `liquidation` on the fills of both sides, and on those of an account it deleverages
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 1, tid: 1, sz: '5' }),
      fill({
        time: 200, oid: 2, tid: 2, side: 'A', startPosition: '5', sz: '1', dir: 'Close Long', closedPnl: '127',
        liquidation: { liquidatedUser: '0xother', markPx: '101', method: 'market' },
      }),
      fill({
        time: 300, oid: 3, tid: 3, side: 'A', startPosition: '4', sz: '4', dir: 'Auto-Deleveraging',
        liquidation: { liquidatedUser: '0xother', markPx: '102', method: 'backstop' },
      }),
    ],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect([trades['oid:1'], trades['oid:2'], trades['oid:3']].map(({ kind, isLiquidation }) => [kind, isLiquidation]))
    .toEqual([['open', undefined], ['reduce', undefined], ['close', undefined]]);
});

test('reports a trading fee of zero and leaves a missing one unknown', () => {
  // The liquidator takes a position over without a fee
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 1, tid: 1, fee: undefined }),
      fill({
        time: 200, oid: 2, tid: 2, side: 'A', startPosition: '1', dir: 'Liquidated Isolated Long', fee: '0.0',
        closedPnl: '-26', liquidation: { liquidatedUser: '0xuser', markPx: '74', method: 'backstop' },
      }),
    ],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect(trades['oid:1']).toMatchObject({ kind: 'open' });
  expect(trades['oid:1'].fees).toBeUndefined();
  expect(trades['oid:2']).toMatchObject({ kind: 'liquidation', fees: { trading: '0' } });
});

test('keeps the position through a liquidation that leaves part of it open', () => {
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 1, tid: 1, sz: '5', px: '100000' }),
      fill({
        time: 200, oid: 2, tid: 2, side: 'A', startPosition: '5', sz: '1', px: '95000', dir: 'Close Long',
        closedPnl: '-5000', liquidation: { liquidatedUser: '0xuser', markPx: '95100', method: 'market' },
      }),
      fill({ time: 300, oid: 3, tid: 3, startPosition: '4', sz: '1', px: '90000' }),
      fill({
        time: 400, oid: 4, tid: 4, side: 'A', startPosition: '5', sz: '5', px: '80000',
        dir: 'Liquidated Cross Long', closedPnl: '-90000',
        liquidation: { liquidatedUser: '0xuser', markPx: '80100', method: 'backstop' },
      }),
    ],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect(trades['oid:2']).toMatchObject({
    kind: 'reduce', isLiquidation: true, positionSizeBefore: '5', positionSizeAfter: '4',
    entryPrice: '100000', realizedPnl: '-5000', positionOpenedAt: 100,
  });
  expect(trades['oid:3']).toMatchObject({ kind: 'increase', positionOpenedAt: 100 });
  expect(trades['oid:3'].isLiquidation).toBeUndefined();
  expect(trades['oid:4']).toMatchObject({ kind: 'liquidation', entryPrice: '98000', positionOpenedAt: 100 });
  expect(trades['oid:4'].isLiquidation).toBeUndefined();
});

test('leaves the entry price unknown when the position was opened before the fills', () => {
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 100, oid: 1, tid: 1, side: 'A', startPosition: '5', sz: '1', px: '110', dir: 'Close Long' }),
      fill({ time: 200, oid: 2, tid: 2, side: 'A', startPosition: '4', sz: '1', px: '110', dir: 'Close Long' }),
      fill({ time: 300, oid: 3, tid: 3, startPosition: '3', sz: '1', px: '95' }),
      fill({ time: 400, oid: 4, tid: 4, side: 'A', startPosition: '4', sz: '4', px: '110', dir: 'Close Long' }),
    ],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect(['oid:1', 'oid:2', 'oid:3', 'oid:4'].map((id) => [trades[id].kind, trades[id].entryPrice])).toEqual([
    ['reduce', undefined], ['reduce', undefined], ['increase', '95'], ['close', undefined],
  ]);
});

test('matches a deposit booked before the fill and a withdrawal booked after it', () => {
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 1_000, oid: 1, tid: 1 }),
      fill({ time: 2_000, oid: 2, tid: 2, startPosition: '1', sz: '1' }),
      fill({ time: 3_000, oid: 3, tid: 3, side: 'A', startPosition: '2', sz: '0.5', dir: 'Close Long' }),
      fill({ coin: 'xyz:TSLA', time: 4_000, oid: 4, tid: 4 }),
    ],
    ledgerUpdates: [
      { time: 900, hash: '0xhl', delta: { type: 'deposit', usdc: '10', fee: '0.2' } },
      { time: 2_100, delta: { type: 'deposit', usdc: '4', fee: '0.2' } },
      { time: 1_500, delta: { type: 'cDeposit', usdc: '8', fee: '0.2' } },
      { time: 2_900, delta: { type: 'sendToEvm', usdc: '3', fee: '0.2' } },
      { time: 3_100, delta: { type: 'withdraw', usdc: '6', fee: '0.2' } },
    ],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect(trades['oid:1'].deposit).toEqual({
    grossAmount: '10.2', bridgeFee: '0.2', creditedAmount: '10', txHash: '0xhl',
  });
  expect(trades['oid:1'].transferredAmount).toBeUndefined();
  expect(trades['oid:2']).toMatchObject({
    transferredAmount: '8',
    deposit: { creditedAmount: '8' },
    positionSizeBefore: '1',
    positionSizeAfter: '2',
  });
  expect(trades['oid:3']).toMatchObject({
    transferredAmount: '6',
    withdrawal: { amount: '6', status: 'completed' },
    positionSizeBefore: '2',
    positionSizeAfter: '1.5',
  });
  expect(trades['oid:4']).toMatchObject({ assetId: 'hyperliquid:xyz:TSLA', coin: 'xyz:TSLA', dex: 'xyz' });
});

test('leaves a withdrawal booked after a liquidation to the close that follows', () => {
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 1_000, oid: 1, tid: 1, sz: '5' }),
      fill({
        time: 2_000, oid: 2, tid: 2, side: 'A', startPosition: '5', sz: '1', dir: 'Close Long',
        liquidation: { liquidatedUser: '0xuser', markPx: '95', method: 'market' },
      }),
      fill({ time: 3_000, oid: 3, tid: 3, side: 'A', startPosition: '4', sz: '4', dir: 'Close Long' }),
    ],
    ledgerUpdates: [{ time: 3_100, delta: { type: 'withdraw', usdc: '6', fee: '0.2' } }],
    listedAssetIds: LISTED,
  });
  const trades = byId(activities);

  expect(trades['oid:2'].withdrawal).toBeUndefined();
  expect(trades['oid:3'].withdrawal).toMatchObject({ amount: '6' });
});

test('pages newest first and continues from the cursor', () => {
  const activities = buildHyperliquidActivities({
    address: ADDRESS,
    fills: [
      fill({ time: 300, oid: 3, tid: 3 }),
      fill({ time: 200, oid: 2, tid: 2, startPosition: '1' }),
      fill({ time: 100, oid: 1, tid: 1, startPosition: '2', side: 'A', dir: 'Close Long' }),
    ],
    listedAssetIds: LISTED,
  });
  const first = paginateHyperliquidActivities(activities, undefined, 2);
  expect(first.activities.map((activity) => activity.timestamp)).toEqual([300, 200]);
  const second = paginateHyperliquidActivities(activities, first.nextCursor, 2);
  expect(second.activities.map((activity) => activity.timestamp)).toEqual([100]);
  expect(second.nextCursor).toBeUndefined();
});

test('userFills is reversed and a time bound uses userFillsByTime', async () => {
  const calls: Array<Record<string, unknown>> = [];
  jest.mocked(getPerpsAssets).mockResolvedValue({
    assetsByChain: { hyperliquid: [{ id: BTC, dex: '' }] },
    sections: [],
    limitsByChain: { hyperliquid: {} },
  } as unknown as ApiPerpsGetAssetsResult);
  jest.mocked(fetchJson).mockImplementation(async (_url, _data, init) => {
    const body = JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>;
    calls.push(body);
    if (body.type === 'userNonFundingLedgerUpdates') return Promise.resolve([]);
    if (body.type === 'userFills') {
      return Promise.resolve([
        fill({ time: 200, oid: 2, tid: 2, startPosition: '1' }),
        fill({ time: 100, oid: 1, tid: 1 }),
      ]);
    }
    return Promise.resolve([
      fill({ time: 100, oid: 1, tid: 1 }),
      fill({ time: 200, oid: 2, tid: 2, startPosition: '1' }),
    ]);
  });

  const newestFirst = await fetchHyperliquidActivities('0xabc');
  expect(newestFirst.activities.map((activity) => activity.kind)).toEqual(['increase', 'open']);
  expect(calls).toContainEqual({ type: 'userFills', user: '0xabc' });

  calls.length = 0;
  const bounded = await fetchHyperliquidActivities('0xabc', { startTime: 1000, endTime: 2000, limit: 1 });
  expect(calls).toEqual(expect.arrayContaining([
    { type: 'userFillsByTime', user: '0xabc', startTime: 1000, endTime: 2000 },
    { type: 'userNonFundingLedgerUpdates', user: '0xabc', startTime: 1000, endTime: 2000 },
  ]));
  expect(jest.mocked(fetchJson).mock.calls.map(([url]) => url)).toEqual(Array(4).fill(HYPERLIQUID_INFO_URL));
  expect(bounded.activities).toHaveLength(1);
  expect(bounded.nextCursor).toBeDefined();
});
