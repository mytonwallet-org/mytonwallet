import type {
  ApiChain,
  ApiPerpsAccountPosition,
  ApiPerpsBalanceWithdrawalQuote,
  ApiPerpsFees,
  ApiPerpsFill,
  ApiPerpsMarketAsset,
  ApiPerpsOperation,
  ApiPerpsOperationKind,
  ApiPerpsPositionSide,
  ApiPerpsQuote,
  ApiPerpsReceiptDetails,
  ApiSwapHistoryItem,
} from '../../../api/types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { Big } from '../../../lib/big.js';
import {
  getPerpsChargedAmount, isPerpsAmountEqual, isPerpsNumber, isPerpsWithdrawalRejected,
} from '../../../global/helpers/perps';
import { getIsSupportedChain } from '../../../util/chain';
import { getCexTrackingUrl } from '../../../util/swap/cex';
import { getPerpsAssetName, getPerpsPnlCaptionKey } from './formatPerps';

export type PerpsReceiptEvent =
  | 'opened'
  | 'increased'
  | 'reduced'
  | 'closed'
  | 'liquidated'
  | 'leverage'
  | 'balanceWithdrawal';

/**
 * How a receipt presents its operation, as on iOS: before the submission, submitted, done, or with a message that
 * needs attention or tells why it failed
 */
export type PerpsReceiptStatus = 'pending' | 'submitted' | 'completed' | 'attention' | 'failed';

/** Everything a Perps receipt can show. A field the history or the operation does not know stays empty. */
export type PerpsReceiptData = {
  event: PerpsReceiptEvent;
  /** A reduction that a liquidation forced, which leaves the rest of the position open */
  isPartialLiquidation?: boolean;
  /** The state of a local operation. A trade from the history has none, since it has executed. */
  state?: ApiPerpsOperation['state'];
  stage?: ApiPerpsOperation['stage'];
  error?: string;
  symbol: string;
  /** The name of the market, as in "Bitcoin" */
  name: string;
  /** A trade from the history may come without its side, and the receipt then names only the market */
  side?: ApiPerpsPositionSide;
  leverage?: number;
  time: number;
  openedAt?: number;
  amount?: string;
  amountBefore?: string;
  isAmountSigned?: boolean;
  /** The amount is the size of a trade from the history, which does not know the collateral */
  isAmountTradeSize?: boolean;
  invested?: string;
  profit?: string;
  closingValue?: string;
  sizeBefore?: string;
  sizeAfter?: string;
  /** The size is the size of the trade, since the history does not know the size of the position */
  isTradeSize?: boolean;
  price?: string;
  entryPrice?: string;
  exitPrice?: string;
  /** Negative for a worse price than `reviewedPrice`. Absent when it is too small. */
  slippage?: string;
  reviewedPrice?: string;
  paid?: string;
  received?: string;
  fees?: ApiPerpsFees;
  /** The fee of a trade whose breakdown is unknown */
  fee?: string;
  feeToken?: string;
  remainingCollateral?: string;
  transferId?: string;
  /** Chain of `transferId`. Absent until a hash is known. */
  transferChain?: ApiChain;
  /** 1Click swap id of a Near Intents deposit, shown next to the transfer. */
  nearSwapId?: string;
  /** Near Intents explorer page of that swap. A deposit memo has no documented link. */
  nearSwapUrl?: string;
  /** The Hyperliquid transaction of the trade, which arrives with the trade in the history */
  txHash?: string;
  filledSize?: string;
  areFeesEstimated?: boolean;
  withdrawal?: ApiPerpsBalanceWithdrawalQuote;
};

type PerpsReceiptFacts = {
  fill?: ApiPerpsFill;
  position?: ApiPerpsAccountPosition;
  details?: ApiPerpsReceiptDetails;
};

const EVENT_BY_KIND: Record<ApiPerpsOperationKind, PerpsReceiptEvent> = {
  open: 'opened',
  increase: 'increased',
  reduce: 'reduced',
  close: 'closed',
  leverage: 'leverage',
};

/**
 * The receipt of a trade from the history. The operation this app submitted for it adds its state. A trade opened
 * from the wallet feed may still be under way with no such operation, when another device submitted it.
 */
