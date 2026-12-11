import type {
  ApiFuturesActivity, ApiOperation, ApiPerpsAccountPosition, ApiPerpsFill, ApiPerpsOperation, ApiPerpsQuote,
} from '../../api/types';
import type { Account, PerpsAccountSnapshot, PerpsTradeState } from '../types';

import { Big } from '../../lib/big.js';
import {
  buildFuturesActivityFill,
  buildPerpsDraft,
  findPerpsOperationFill,
  findPerpsReceiptPosition,
  getIsPerpsAccountDisabled,
  getPerpsErrorCode,
  getPerpsErrorDetails,
  getPerpsErrorKey,
  getPerpsFractionAmount,
  isPerpsAmountEqual,
  isPerpsOrderAwaitingTrade,
  isPerpsTradeUnderWay,
} from './perps';

const BASE_TRADE: PerpsTradeState = {
  id: 'trade-1',
  accountId: '0-mainnet',
  step: 'form',
  assetId: 'hyperliquid:hl:BTC',
  side: 'long',
  amount: '100',
  leverage: 5,
};

const EDIT_TRADE: PerpsTradeState = {
  ...BASE_TRADE,
  kind: 'edit',
  amount: '120',
  currentAmount: '100.23',
  currentCollateral: '100.234567',
  leverage: 2,
};

describe('getIsPerpsAccountDisabled', () => {
  const byChain = { arbitrum: { address: '0x1' } };

  it.each([
    ['allows a multichain software wallet', { type: 'mnemonic', byChain }, false],
    ['refuses a wallet without an Arbitrum address', { type: 'mnemonic', byChain: {} }, true],
    ['refuses a view-only wallet', { type: 'view', byChain }, true],
    ['refuses a Ledger wallet', { type: 'hardware', byChain }, true],
    ['refuses a wallet that needs recovery', { type: 'mnemonic', byChain, isRecoveryRequired: true }, true],
  ])('%s', (_, account, expected) => {
    expect(getIsPerpsAccountDisabled(account as Account)).toBe(expected);
  });
});

describe('buildPerpsDraft', () => {
  it('sends the collateral of a new position in dollars', () => {
    expect(buildPerpsDraft({ ...BASE_TRADE, kind: 'open' })).toEqual({
      assetId: BASE_TRADE.assetId, side: 'long', leverage: 5, amount: '100',
    });
  });

  it('sends the target collateral of an edit', () => {
    expect(buildPerpsDraft(EDIT_TRADE)).toMatchObject({ amount: '120', editing: true, leverage: 2 });
  });

  it('quotes the amount filled by a signed adjustment', () => {
    expect(buildPerpsDraft({ ...EDIT_TRADE, amount: '75.18', fraction: -25 })).toEqual({
      assetId: BASE_TRADE.assetId,
      side: 'long',
      leverage: 2,
      amount: '75.18',
      editing: true,
    });
  });

  it('keeps the share of a new position in every request', () => {
    expect(buildPerpsDraft({ ...BASE_TRADE, kind: 'open', amount: '25.5', fraction: 50 }))
      .toMatchObject({ amount: '25.5', fraction: 50 });
  });

  it.each([
    ['a new position', { kind: 'open' as const }],
    ['an edit', EDIT_TRADE],
  ])('pays %s from the Hyperliquid balance the user chose', (_, trade) => {
    expect(buildPerpsDraft({ ...BASE_TRADE, ...trade, fundingSource: 'balance' }))
      .toMatchObject({ funding: 'balance' });
    expect(buildPerpsDraft({ ...BASE_TRADE, ...trade, fundingSource: 'bridge' })).not.toHaveProperty('funding');
  });

  it('closes the whole position', () => {
    expect(buildPerpsDraft({ ...BASE_TRADE, kind: 'close', amount: '0' })).toMatchObject({
      amount: '0', editing: true, close: true,
    });
  });
});

describe('getPerpsErrorCode', () => {
  it.each([
    [new Error('PerpsQuoteExpired'), 'PerpsQuoteExpired'],
    [new Error('PerpsOrderRejected: insufficient margin'), 'PerpsOrderRejected'],
    [new Error('Wallet is unavailable.'), 'PerpsUnavailable'],
  ])('reads %s as %s', (error, code) => {
    expect(getPerpsErrorCode(error)).toBe(code);
  });
});

