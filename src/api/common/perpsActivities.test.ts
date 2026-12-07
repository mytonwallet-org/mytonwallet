import type { ApiPerpsTradeActivity } from '../types';

import { normalizePerpsActivityPage } from './perpsActivities';

const trade: ApiPerpsTradeActivity = {
  id: 'BTC/42/close', orderId: 42, fillIds: [1, 2], assetId: 'hyperliquid:hl:BTC', coin: 'BTC', dex: '',
  kind: 'reduce', side: 'long', timestamp: 1700000000000, size: '0.0001', notional: '10',
  entryPrice: '95000', exitPrice: '100000', realizedPnl: '0.5',
  fees: { trading: '0.08', builder: '0.03', bridge: '0.2' },
};

test('backend grouped trades preserve identity and do not fabricate final position values', () => {
  const result = normalizePerpsActivityPage({ address: '0xAbC', activities: [trade], nextCursor: 'older' }, '0xabc');
  expect(result.nextCursor).toBe('older');
  expect(result.hasActivity).toBe(true);
  expect(result.fills[0]).toMatchObject({ activityId: trade.id, oid: 42, eventKind: 'reduced', positionSide: 'long',
    coin: 'BTC', time: trade.timestamp, notional: '10', netPnl: '0.42', entryPrice: '95000', px: '100000',
    receiptFees: { trading: '0.08', exchange: '0.05', service: '0.03', bridge: '0.2', total: '0.28' } });
  expect(result.fills[0].sizeAfter).toBeUndefined();
  expect(result.fills[0].notional).toBe('10');
  expect(result.fills[0].collateralAfter).toBeUndefined();
});

test('increase and reduce keep the reported position sizes', () => {
  const increase = normalizePerpsActivityPage({ address: 'wallet', activities: [{
    ...trade, kind: 'increase', exitPrice: undefined, realizedPnl: undefined, entryPrice: '100', size: '1',
    positionSizeBefore: '1', positionSizeAfter: '2',
  }] }, 'wallet');
  expect(increase.fills[0]).toMatchObject({
    eventKind: 'increased', sizeBefore: '1', sizeAfter: '2', notionalBefore: '100', notionalAfter: '200',
    px: '100',
  });

  const opened = normalizePerpsActivityPage({ address: 'wallet', activities: [{
    ...trade, kind: 'open', exitPrice: undefined, realizedPnl: undefined, entryPrice: '100',
    liquidationPrice: '90',
  }] }, 'wallet');
  expect(opened.fills[0].liquidationPrice).toBe('90');

  const resized = normalizePerpsActivityPage({ address: 'wallet', activities: [{
    ...trade, liquidationPriceBefore: '90', liquidationPriceAfter: '80',
  }] }, 'wallet');
  expect(resized.fills[0]).toMatchObject({ liquidationPriceBefore: '90', liquidationPriceAfter: '80' });

  const reduce = normalizePerpsActivityPage({ address: 'wallet', activities: [{
    ...trade, positionSizeBefore: '2', positionSizeAfter: '1.5',
  }] }, 'wallet');
  expect(reduce.fills[0]).toMatchObject({
    eventKind: 'reduced', sizeBefore: '2', sizeAfter: '1.5', notionalBefore: '200000',
    notionalAfter: '150000', px: '100000',
  });
});

test('marks only a reduce that a liquidation forced as a partial liquidation', () => {
  const result = normalizePerpsActivityPage({ address: 'wallet', activities: [
    { ...trade, id: 'forced', isLiquidation: true },
    { ...trade, id: 'voluntary' },
    { ...trade, id: 'final', kind: 'liquidation', isLiquidation: true },
  ] }, 'wallet');
  const fills = Object.fromEntries(result.fills.map((fill) => [fill.activityId, fill]));

  expect(fills.forced).toMatchObject({ eventKind: 'reduced', isPartialLiquidation: true });
  expect(fills.voluntary.isPartialLiquidation).toBeUndefined();
  expect(fills.final).toMatchObject({ eventKind: 'liquidated' });
  expect(fills.final.isPartialLiquidation).toBeUndefined();
});

test('unavailable historical fees and order IDs remain absent', () => {
  const result = normalizePerpsActivityPage({ address: 'wallet',
    activities: [{ ...trade, orderId: undefined, fees: undefined }] }, 'wallet');
  expect(result.fills[0].oid).toBeUndefined();
  expect(result.fills[0].fee).toBeUndefined();
  expect(result.fills[0].netPnl).toBeUndefined();
  expect(result.fills[0].receiptFees).toBeUndefined();
});

test.each([
  { txHash: `0x${'a'.repeat(64)}`, expected: `0x${'a'.repeat(64)}` },
  { txHash: 'javascript:alert(1)', expected: 'javascript:alert(1)' },
  { txHash: undefined, expected: undefined },
])('the transaction hash is passed through from the backend activity: %j', ({ txHash, expected }) => {
  const result = normalizePerpsActivityPage({ address: 'wallet', activities: [{ ...trade, txHash }] }, 'wallet');
  expect(result.fills[0].txHash).toBe(expected);
});

test('wrong-account responses fail', () => {
  expect(() => normalizePerpsActivityPage({ address: 'another', activities: [] }, 'wallet'))
    .toThrow('PerpsIncompleteData');
});

test.each([
  { activities: [], nextCursor: undefined, expected: false },
  { activities: [], nextCursor: 'older', expected: true },
  { activities: [trade], nextCursor: undefined, expected: true },
])('activity evidence counts every trade and older pages: %j', ({ activities, nextCursor, expected }) => {
  const result = normalizePerpsActivityPage({ address: 'wallet', activities, nextCursor }, 'wallet');
  expect(result.hasActivity).toBe(expected);
});

test('trades without a catalogue asset are evidence but not rows', () => {
  const result = normalizePerpsActivityPage(
    { address: 'wallet', activities: [{ ...trade, assetId: undefined }] }, 'wallet',
  );
  expect(result.fills).toEqual([]);
  expect(result.hasActivity).toBe(true);
});

test('deposit and withdrawal blocks from the activity reach the fill', () => {
  const depositTxHash = `0x${'ab'.repeat(32)}`;
  const result = normalizePerpsActivityPage({ address: 'wallet', activities: [{
    ...trade,
    deposit: {
      grossAmount: '10.2', bridgeFee: '0.2', creditedAmount: '10', txHash: depositTxHash,
    },
    withdrawal: {
      amount: '5', bridgeFee: '0.2', receivedAmount: '4.8', status: 'completed',
    },
  }] }, 'wallet');
  expect(result.fills[0]).toMatchObject({
    deposit: {
      grossAmount: '10.2', bridgeFee: '0.2', creditedAmount: '10', txHash: depositTxHash,
    },
    withdrawal: { amount: '5', bridgeFee: '0.2', receivedAmount: '4.8', status: 'completed' },
  });
});

test('a failed journal activity stays failed and a venue fill does not gain that status', () => {
  const result = normalizePerpsActivityPage({ address: 'wallet', activities: [
    { ...trade, id: 'journal-failed', status: 'failed', orderId: undefined },
    trade,
  ] }, 'wallet');
  expect(result.fills.map(({ activityId, status }) => ({ activityId, status }))).toEqual([
    { activityId: 'journal-failed', status: 'failed' },
    { activityId: trade.id, status: undefined },
  ]);
});
