import type { ApiPerpsActivityContext, ApiPerpsAssetActivity } from '../types';

import { applyJournalContextToActivity, mergeJournalActivities } from './perpsJournalActivities';

function activity(overrides: Partial<ApiPerpsAssetActivity> = {}): ApiPerpsAssetActivity {
  return {
    id: 'oid:42',
    orderId: 42,
    dex: '',
    kind: 'open',
    side: 'long',
    timestamp: 1_000,
    ...overrides,
  };
}

function apply(overrides: Partial<ApiPerpsAssetActivity>, context: ApiPerpsActivityContext) {
  return applyJournalContextToActivity(activity(overrides), context);
}

test('fills leverage, sizes, liquidation price and deposit hash from journal context', () => {
  const enriched = apply({}, {
    side: 'long',
    leverage: 5,
    isCross: false,
    depositAmount: '10.2',
    creditedAmount: '10',
    depositChain: 'arbitrum',
    depositTxHash: `0x${'ab'.repeat(32)}`,
    sizeBefore: '0',
    sizeAfter: '0.001',
    liquidationPrice: '90000',
    notional: '100',
    fees: { trading: '0.02' },
  });

  expect(enriched.leverage).toBe(5);
  expect(enriched.isCross).toBe(false);
  expect(enriched.positionSizeBefore).toBe('0');
  expect(enriched.positionSizeAfter).toBe('0.001');
  expect(enriched.liquidationPrice).toBe('90000');
  expect(enriched.notional).toBe('100');
  expect(enriched.transferredAmount).toBe('10');
  expect(enriched.deposit).toMatchObject({
    grossAmount: '10.2',
    creditedAmount: '10',
    chain: 'arbitrum',
    txHash: `0x${'ab'.repeat(32)}`,
  });
  expect(enriched.fees?.trading).toBe('0.02');
  expect(enriched.context).toBeUndefined();
});

test('a bridge deposit with no stored chain is still arbitrum', () => {
  const enriched = apply({}, {
    fundingSource: 'bridge',
    depositAmount: '10.2',
    creditedAmount: '10',
  });

  expect(enriched.deposit?.chain).toBe('arbitrum');
  expect(enriched.deposit?.bridgeFee).toBe('0.2');
});

test('a Near deposit keeps the origin chain beside the TON message hash', () => {
  const hash = 'QibB6R0iQo0bCZoxJ3Q4i+l5fq5aDzaKr9LVxqOIyp0=';
  const enriched = apply({}, {
    fundingSource: 'nearIntents',
    depositAmount: '10',
    creditedAmount: '10',
    depositChain: 'ton',
    depositTxHash: hash,
    correlationId: 'corr-1',
    depositAddress: 'UQDeposit',
  });

  expect(enriched.deposit).toMatchObject({
    chain: 'ton',
    txHash: hash,
    grossAmount: '10',
    creditedAmount: '10',
    bridgeFee: '0',
    correlationId: 'corr-1',
    depositAddress: 'UQDeposit',
  });
});

test('a Near deposit with only the credited amount does not grow a CCTP fee', () => {
  const enriched = apply({}, { fundingSource: 'nearIntents', depositAmount: '10' });

  expect(enriched.deposit?.grossAmount).toBe('10');
  expect(enriched.deposit?.creditedAmount).toBe('10');
  expect(enriched.deposit?.bridgeFee).toBe('0');
});

test('an increase reports the terminal margin and not the USDC it adds', () => {
  const enriched = apply({ kind: 'increase' }, {
    marginAmount: '5.259807',
    depositAmount: '5.259807',
    creditedAmount: '5.259807',
    collateralBefore: '8.241045',
    collateralAfter: '13.36',
    sizeBefore: '0.0003',
    sizeAfter: '0.00047',
  });

  expect(enriched.collateralBefore).toBe('8.241045');
  expect(enriched.collateralAfter).toBe('13.36');
});

test('an increase without a collateral snapshot does not use the added margin as the position', () => {
  const enriched = apply({ kind: 'increase' }, { marginAmount: '5.259807' });

  expect(enriched.collateralAfter).toBeUndefined();
});

test('an open still uses its margin amount when the snapshot has no collateral', () => {
  const enriched = apply({ kind: 'open' }, { marginAmount: '10' });

  expect(enriched.collateralAfter).toBe('10');
});

test('fills liquidation price before and after on a size change', () => {
  const enriched = apply({ kind: 'increase' }, {
    sizeBefore: '0.001',
    sizeAfter: '0.002',
    liquidationPriceBefore: '90000',
    liquidationPriceAfter: '85000',
  });

  expect(enriched.positionSizeBefore).toBe('0.001');
  expect(enriched.positionSizeAfter).toBe('0.002');
  expect(enriched.liquidationPriceBefore).toBe('90000');
  expect(enriched.liquidationPriceAfter).toBe('85000');
});

test('a reduction does not turn its released margin into a bridge deposit', () => {
  const enriched = apply({ kind: 'reduce' }, {
    fundingSource: 'bridge',
    depositAmount: '10',
    releasedMargin: '10',
    withdrawAmount: '10',
  });

  expect(enriched.deposit).toBeUndefined();
  expect(enriched.withdrawal).toMatchObject({ amount: '10', bridgeFee: '0.2', receivedAmount: '9.8' });
  expect(enriched.transferredAmount).toBe('10');
});

test('prefers journal withdraw fields on a close', () => {
  const enriched = apply({
    kind: 'close',
    withdrawal: { amount: '9.8', bridgeFee: '0.2', receivedAmount: '9.6', status: 'pending' },
  }, {
    withdrawAmount: '9.8',
    withdrawTxHash: `0x${'cd'.repeat(32)}`,
    withdrawStatus: 'completed',
    sizeBefore: '0.001',
    sizeAfter: '0',
    leverageAfter: 5,
  });

  expect(enriched.leverage).toBe(5);
  expect(enriched.positionSizeBefore).toBe('0.001');
  expect(enriched.positionSizeAfter).toBe('0');
  expect(enriched.withdrawal?.status).toBe('completed');
  expect(enriched.withdrawal?.txHash).toBe(`0x${'cd'.repeat(32)}`);
  expect(enriched.transferredAmount).toBe('9.8');
});

test('one journal row follows the kind of each Hyperliquid activity of its order', () => {
  const context: ApiPerpsActivityContext = {
    fundingSource: 'bridge',
    depositAmount: '10',
    withdrawAmount: '10',
    releasedMargin: '10',
  };
  const [opened, reduced, unmatched] = mergeJournalActivities(
    [
      activity({ id: 'oid:7', orderId: 7, kind: 'open' }),
      activity({ id: 'oid:7:tid:1', orderId: 7, kind: 'reduce' }),
      activity({ id: 'tid:9', orderId: undefined, kind: 'close' }),
    ],
    [{ orderId: 7, context }],
  );

  expect(opened.deposit?.grossAmount).toBe('10');
  expect(reduced.deposit).toBeUndefined();
  expect(reduced.withdrawal?.amount).toBe('10');
  expect(unmatched.withdrawal).toBeUndefined();
});

test('the newest journal row of an order wins', () => {
  const [opened] = mergeJournalActivities(
    [activity({ id: 'oid:7', orderId: 7 })],
    [
      { orderId: 7, context: { leverage: 8 } },
      { orderId: 7, context: { leverage: 3 } },
    ],
  );

  expect(opened.leverage).toBe(8);
});
