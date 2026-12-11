import type { ApiPerpsQuote } from '../types';

import { ARBITRUM_USDC_MAINNET } from '../../config';
import {
  buildLocalFuturesDeposit,
  buildLocalFuturesWithdrawal,
  createLocalFuturesActivityTracker,
  settleLocalFuturesActivity,
} from './futuresLocalActivity';

const BUILD = { activityId: 'journal-1', positionId: 'position-1' };
const NOW = 1_800_000_000_000;

const quote = (patch: Partial<ApiPerpsQuote> = {}) => ({
  kind: 'open',
  assetId: 'hyperliquid:hl:BTC',
  side: 'long',
  leverage: 5,
  paymentAmount: '100',
  bridgeFee: '0.2',
  ...patch,
} as ApiPerpsQuote);

describe('buildLocalFuturesDeposit', () => {
  it('reads a CCTP deposit as USDC leaving the Arbitrum wallet, net of the forwarding fee', () => {
    const row = buildLocalFuturesDeposit({ build: BUILD, quote: quote(), hash: '0xburn', timestamp: NOW })!;

    expect(row).toMatchObject({
      kind: 'perps',
      id: 'journal-1::local',
      timestamp: NOW,
      status: 'pending',
      direction: 'deposit',
      stage: 'pending',
      source: 'bridge',
      tokenId: ARBITRUM_USDC_MAINNET.tokenId,
      amount: '99.8',
      hashes: ['0xburn'],
      operation: {
        kind: 'open', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'long', leverage: 5,
      },
      deposit: { grossAmount: '100', bridgeFee: '0.2', creditedAmount: '99.8', chain: 'arbitrum', txHash: '0xburn' },
    });
  });

  it('reads a Near Intents deposit as the origin asset of the quote', () => {
    const row = buildLocalFuturesDeposit({
      build: BUILD,
      quote: quote({
        funding: 'nearIntents',
        paymentAmount: '50',
        bridgeFee: '0',
        nearIntents: {
          tokenId: 'ton:native', symbol: 'TON', decimals: 9, blockchain: 'ton', amountIn: '12.5', amountOut: '50',
        },
      }),
      hash: 'origin-hash',
      nearDeposit: { correlationId: 'swap-1', depositAddress: 'UQDeposit' },
      timestamp: NOW,
    })!;

    expect(row).toMatchObject({
      direction: 'deposit',
      source: 'nearIntents',
      tokenId: 'ton:native',
      amount: '12.5',
      hashes: ['origin-hash'],
      deposit: {
        grossAmount: '50',
        bridgeFee: '0',
        creditedAmount: '50',
        chain: 'ton',
        txHash: 'origin-hash',
        correlationId: 'swap-1',
        depositAddress: 'UQDeposit',
      },
    });
  });

  it('takes the amounts of a Near Intents deposit from the live quote the wallet sent by', () => {
    const row = buildLocalFuturesDeposit({
      build: { ...BUILD, nearIntents: { amountIn: '12.47', amountOut: '49.9' } },
      quote: quote({
        funding: 'nearIntents',
        nearIntents: {
          tokenId: 'ton:native', symbol: 'TON', decimals: 9, blockchain: 'ton', amountIn: '12.5', amountOut: '50',
        },
      }),
      hash: 'origin-hash',
      timestamp: NOW,
    })!;

    expect(row).toMatchObject({ amount: '12.47', deposit: { grossAmount: '49.9', creditedAmount: '49.9' } });
  });

  it('builds no row the backend row could not replace, or that moves nothing', () => {
    const params = { quote: quote(), hash: '0xburn', timestamp: NOW };

    expect(buildLocalFuturesDeposit({ ...params, build: {} })).toBeUndefined();
    expect(buildLocalFuturesDeposit({ ...params, build: BUILD, quote: quote({ paymentAmount: '0.2' }) }))
      .toBeUndefined();
    expect(buildLocalFuturesDeposit({ ...params, build: BUILD, quote: quote({ kind: 'unchanged' }) }))
      .toBeUndefined();
  });
});

describe('buildLocalFuturesWithdrawal', () => {
  const closeQuote = quote({ kind: 'close', paymentAmount: '0' });

  it('carries the amount the backend offered to withdraw, net of the forwarding fee', () => {
    const row = buildLocalFuturesWithdrawal({
      build: BUILD, quote: closeQuote, grossAmount: '120.5', orderId: 7, timestamp: NOW,
    })!;

    expect(row).toMatchObject({
      id: 'journal-1::local',
      status: 'pending',
      direction: 'withdraw',
      stage: 'withdrawPending',
      tokenId: ARBITRUM_USDC_MAINNET.tokenId,
      amount: '120.3',
      hashes: [],
      operation: { kind: 'close', orderId: 7 },
      withdrawal: { amount: '120.5', bridgeFee: '0.2', receivedAmount: '120.3', status: 'pending' },
    });
  });

  it('names the profit the close was reviewed with, and none for a reduce', () => {
    const close = buildLocalFuturesWithdrawal({
      build: BUILD, quote: { ...closeQuote, profitLoss: '12.34' }, grossAmount: '120.5', timestamp: NOW,
    })!;
    const reduce = buildLocalFuturesWithdrawal({
      build: BUILD,
      quote: { ...closeQuote, kind: 'reduce', profitLoss: '12.34' },
      grossAmount: '120.5',
      timestamp: NOW,
    })!;

    expect(close.operation?.realizedPnl).toBe('12.34');
    expect(reduce.operation?.realizedPnl).toBeUndefined();
  });

  it('builds no row when the forwarding fee leaves nothing to receive', () => {
    expect(buildLocalFuturesWithdrawal({
      build: BUILD, quote: closeQuote, grossAmount: '0.2', timestamp: NOW,
    })).toBeUndefined();
  });
});