export function buildFillReceipt(
  fill: ApiPerpsFill,
  asset?: ApiPerpsMarketAsset,
  operation?: ApiPerpsOperation,
  isPending = false,
): PerpsReceiptData | undefined {
  const event = fill.eventKind;
  if (!event) return undefined;

  const withdrawal = fill.withdrawal?.status === 'completed' ? fill.withdrawal : undefined;
  const isClosing = event === 'closed' || event === 'liquidated';
  const isResize = event === 'increased' || event === 'reduced';
  const positionSize = isClosing ? fill.notionalBefore : fill.notionalAfter;
  const isAmountTradeSize = !isClosing && !isPerpsNumber(fill.collateralAfter)
    && isPerpsNumber(fill.notional) && Big(fill.notional).gte(0);

  return {
    event,
    isPartialLiquidation: fill.isPartialLiquidation,
    state: operation?.state ?? (isPending ? 'running' : undefined),
    error: operation?.error,
    symbol: asset?.symbol ?? fill.coin,
    name: asset ? getPerpsAssetName(asset) : fill.coin,
    side: fill.positionSide,
    leverage: fill.leverage,
    time: fill.time,
    openedAt: fill.positionOpenedAt,
    amount: isClosing ? fill.netPnl : isAmountTradeSize ? fill.notional : fill.collateralAfter,
    amountBefore: isResize && !isAmountTradeSize ? fill.collateralBefore : undefined,
    isAmountSigned: isClosing,
    isAmountTradeSize,
    invested: isClosing ? fill.collateralBefore : undefined,
    profit: event === 'reduced' || event === 'closed' ? fill.netPnl : undefined,
    closingValue: event === 'liquidated' ? withdrawal?.receivedAmount : undefined,
    sizeBefore: event === 'opened' || isClosing || positionSize === undefined ? undefined : fill.notionalBefore,
    sizeAfter: positionSize ?? fill.notional,
    isTradeSize: positionSize === undefined,
    price: event === 'opened' || event === 'increased' ? fill.px : undefined,
    entryPrice: event === 'reduced' || isClosing ? fill.entryPrice : undefined,
    exitPrice: isClosing || event === 'reduced' ? fill.px : undefined,
    paid: fill.deposit?.grossAmount,
    received: withdrawal?.receivedAmount,
    fees: fill.receiptFees,
    fee: fill.fee,
    feeToken: fill.feeToken,
    ...readTransferLink(fill.deposit, withdrawal),
    ...readNearSwapLink(fill.deposit),
    txHash: fill.txHash,
    filledSize: operation?.error === 'PerpsPartialFill' ? operation.filledSize : undefined,
  };
}

/**
 * The receipt of an operation this app submitted. Until the fill and the position report the execution, a running or
 * completed operation shows the estimates of its reviewed quote. The price waits for the execution, since the quote
 * only knows the market price.
 */