describe('getPerpsErrorKey', () => {
  it.each([
    ['PerpsOrderNotPlaced: [HL_EXCHANGE_ERROR] Insufficient balance', 'PerpsOrderNotPlaced'],
    ['Insufficient liquidity', 'Insufficient liquidity'],
    ['Pair not found', 'Invalid Pair'],
    ['Too small amount', '$swap_too_small_amount'],
    ['No swap quote available', '$swap_quote_unavailable'],
    ['Swap routers are unavailable', '$swap_service_unavailable'],
  ])('shows the specific message for %s', (message, key) => {
    expect(getPerpsErrorKey(getPerpsErrorCode(new Error(message)))).toBe(key);
  });

  it('reads a Hyperliquid refusal as a rejected order', () => {
    expect(getPerpsErrorKey('[HL_EXCHANGE_ERROR] Invalid nonce: duplicate nonce 1795355339367'))
      .toBe('PerpsOrderRejected');
    expect(getPerpsErrorKey('PerpsWithdrawalRejected: [HL_EXCHANGE_ERROR] Insufficient balance'))
      .toBe('PerpsWithdrawalRejected');
  });

  it('names what the user\'s region leaves when the backend refuses by region', () => {
    expect(getPerpsErrorKey('PerpsRegionCloseOnly')).toBe('PerpsRegionCloseOnly');
    expect(getPerpsErrorKey('PerpsRegionRestricted')).toBe('PerpsRegionRestricted');
  });
});

describe('getPerpsErrorDetails', () => {
  it('reads the amounts the SDK attaches to the error', () => {
    const error = Object.assign(new Error('PerpsAmountTooSmall'), { minimumAmount: '10.5', isMinimumExclusive: true });

    expect(getPerpsErrorDetails(error)).toEqual({ minimumAmount: '10.5', isMinimumExclusive: true });
    expect(getPerpsErrorDetails(Object.assign(new Error('PerpsInsufficientBalance'), {
      requiredBalance: undefined, availableBalance: '.5',
    }))).toEqual({ availableBalance: '.5' });
  });

  it('drops amounts that are not plain decimals and a flag that is not a boolean', () => {
    const error = Object.assign(new Error('PerpsAmountTooSmall'), {
      minimumAmount: '1e3',
      isMinimumExclusive: 'true',
      minimumReduction: '-1',
      requiredBalance: 3,
      availableBalance: '1.2.3',
    });

    expect(getPerpsErrorDetails(error)).toBeUndefined();
    expect(getPerpsErrorDetails(Object.assign(new Error('PerpsAmountTooSmall'), {
      minimumAmount: '10', isMinimumExclusive: 1,
    }))).toEqual({ minimumAmount: '10' });
    expect(getPerpsErrorDetails('PerpsAmountTooSmall')).toBeUndefined();
  });
});

describe('isPerpsAmountEqual', () => {
  it.each([
    ['100', '100.0', true],
    ['100.', '100', true],
    ['100.01', '100', false],
    ['', '', false],
    [undefined, '100', false],
  ])('compares %s with %s', (amount, other, expected) => {
    expect(isPerpsAmountEqual(amount, other)).toBe(expected);
  });
});

describe('getPerpsFractionAmount', () => {
  it('fills a share of the collateral the wallet can open with, in cents', () => {
    expect(getPerpsFractionAmount('51.005', 50)).toBe('25.5');
    expect(getPerpsFractionAmount('12.345678', 100))
      .toBe('12.34');
  });

  it('compounds signed adjustments on the entered amount', () => {
    const increased = getPerpsFractionAmount('37.41', 125, 2, Big.roundHalfUp);
    expect(increased).toBe('46.76');
    expect(getPerpsFractionAmount(increased, 95, 2, Big.roundHalfUp)).toBe('44.42');
  });

  it('waits for the amount a percentage applies to', () => {
    expect(getPerpsFractionAmount(undefined, 25)).toBeUndefined();
    expect(getPerpsFractionAmount('', 125)).toBeUndefined();
  });
});