describe('settleLocalFuturesActivity', () => {
  const deposit = buildLocalFuturesDeposit({ build: BUILD, quote: quote(), hash: '0xburn', timestamp: NOW })!;
  const withdrawal = buildLocalFuturesWithdrawal({
    build: BUILD, quote: quote({ kind: 'close' }), grossAmount: '120', timestamp: NOW,
  })!;

  it('turns a deposit into the operation it funded, or hides it behind the transfer the wallet made', () => {
    expect(settleLocalFuturesActivity(deposit, true)).toMatchObject({ status: 'completed', stage: 'executed' });
    expect(settleLocalFuturesActivity(deposit, false)).toMatchObject({
      status: 'failed', stage: 'pending', shouldHide: true,
    });
  });

  it('falls back to the order alone when the withdrawal did not happen', () => {
    expect(settleLocalFuturesActivity(withdrawal, false)).toMatchObject({ status: 'completed', stage: 'executed' });
    expect(settleLocalFuturesActivity(withdrawal, true)).toBe(withdrawal);
  });
});

describe('createLocalFuturesActivityTracker', () => {
  function createTracker(patch: Partial<ApiPerpsQuote> = {}, getIsEnabled = () => true) {
    const shown: string[] = [];
    const tracker = createLocalFuturesActivityTracker({
      quote: quote(patch),
      getIsEnabled,
      show: (activity) => shown.push(`${activity.direction}:${activity.status}:${activity.stage}`),
      getNow: () => NOW,
    });
    tracker.setBuild(BUILD);

    return { tracker, shown };
  }

  it('shows an open from the deposit the wallet sent to the order that ran', () => {
    const { tracker, shown } = createTracker();

    tracker.onDeposit('0xburn');
    tracker.onFinished(true);

    expect(shown).toEqual(['deposit:pending:pending', 'deposit:completed:executed']);
  });

  it('hides the row behind the transfer when the order did not run, or the operation threw', () => {
    const rejected = createTracker();
    rejected.tracker.onDeposit('0xburn');
    rejected.tracker.onFinished(false);

    const thrown = createTracker();
    thrown.tracker.onDeposit('0xburn');
    thrown.tracker.onFailed();

    expect(rejected.shown).toEqual(['deposit:pending:pending', 'deposit:failed:pending']);
    expect(thrown.shown).toEqual(['deposit:pending:pending', 'deposit:failed:pending']);
  });

  it('shows a close with its withdrawal once the backend offers one, and leaves a withdrawal on its way', () => {
    const { tracker, shown } = createTracker({ kind: 'close' });

    tracker.onWithdrawal('120', 7);
    tracker.onWithdrawalSettled();
    tracker.onFinished(true);

    expect(shown).toEqual(['withdraw:pending:withdrawPending']);
  });

  it('falls back to the order alone when the withdrawal the backend offered failed', () => {
    const { tracker, shown } = createTracker({ kind: 'reduce' });

    tracker.onWithdrawal('20.2', 7);
    tracker.onWithdrawalSettled('error: refused');
    tracker.onFinished(true);

    expect(shown).toEqual(['withdraw:pending:withdrawPending', 'withdraw:completed:executed']);
  });

  it('shows nothing for a close whose proceeds stay on the perps balance', () => {
    const { tracker, shown } = createTracker({ kind: 'close' });

    // The order filled and the backend offered no withdrawal: it lists no row for such a close either
    tracker.onFinished(true);

    expect(shown).toEqual([]);
  });

  it('shows nothing for an operation that moves no money of the wallet', () => {
    const { tracker, shown } = createTracker({ funding: 'balance', paymentAmount: '0' });

    tracker.onFinished(true);
    tracker.onFailed();

    expect(shown).toEqual([]);
  });

  it('shows nothing without the transport that would replace the row', () => {
    const { tracker, shown } = createTracker({}, () => false);

    tracker.onDeposit('0xburn');
    tracker.onFinished(true);

    expect(shown).toEqual([]);
  });

  it('shows nothing more once the transport is turned off while the operation runs', () => {
    let isEnabled = true;
    const { tracker, shown } = createTracker({}, () => isEnabled);

    tracker.onDeposit('0xburn');
    isEnabled = false;
    tracker.onFinished(true);

    expect(shown).toEqual(['deposit:pending:pending']);
  });
});