export function buildOperationReceipt(
  operation: ApiPerpsOperation,
  quote: ApiPerpsQuote,
  asset?: ApiPerpsMarketAsset,
  { fill, position, details }: PerpsReceiptFacts = {},
): PerpsReceiptData | undefined {
  // A withdrawal from the Hyperliquid balance is not a trade
  if (operation.kind === 'withdraw') return undefined;

  const event = EVENT_BY_KIND[operation.kind];
  const isClose = event === 'closed';
  const isReceiving = isClose || event === 'reduced';
  // The estimates describe a trade that went as reviewed, which a partial fill or a refused withdrawal did not
  const canUseEstimate = operation.error !== 'PerpsPartialFill'
    && !isPerpsWithdrawalRejected(operation)
    && (operation.state === 'running' || operation.state === 'completed');
  function getValue(actual?: string, estimate?: string) {
    return actual !== undefined || !canUseEstimate ? actual : estimate;
  }

  const withdrawal = fill?.withdrawal;
  const received = withdrawal
    ? (withdrawal.status === 'completed' ? withdrawal.receivedAmount : undefined)
    : details?.receiveAmount;
  const price = fill?.px ?? operation.averagePrice;
  const profitLoss = isClose ? getValue(fill?.netPnl, quote.profitLoss) : fill?.netPnl;
  const collateral = isClose
    ? undefined
    : getValue(fill?.collateralAfter ?? position?.collateral, quote.estimatedCollateral ?? quote.collateral);

  return {
    event,
    state: operation.state,
    stage: operation.stage,
    error: operation.error,
    symbol: asset?.symbol ?? quote.assetId,
    name: asset ? getPerpsAssetName(asset) : quote.assetId,
    side: fill?.positionSide ?? quote.side,
    leverage: fill?.leverage ?? quote.leverage,
    time: fill?.time ?? operation.createdAt,
    openedAt: fill?.positionOpenedAt,
    amount: isClose ? profitLoss : collateral,
    amountBefore: event === 'increased' || event === 'reduced'
      ? (fill?.collateralBefore ?? quote.previousCollateral)
      : undefined,
    isAmountSigned: isClose,
    invested: isClose ? (fill?.collateralBefore ?? quote.previousCollateral) : undefined,
    profit: isReceiving ? profitLoss : undefined,
    sizeBefore: event === 'opened' ? undefined : (fill?.notionalBefore ?? quote.notional),
    sizeAfter: isClose
      ? undefined
      : getValue(fill?.notionalAfter ?? position?.raw.positionValue, quote.notional),
    price: isReceiving ? undefined : price,
    entryPrice: isReceiving ? (fill?.entryPrice ?? quote.entryPrice) : undefined,
    exitPrice: isReceiving ? price : undefined,
    slippage: details?.slippage,
    reviewedPrice: details?.reviewedPrice,
    paid: isReceiving ? undefined : getValue(fill?.deposit?.grossAmount, getPerpsChargedAmount(quote)),
    received: isReceiving ? received : undefined,
    ...getOperationFees(quote, { fill, details }, canUseEstimate),
    remainingCollateral: getValue(details?.remainingCollateral, quote.estimatedRemainingCollateral),
    ...readTransferLink(fill?.deposit, withdrawal, operation),
    ...readNearSwapLink(fill?.deposit?.depositAddress ? fill.deposit : operation.nearDeposit),
    txHash: fill?.txHash,
    filledSize: operation.error === 'PerpsPartialFill' ? operation.filledSize : undefined,
  };
}

export function buildBalanceWithdrawalReceipt(operation: ApiPerpsOperation): PerpsReceiptData | undefined {
  const withdrawal = operation.balanceWithdrawal;
  if (!withdrawal) return undefined;

  return {
    event: 'balanceWithdrawal',
    state: operation.state,
    stage: operation.stage,
    error: operation.error,
    symbol: ARBITRUM_USDC_MAINNET.symbol,
    name: ARBITRUM_USDC_MAINNET.name,
    time: operation.createdAt,
    amount: operation.state === 'failed' ? undefined : withdrawal.receiveAmount,
    withdrawal,
  };
}

/** The deposit hash and its chain, or the Arbitrum withdrawal hash when the trade sent USDC back. */
function readTransferLink(
  deposit: ApiPerpsFill['deposit'],
  withdrawal: { txHash?: string } | undefined,
  operation?: ApiPerpsOperation,
) {
  if (deposit?.txHash) {
    const chain = deposit.chain && getIsSupportedChain(deposit.chain) ? deposit.chain : 'arbitrum';
    return { transferId: deposit.txHash, transferChain: chain };
  }
  if (withdrawal?.txHash) return { transferId: withdrawal.txHash, transferChain: 'arbitrum' as const };
  if (operation?.depositTxHash) {
    return { transferId: operation.depositTxHash, transferChain: operation.depositChain ?? 'arbitrum' };
  }
  return {};
}

type SwapCex = NonNullable<ApiSwapHistoryItem['cex']>;

/** The Near Intents explorer link of a perps deposit, built the same way as a swap's tracking link. */
function readNearSwapLink(deposit?: { correlationId?: string; depositAddress?: string; depositMemo?: string }) {
  if (!deposit?.depositAddress) return {};

  const cex: SwapCex = {
    payinAddress: deposit.depositAddress,
    payoutAddress: deposit.depositAddress,
    status: 'finished',
    transactionId: deposit.correlationId ?? deposit.depositAddress,
    payinExtraId: deposit.depositMemo,
  };
  const nearSwapUrl = getCexTrackingUrl('near-intents', cex);

  return { nearSwapId: cex.transactionId, ...(nearSwapUrl ? { nearSwapUrl } : {}) };
}