describe('findPerpsReceiptPosition', () => {
  const operation = {
    id: 'op-1', accountId: '0-mainnet', assetId: BASE_TRADE.assetId, kind: 'open', state: 'completed', createdAt: 1,
  } as ApiPerpsOperation;
  const quote = { side: 'long', leverage: 5 } as ApiPerpsQuote;
  const position = {
    assetId: BASE_TRADE.assetId, dex: '', side: 'long', size: '0.2',
    raw: { leverage: { value: 5 }, liquidationPx: '48000' },
  } as ApiPerpsAccountPosition;
  const snapshot = { positions: [position], unavailableDexs: [], timestamp: 2 } as unknown as PerpsAccountSnapshot;

  it('captures the matching size without copying the live liquidation price into history', () => {
    const fill = { sizeAfter: '0.20' } as ApiPerpsFill;
    const saved = findPerpsReceiptPosition(operation, quote, snapshot, fill);

    expect(saved?.size).toBe('0.2');
    expect(saved?.raw.liquidationPx).toBeNull();
    expect(position.raw.liquidationPx).toBe('48000');
  });

  it('ignores a position with another size', () => {
    const fill = { sizeAfter: '0.21' } as ApiPerpsFill;

    expect(findPerpsReceiptPosition(operation, quote, snapshot, fill)).toBeUndefined();
  });
});

describe('isPerpsTradeUnderWay', () => {
  const trade = { id: 'o', accountId: 'a', assetId: 'hyperliquid:hl:BTC', createdAt: 1 } as const;

  it.each([
    ['running', 'trade', true],
    ['running', 'deposit', true],
    ['partial', 'withdrawal', true],
    ['unknown', 'trade', true],
    ['running', 'preparing', false],
    ['completed', 'finished', false],
    ['failed', 'finished', false],
  ] as const)('a trade %s at %s is under way: %p', (state, stage, expected) => {
    expect(isPerpsTradeUnderWay({ ...trade, kind: 'open', state, stage } as ApiPerpsOperation)).toBe(expected);
  });

  it('never counts a balance withdrawal, which shows whatever its state', () => {
    const withdrawal = { ...trade, kind: 'withdraw', state: 'running', stage: 'withdrawal' } as ApiPerpsOperation;
    expect(isPerpsTradeUnderWay(withdrawal)).toBe(false);
  });
});

describe('isPerpsOrderAwaitingTrade', () => {
  const MINUTE = 60 * 1000;
  const now = 100 * MINUTE;
  const order = {
    id: 'o', accountId: 'a', assetId: 'hyperliquid:hl:BTC', kind: 'open', state: 'completed', stage: 'finished',
    createdAt: now - 3 * MINUTE, orderId: 42,
  } as ApiPerpsOperation;

  it('keeps an order completed minutes ago in place of its trade', () => {
    expect(isPerpsOrderAwaitingTrade(order, undefined, undefined, now)).toBe(true);
  });

  it('counts from the completion of its long operation, as an order paid from the wallet waits for its deposit', () => {
    const paidFromWallet = { ...order, createdAt: now - 9 * MINUTE };
    function buildLongOperations(updatedAt: number, state: ApiOperation['state'] = 'completed') {
      return [{ id: 'o', state, updatedAt } as ApiOperation];
    }

    function isAwaiting(longOperations: ApiOperation[]) {
      return isPerpsOrderAwaitingTrade(paidFromWallet, longOperations, undefined, now);
    }

    expect(isAwaiting(buildLongOperations(now - MINUTE))).toBe(true);
    expect(isAwaiting(buildLongOperations(now - 6 * MINUTE))).toBe(false);
    expect(isAwaiting(buildLongOperations(now - MINUTE, 'running'))).toBe(false);
  });

  it('gives way to its trade once the history lists it', () => {
    const fills = [{ activityId: 't', oid: 42, time: now } as ApiPerpsFill];

    expect(isPerpsOrderAwaitingTrade(order, undefined, fills, now)).toBe(false);
  });

  it('keeps an order the backend placed once its deposit arrived, known only by that activity, until its trade', () => {
    const placedByBackend = { ...order, orderId: undefined };
    const longOperations = [{
      id: 'o', kind: 'perpsOrder', state: 'completed', updatedAt: now - MINUTE, order: { activityId: 'backend' },
    } as ApiOperation];
    const fills = [{ activityId: 'backend', time: now } as ApiPerpsFill];

    expect(isPerpsOrderAwaitingTrade(placedByBackend, longOperations, undefined, now)).toBe(true);
    expect(isPerpsOrderAwaitingTrade(placedByBackend, longOperations, fills, now)).toBe(false);
  });

  it.each([
    ['still running', { state: 'running', stage: 'trade' }],
    ['failed', { state: 'failed' }],
    ['without an order on the venue', { orderId: undefined }],
    ['a change of the leverage', { kind: 'leverage' }],
    ['a balance withdrawal', { kind: 'withdraw' }],
    ['paid from the balance and started more than 5 minutes ago', { createdAt: now - 6 * MINUTE }],
  ] as const)('leaves out an order %s', (_, change) => {
    const changed = { ...order, ...change } as ApiPerpsOperation;

    expect(isPerpsOrderAwaitingTrade(changed, undefined, undefined, now)).toBe(false);
  });
});

