import type { ApiFuturesActivity, ApiPerpsOperation, ApiPerpsQuote } from '../types';

import { ARBITRUM_USDC_MAINNET } from '../../config';
import { Big } from '../../lib/big.js';
import { buildLocalTxId } from '../../util/activities';

/**
 * The local row of a perps operation that moves the wallet's money: what the wallet feed shows from the moment the
 * wallet sends its deposit or is offered its withdrawal, until the backend row of the same journal id replaces it
 * (`reconcileFuturesUpdate`). It is built from the reviewed quote, and reads as the operation the user confirmed.
 *
 * Its amount is what the backend row will carry, so the row does not change when it is replaced: a CCTP deposit and
 * a withdrawal in USDC net of the forwarding fee, a Near Intents deposit in the origin asset of the quote.
 */

/** What the build of the operation says about its row */
type LocalFuturesBuild = {
  /** The journal row the backend created at build. Without it there is no row to be replaced by, and none is built. */
  activityId?: string;
  positionId?: string;
  /** The live Near Intents quote the wallet sends by, which may ask for less of the origin asset than the review */
  nearIntents?: { amountIn?: string; amountOut?: string };
};

type LocalFuturesQuote = Pick<ApiPerpsQuote,
  'kind' | 'assetId' | 'side' | 'leverage' | 'paymentAmount' | 'bridgeFee' | 'funding' | 'nearIntents' | 'profitLoss'
>;

/** The deposit the wallet has just sent for an open, an increase or a leverage change */
export function buildLocalFuturesDeposit(params: {
  build: LocalFuturesBuild;
  quote: LocalFuturesQuote;
  /** The hash of the transfer the wallet sent: the CCTP burn, or the origin transfer of a Near Intents deposit */
  hash: string;
  nearDeposit?: ApiPerpsOperation['nearDeposit'];
  timestamp: number;
}): ApiFuturesActivity | undefined {
  const { build, quote, hash, nearDeposit, timestamp } = params;
  const base = buildBase(build, quote, timestamp);
  if (!base) return undefined;

  if (quote.funding === 'nearIntents') {
    const origin = quote.nearIntents;
    if (!origin) return undefined;

    const amountIn = isPositive(build.nearIntents?.amountIn) ? build.nearIntents.amountIn : origin.amountIn;
    const amountOut = isPositive(build.nearIntents?.amountOut) ? build.nearIntents.amountOut : origin.amountOut;
    if (!isPositive(amountIn)) return undefined;

    return {
      ...base,
      direction: 'deposit',
      stage: 'pending',
      source: 'nearIntents',
      tokenId: origin.tokenId,
      amount: amountIn,
      hashes: [hash],
      deposit: {
        grossAmount: amountOut,
        bridgeFee: '0',
        creditedAmount: amountOut,
        chain: origin.blockchain,
        txHash: hash,
        ...nearDeposit,
      },
    };
  }

  const creditedAmount = subtractFee(quote.paymentAmount, quote.bridgeFee);
  if (!creditedAmount) return undefined;

  return {
    ...base,
    direction: 'deposit',
    stage: 'pending',
    source: 'bridge',
    tokenId: ARBITRUM_USDC_MAINNET.tokenId,
    amount: creditedAmount,
    hashes: [hash],
    deposit: {
      grossAmount: quote.paymentAmount,
      bridgeFee: quote.bridgeFee,
      creditedAmount,
      chain: ARBITRUM_USDC_MAINNET.chain,
      txHash: hash,
    },
  };
}

/**
 * The withdrawal a close or a reduce brings to the wallet: `grossAmount` is what the backend offered to withdraw once
 * the order filled. An order whose proceeds stay on the perps balance has no row, here as on the backend.
 */
export function buildLocalFuturesWithdrawal(params: {
  build: LocalFuturesBuild;
  quote: LocalFuturesQuote;
  grossAmount: string;
  orderId?: number;
  timestamp: number;
}): ApiFuturesActivity | undefined {
  const { build, quote, grossAmount, orderId, timestamp } = params;
  const base = buildBase(build, quote, timestamp, orderId);
  if (!base) return undefined;

  const receivedAmount = subtractFee(grossAmount, quote.bridgeFee);
  if (!receivedAmount) return undefined;

  return {
    ...base,
    direction: 'withdraw',
    stage: 'withdrawPending',
    tokenId: ARBITRUM_USDC_MAINNET.tokenId,
    amount: receivedAmount,
    hashes: [],
    withdrawal: {
      amount: grossAmount, bridgeFee: quote.bridgeFee, receivedAmount, status: 'pending',
    },
  };
}