function getOperationFees(
  quote: ApiPerpsQuote,
  { fill, details }: PerpsReceiptFacts,
  canUseEstimate: boolean,
): Pick<PerpsReceiptData, 'fees' | 'fee' | 'feeToken' | 'areFeesEstimated'> {
  const settled = fill?.receiptFees ?? details?.fees;
  const reconciled = details?.fees;

  if (settled) {
    // The fill knows the trading fee, and the reconciled details add the bridge fee it lacks
    const isBridgeMissing = settled.bridge === undefined && reconciled?.bridge !== undefined
      && isPerpsAmountEqual(reconciled.trading, settled.trading);

    return { fees: isBridgeMissing ? { ...settled, bridge: reconciled.bridge, total: reconciled.total } : settled };
  }

  if (fill) return { fee: fill.fee, feeToken: fill.feeToken };

  if (canUseEstimate && quote.estimatedFees) return { fees: quote.estimatedFees, areFeesEstimated: true };

  return {};
}

/** The amount at the top of a receipt and the caption that names it. An unknown amount is left out. */
export function getPerpsReceiptSummary(data: PerpsReceiptData): {
  amount?: string;
  prevAmount?: string;
  captionKey?: string;
} {
  const { amount, amountBefore } = data;

  if (!isPerpsNumber(amount)) return {};

  return {
    amount,
    // An amount that did not change shows once, without an arrow
    prevAmount: isPerpsNumber(amountBefore) && !isPerpsAmountEqual(amountBefore, amount) ? amountBefore : undefined,
    captionKey: getSummaryCaptionKey(data, amount),
  };
}

/**
 * The status of a receipt and its message, as on iOS: a text key, or an error code. A trade from the history has
 * executed.
 */
export function getPerpsReceiptStatus({
  event, state, stage, error,
}: PerpsReceiptData): {
    status: PerpsReceiptStatus;
    messageKey?: string;
    errorCode?: string;
  } {
  if (event === 'balanceWithdrawal') return getBalanceWithdrawalStatus(state, stage, error);

  const isPartialFill = error === 'PerpsPartialFill';

  switch (state) {
    case undefined:
      return { status: 'completed' };
    case 'running':
      if (isPartialFill) return { status: 'attention', messageKey: 'PerpsPartialFill' };

      return { status: stage === 'preparing' ? 'pending' : 'submitted' };
    case 'failed':
      return { status: 'failed', errorCode: error };
    case 'partial':
      return { status: 'attention', messageKey: 'PerpsWithdrawalPending' };
    case 'completed':
      if (error?.startsWith('PerpsWithdrawalRejected')) return { status: 'attention', errorCode: error };
      if (isPartialFill) return { status: 'attention', messageKey: 'PerpsPartialFill' };

      return { status: 'completed' };
    default:
      return { status: 'attention', messageKey: 'PerpsExecutionUnknown' };
  }
}

function getBalanceWithdrawalStatus(
  state: PerpsReceiptData['state'], stage: PerpsReceiptData['stage'], error?: string,
): ReturnType<typeof getPerpsReceiptStatus> {
  switch (state) {
    case 'running':
      return { status: stage === 'withdrawal' ? 'submitted' : 'pending' };
    case 'completed':
      return { status: 'completed' };
    case 'failed':
      return { status: 'failed', errorCode: error };
    default:
      return {
        status: 'attention',
        messageKey: state === 'unknown' ? 'PerpsWithdrawalUnknown' : 'PerpsWithdrawalOnItsWay',
      };
  }
}

function getSummaryCaptionKey({ event, isAmountTradeSize }: PerpsReceiptData, amount: string) {
  if (event === 'closed' || event === 'liquidated') return getPerpsPnlCaptionKey(amount);
  if (isAmountTradeSize) return 'Trade Size';

  return event === 'opened' || event === 'increased' ? 'Invested' : undefined;
}