describe('findPerpsOperationFill', () => {
  const operation = { orderId: 7, assetId: 'hyperliquid:hl:BTC' };

  function makeFill(patch: Partial<ApiPerpsFill>) {
    return { activityId: 'trade', coin: 'BTC', oid: 7, ...patch } as ApiPerpsFill;
  }

  it('finds the trade of the order in the market of the operation', () => {
    const fills = [
      makeFill({ activityId: 'trade-ETH', assetId: 'hyperliquid:hl:ETH', coin: 'ETH' }),
      makeFill({ activityId: 'trade-BTC', assetId: 'hyperliquid:hl:BTC' }),
    ];

    expect(findPerpsOperationFill(operation, fills)?.activityId).toBe('trade-BTC');
  });

  it('tells the market of a trade that names no asset by its wire name', () => {
    const fills = [makeFill({ activityId: 'trade-ETH', coin: 'ETH' }), makeFill({ activityId: 'trade-BTC' })];

    expect(findPerpsOperationFill(operation, fills, undefined, 'BTC')?.activityId).toBe('trade-BTC');
  });
});

describe('buildFuturesActivityFill', () => {
  function makeFuturesActivity(patch: Partial<ApiFuturesActivity> = {}) {
    return {
      kind: 'perps',
      id: 'journal-1::backend-perps',
      timestamp: 1_800_000_000_000,
      status: 'completed',
      direction: 'deposit',
      stage: 'executed',
      source: 'bridge',
      tokenId: 'arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
      amount: '99.8',
      hashes: ['0xburn'],
      operation: {
        kind: 'open', positionId: 'position-1', assetId: 'hyperliquid:xyz:TSLA', side: 'long', leverage: 5, orderId: 7,
      },
      deposit: { grossAmount: '100', bridgeFee: '0.2', creditedAmount: '99.8', txHash: '0xburn' },
      ...patch,
    } as ApiFuturesActivity;
  }

  it('tells the receipt what the journal knows of the trade', () => {
    expect(buildFuturesActivityFill(makeFuturesActivity(), { name: 'xyz:TSLA' })).toEqual({
      activityId: 'journal-1',
      assetId: 'hyperliquid:xyz:TSLA',
      leverage: 5,
      coin: 'xyz:TSLA',
      oid: 7,
      time: 1_800_000_000_000,
      feeToken: 'USDC',
      eventKind: 'opened',
      positionSide: 'long',
      deposit: { grossAmount: '100', bridgeFee: '0.2', creditedAmount: '99.8', txHash: '0xburn' },
    });
  });

  it('names a market the catalogue has not loaded by its ticker', () => {
    expect(buildFuturesActivityFill(makeFuturesActivity())!.coin).toBe('TSLA');
  });

  it('carries the withdrawal of a close', () => {
    const withdrawal = {
      amount: '120', bridgeFee: '0.2', receivedAmount: '119.8', status: 'completed' as const, txHash: '0xmint',
    };
    const closed = makeFuturesActivity({
      direction: 'withdraw',
      stage: 'withdrawn',
      operation: { kind: 'close', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'short' },
      withdrawal,
    } as Partial<ApiFuturesActivity>);

    expect(buildFuturesActivityFill(closed)).toMatchObject({ eventKind: 'closed', positionSide: 'short', withdrawal });
  });

  it('has no receipt for a leverage change or a bare transfer', () => {
    const leverage = makeFuturesActivity({
      operation: { kind: 'leverage', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'long' },
    });

    expect(buildFuturesActivityFill(leverage)).toBeUndefined();
    expect(buildFuturesActivityFill(makeFuturesActivity({ operation: undefined }))).toBeUndefined();
  });
});