/**
 * The local row once this SDK knows how its operation ended. A deposit whose order ran is the operation; one whose
 * order did not is hidden, and the transfer the wallet made stands for it. A withdrawal that did not happen leaves
 * the order alone. A withdrawal on its way is left to the backend row, which knows its transaction.
 */
export function settleLocalFuturesActivity(activity: ApiFuturesActivity, isDone: boolean): ApiFuturesActivity {
  if (activity.direction === 'deposit') {
    return isDone
      ? { ...activity, status: 'completed', stage: 'executed' }
      : { ...activity, status: 'failed', shouldHide: true };
  }

  return isDone ? activity : { ...activity, status: 'completed', stage: 'executed' };
}

/**
 * Follows one reviewed operation and shows its local row at every step this SDK learns of: the deposit the wallet
 * sent, the withdrawal the backend offered once the order filled, and how each of them ended.
 *
 * Nothing is shown while `getIsEnabled` tells the transport is off, from whichever step that happens on: only the
 * backend transport pushes the journal row that replaces a local one, and a row nothing replaces would stay in
 * progress for as long as the app runs.
 */
export function createLocalFuturesActivityTracker(options: {
  quote: LocalFuturesQuote;
  getIsEnabled: () => boolean;
  show: (activity: ApiFuturesActivity) => void;
  getNow?: () => number;
}) {
  const { quote, getIsEnabled, getNow = Date.now } = options;
  let build: LocalFuturesBuild = {};
  let current: ApiFuturesActivity | undefined;

  function show(next: ApiFuturesActivity | undefined) {
    if (!next || !getIsEnabled()) return;

    current = next;
    options.show(next);
  }

  return {
    /** The backend has built the operation: its journal row, and the live quote of a Near Intents deposit */
    setBuild({ activityId, positionId, nearIntents }: LocalFuturesBuild) {
      build = { activityId, positionId, nearIntents };
    },
    /** The wallet has sent the deposit */
    onDeposit(hash: string, nearDeposit?: ApiPerpsOperation['nearDeposit']) {
      show(buildLocalFuturesDeposit({
        build, quote, hash, nearDeposit, timestamp: getNow(),
      }));
    },
    /** The order filled, the backend offered to withdraw this much, and the wallet is signing for it */
    onWithdrawal(grossAmount: string, orderId?: number) {
      show(buildLocalFuturesWithdrawal({
        build, quote, grossAmount, orderId, timestamp: getNow(),
      }));
    },
    onWithdrawalSettled(error?: string) {
      if (error && current) show(settleLocalFuturesActivity(current, false));
    },
    /** The operation ran to its end, with its order done or not. A withdrawal on its way is the backend row's. */
    onFinished(isDone: boolean) {
      if (current?.direction === 'deposit') show(settleLocalFuturesActivity(current, isDone));
    },
    /**
     * The operation threw. What the wallet sent stays a deposit; the backend row, if one comes, tells how the
     * operation really ended.
     */
    onFailed() {
      if (current?.direction === 'deposit') show(settleLocalFuturesActivity(current, false));
    },
  };
}

function buildBase(build: LocalFuturesBuild, quote: LocalFuturesQuote, timestamp: number, orderId?: number) {
  if (!build.activityId || quote.kind === 'unchanged') return undefined;

  return {
    kind: 'perps' as const,
    id: buildLocalTxId(build.activityId),
    timestamp,
    status: 'pending' as const,
    ...(build.positionId && {
      operation: {
        kind: quote.kind,
        positionId: build.positionId,
        assetId: quote.assetId,
        side: quote.side,
        leverage: quote.leverage,
        ...(orderId !== undefined && { orderId }),
        // A close realizes the whole unrealized P&L of the quote, give or take the price move since the review. A
        // reduce realizes a part of it the quote does not name.
        ...(quote.kind === 'close' && quote.profitLoss !== undefined && { realizedPnl: quote.profitLoss }),
      },
    }),
  };
}

function subtractFee(amount: string, fee: string) {
  if (!isPositive(amount)) return undefined;

  const net = Big(amount).minus(isPositive(fee) ? fee : 0);
  return net.gt(0) ? net.toString() : undefined;
}

function isPositive(value: string | undefined): value is string {
  if (!value) return false;

  try {
    return Big(value).gt(0);
  } catch {
    return false;
  }
}
