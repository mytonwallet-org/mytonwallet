import type {
  ApiFuturesActivity, ApiOperation, ApiPerpsDraftRequest, ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation,
  ApiPerpsOrderOperation, ApiPerpsQuote,
} from '../../api/types';
import type { RoundingMode } from '../../lib/big.js';
import type { Account, PerpsAccountSnapshot, PerpsErrorDetails, PerpsTradeState } from '../types';
import { SWAP_ROUTERS_UNAVAILABLE_ERROR } from '../../api/types/swap';

import { ARBITRUM_USDC_MAINNET } from '../../config';
import { Big } from '../../lib/big.js';
import { parseTxId } from '../../util/activities';
import { getIsViewAccountDisabled } from '../../util/isViewAccount';
import { PERPS_ERROR_AMOUNT_KEYS } from '../../util/perpsErrorFields';
import { getPerpsBalanceDebit } from '../../api/common/perpsPresentation';
import { errorCodeToMessage, isApiDisplayError } from './errors';

export const PERPS_DEFAULT_LEVERAGE = 2;
export const PERPS_AMOUNT_DECIMALS = 2;
export const PERPS_ONBOARDING_BANNER_ID = 'perps-onboarding';
// After a failed read, data older than this shows as outdated
export const PERPS_DATA_OUTDATED_AGE = 60 * 1000;

// How long after an order completes Activity keeps it in place of its trade, as on iOS
const PERPS_TRADE_AWAIT = 5 * 60 * 1000;

const NON_ZERO_DIGIT_REGEX = /[1-9]/;
const PERPS_ERROR_CODE_REGEX = /\bPerps[A-Za-z]+/;
// Digits with at most one point and no sign or exponent, as the iOS app accepts them
const PERPS_DECIMAL_REGEX = /^(\d+(\.\d*)?|\.\d+)$/;
const PERPS_ERROR_KEYS = [
  'PerpsReviewChanged', 'PerpsDataOutdated', 'PerpsWithdrawalPending', 'PerpsQuoteExpired',
  'PerpsInsufficientUsdc', 'PerpsInsufficientGas',
  'PerpsAmountTooSmall', 'PerpsUnchanged', 'PerpsOrderTooSmall', 'PerpsOrderNotFilled',
  'PerpsOrderNotPlaced', 'PerpsInsufficientMargin', 'PerpsOrderRejected',
  'PerpsPositionChanged', 'PerpsPositionExists', 'PerpsOperationPending',
  'PerpsUnsupportedAccount', 'PerpsInvalidLeverage', 'PerpsInvalidAmount', 'PerpsChangeLeverageSeparately',
  'PerpsTradingUnavailable', 'PerpsIncompleteData', 'PerpsReviewUpdated', 'PerpsExecutionUnknown',
  'PerpsInsufficientBalance', 'PerpsInsufficientDeposit', 'PerpsMarketNeedsUnifiedAccount',
  'PerpsNothingToWithdraw', 'PerpsWithdrawalRejected',
  'PerpsRequiresMultichainWallet', 'PerpsRequiresOwnWallet',
  'PerpsRegionCloseOnly', 'PerpsRegionRestricted',
];
const PERPS_SWAP_ERROR_KEYS = new Map([
  ['Insufficient liquidity', 'Insufficient liquidity'],
  ['Pair not found', 'Invalid Pair'],
  ['Too small amount', '$swap_too_small_amount'],
  ['No swap quote available', '$swap_quote_unavailable'],
  [SWAP_ROUTERS_UNAVAILABLE_ERROR, '$swap_service_unavailable'],
]);

export const PERPS_OUTDATED_QUOTE_ERRORS = ['PerpsQuoteExpired', 'PerpsReviewChanged'];
export const PERPS_POSITION_CHANGED_ERRORS = ['PerpsPositionChanged', 'PerpsPositionExists'];

/**
 * An order that completed on the venue, known by its order ID or, for one the backend placed once its deposit arrived,
 * by that backend activity. The history lists its trade only once it is read after that.
 */
export function isPerpsOrderCompleted(operation: ApiPerpsOperation, longOperations?: ApiOperation[]) {
  if (operation.state !== 'completed' || operation.kind === 'withdraw' || operation.kind === 'leverage') return false;

  const order = findPerpsOrderOperation(operation, longOperations)?.order;

  return operation.orderId !== undefined || order?.result?.orderId !== undefined || order?.activityId !== undefined;
}

/**
 * A completed order that Activity keeps in place of its trade until the history lists it, as on iOS. The time counts
 * from the completion of its long operation, which has its ID, or from its start for an order paid from the Futures
 * balance, which has none and fills within moments.
 */
export function isPerpsOrderAwaitingTrade(
  operation: ApiPerpsOperation, longOperations?: ApiOperation[], fills?: ApiPerpsFill[], now = Date.now(),
) {
  if (!isPerpsOrderCompleted(operation, longOperations)) return false;
  if (fills?.some((fill) => isPerpsOperationTrade(fill, operation, longOperations))) return false;

  const completedAt = longOperations?.find(({ id, state }) => id === operation.id && state === 'completed')?.updatedAt;

  return now - (completedAt ?? operation.createdAt) < PERPS_TRADE_AWAIT;
}

/**
 * The trade of an order: the one the backend activity that placed a deposit-funded order made, or the one with its
 * order ID, as on iOS and Android
 */
export function isPerpsOperationTrade(
  fill: ApiPerpsFill, operation: PerpsTradeOperation, longOperations?: ApiOperation[], marketName?: string,
) {
  const order = findPerpsOrderOperation(operation, longOperations)?.order;
  const orderId = operation.orderId ?? order?.result?.orderId;
  // An order ID names an order within the book of one market, so the market of the trade has to match as well: by its
  // asset, or by its wire name (`marketName`, when known) for a trade that names no asset
  const isInMarket = fill.assetId
    ? fill.assetId === operation.assetId
    : marketName === undefined || fill.coin === marketName;

  return (order?.activityId !== undefined && fill.activityId === order.activityId)
    || (orderId !== undefined && fill.oid === orderId && isInMarket);
}

/** What `isPerpsOperationTrade` reads of an operation, which a row of the wallet feed also has but for its ID */
type PerpsTradeOperation = Pick<ApiPerpsOperation, 'orderId' | 'assetId'> & { id?: string };

export type PerpsUncertainStep = 'deposit' | 'trade' | 'withdrawal';

/**
 * The step of an order or a withdrawal whose outcome the app could not confirm, as its long operation says. It may have
 * gone through, so the positions or the wallet activity tell, and it is not offered again.
 */
export function getPerpsUncertainStep(
  operation: ApiPerpsOperation, longOperations?: ApiOperation[],
): PerpsUncertainStep | undefined {
  switch (findPerpsOrderOperation(operation, longOperations)?.error?.code) {
    case 'deposit_uncertain':
      return 'deposit';
    case 'order_uncertain':
      return 'trade';
    case 'withdrawal_uncertain':
      return 'withdrawal';
    default:
      return undefined;
  }
}

/** Where the user sees how a step the app could not confirm ended, as on iOS and Android */
export function getPerpsUncertainHintKey(step: PerpsUncertainStep) {
  return step === 'trade' ? '$operation_check_positions' : '$operation_check_activity';
}

/** The long operation of an order or a withdrawal, which has its ID */
function findPerpsOrderOperation(operation: { id?: string }, longOperations?: ApiOperation[]) {
  return operation.id === undefined ? undefined : longOperations?.find((item): item is ApiPerpsOrderOperation => (
    item.kind === 'perpsOrder' && item.id === operation.id
  ));
}

export function isPerpsTradeUnderWay(operation: ApiPerpsOperation) {
  return operation.kind !== 'withdraw' && operation.stage !== 'preparing' && isPerpsOperationUnderWay(operation);
}

export function isPerpsOperationUnderWay({ state }: ApiPerpsOperation) {
  return state === 'running' || state === 'partial' || state === 'unknown';
}

/**
 * An order or a withdrawal that ended and left funds for the user to use: a failure, a partial fill or a refused
 * withdrawal. A failure that only returned the user to the review is not one, as nothing moved.
 */
export function isPerpsOperationStopped(operation: ApiPerpsOperation) {
  if (operation.state === 'failed') {
    return !getIsPerpsReviewAgainFailure(operation) && !isPerpsOperationUnsent(operation);
  }

  return operation.state === 'completed' && Boolean(operation.error);
}

export function isPerpsOperationUnsent({ state, stage }: ApiPerpsOperation) {
  return state === 'failed' && stage === 'preparing';
}

/** The wallet cannot open a Futures position: it has no Arbitrum address, or the app cannot sign with it */
export function getIsPerpsAccountDisabled(account: Account) {
  return getIsViewAccountDisabled(account) || account.type === 'hardware' || !account.byChain.arbitrum;
}

/** A failure that only sends the user back to the review: the quote or the position changed before anything moved */
export function getIsPerpsReviewAgainFailure({ state, error }: ApiPerpsOperation) {
  return state === 'failed' && [...PERPS_OUTDATED_QUOTE_ERRORS, ...PERPS_POSITION_CHANGED_ERRORS]
    .some((code) => error?.includes(code));
}

export function getDoesPerpsOperationNeedRiskDisclosure(kind: ApiPerpsQuote['kind']) {
  return kind === 'open' || kind === 'increase' || kind === 'leverage';
}

/**
 * The SDK draft of the trade form. An edit changes only the amount and keeps the leverage. An opening percentage goes as
 * `fraction`, which the SDK applies to the exact available balance.
 * `depositFrom` selects the origin token of a Near Intents open or increase. `amount` stays the USDC collateral.
 */
export function buildPerpsDraft(
  trade: PerpsTradeState,
  options?: { leverage?: number; depositFrom?: ApiPerpsDraftRequest['depositFrom']; slippage?: number },
): ApiPerpsDraftRequest {
  const base = {
    assetId: trade.assetId,
    side: trade.side,
    leverage: options?.leverage ?? trade.leverage,
    ...(options?.slippage !== undefined && { slippage: options.slippage }),
    ...(options?.depositFrom
      ? { depositFrom: options.depositFrom }
      : trade.fundingSource === 'balance' && { funding: trade.fundingSource }),
  };
  const fraction = trade.fraction !== undefined ? { fraction: trade.fraction } : undefined;

  if (trade.kind === 'close') {
    return { ...base, amount: '0', editing: true, close: true };
  }

  if (trade.kind !== 'edit') {
    return { ...base, amount: trade.amount || '0', ...fraction };
  }

  return { ...base, amount: trade.amount || '0', editing: true };
}

/** The share of an amount at the precision of the field. Opening shares round down to stay within the balance. */
export function getPerpsFractionAmount(
  base: string | undefined, percent: number, decimals = PERPS_AMOUNT_DECIMALS, rounding: RoundingMode = Big.roundDown,
) {
  if (!isPerpsNumber(base)) return undefined;

  const amount = Big(base).times(percent).div(100).round(decimals, rounding);
  return amount.gt(0) ? amount.toFixed() : '';
}

/** The amount field holds more than zero, which a typed number like "0.00" does not */
export function hasPerpsAmount(amount?: string) {
  return NON_ZERO_DIGIT_REGEX.test(amount ?? '');
}

/** Both amounts are numbers of the same value, as "100" and "100.0" are */
export function isPerpsAmountEqual(amount?: string, other?: string) {
  return isPerpsNumber(amount) && isPerpsNumber(other) && Big(amount).eq(other);
}

export function getPerpsChargedAmount(quote: ApiPerpsQuote) {
  const { estimatedBalanceCharge, paymentAmount, funding } = quote;
  if (estimatedBalanceCharge !== undefined) return estimatedBalanceCharge;

  return funding === 'balance' ? getPerpsBalanceDebit(quote) ?? paymentAmount : paymentAmount;
}

export function isPerpsNumber(value?: string): value is string {
  if (value === undefined || value === '') return false;

  try {
    Big(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * The SDK code of a failed Perps call, such as `PerpsQuoteExpired` from `PerpsQuoteExpired: …`, or a general API code
 * such as `ServerError`. Known swap errors keep their message for translation. Other messages become `PerpsUnavailable`.
 */
export function getPerpsErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const code = message.match(PERPS_ERROR_CODE_REGEX)?.[0];
  if (code) return code;

  return PERPS_SWAP_ERROR_KEYS.has(message) || isApiDisplayError(message) ? message : 'PerpsUnavailable';
}

export function isRetryablePerpsPreviewError(error?: string) {
  return error === 'PerpsUnavailable' || error === SWAP_ROUTERS_UNAVAILABLE_ERROR;
}

/**
 * The amounts the SDK attaches to a failed Perps call, which the trade screens show instead of the general text of the
 * code. An amount that is not a plain decimal and an `isMinimumExclusive` that is not a boolean are dropped.
 */
export function getPerpsErrorDetails(error: unknown): PerpsErrorDetails | undefined {
  if (!(error instanceof Error)) return undefined;

  const fields = error as Error & Record<string, unknown>;
  const details: PerpsErrorDetails = {};
  for (const key of PERPS_ERROR_AMOUNT_KEYS) {
    const value = fields[key];
    if (typeof value === 'string' && PERPS_DECIMAL_REGEX.test(value)) details[key] = value;
  }
  if (details.minimumAmount !== undefined && typeof fields.isMinimumExclusive === 'boolean') {
    details.isMinimumExclusive = fields.isMinimumExclusive;
  }
  if (typeof fields.symbol === 'string' && /^[^\s%]{1,32}$/.test(fields.symbol)) {
    details.symbol = fields.symbol;
  }

  return Object.keys(details).length ? details : undefined;
}

/** The text key of an SDK or API error code. A code the app does not know gets the generic unavailability text. */
export function getPerpsErrorKey(code?: string) {
  const swapKey = code === undefined ? undefined : PERPS_SWAP_ERROR_KEYS.get(code);
  if (swapKey) return swapKey;

  const key = code && PERPS_ERROR_KEYS.find((errorKey) => code.includes(errorKey));
  if (key) return key;
  // Hyperliquid refused the signed order. That is a rejected order, not an outage of the futures API.
  if (code?.includes('[HL_EXCHANGE_ERROR]')) return 'PerpsOrderRejected';

  return code && isApiDisplayError(code) ? errorCodeToMessage(code) : 'PerpsUnavailable';
}

/** A trade whose proceeds Hyperliquid refused to withdraw, so the USDC stayed on the Hyperliquid balance */
export function isPerpsWithdrawalRejected(operation: ApiPerpsOperation) {
  return operation.kind !== 'withdraw' && Boolean(operation.error?.startsWith('PerpsWithdrawalRejected'));
}

/** A filled close or reduce whose withdrawal to the wallet waits for the user to confirm it, which signs it */
export function isPerpsPayoutAwaitingAuthorization(operation: ApiPerpsOperation) {
  return (operation.kind === 'close' || operation.kind === 'reduce') && operation.state === 'partial'
    && isPerpsTradeFilled(operation);
}

/** A filled trade can finish before its separate withdrawal */
export function isPerpsTradeFilled(operation: ApiPerpsOperation) {
  if (operation.kind === 'withdraw' || operation.kind === 'leverage'
    || operation.error === 'PerpsPartialFill') return false;
  if (isPerpsNumber(operation.filledSize) && isPerpsNumber(operation.submittedOrderSize)
    && Big(operation.filledSize).lt(operation.submittedOrderSize)) return false;

  return (operation.state === 'completed' && !operation.error)
    || ((operation.kind === 'close' || operation.kind === 'reduce')
      && operation.orderId !== undefined && operation.orderStatus === 'filled');
}

/** Trades without `activityId` are told apart by their time, market and order */
export function getPerpsFillKey(fill: ApiPerpsFill) {
  return fill.activityId ?? `${fill.time}:${fill.coin}:${fill.oid}`;
}

const FILL_EVENT_BY_OPERATION: Partial<Record<
  NonNullable<ApiFuturesActivity['operation']>['kind'], ApiPerpsFill['eventKind']
>> = {
  open: 'opened',
  increase: 'increased',
  reduce: 'reduced',
  close: 'closed',
  liquidate: 'liquidated',
};

/** The ticker of a market by its id, as in "BTC" for `hyperliquid:hl:BTC`, for a market the catalogue lacks */
export function getPerpsAssetIdSymbol(assetId: string) {
  return assetId.slice(assetId.lastIndexOf(':') + 1);
}

/**
 * The trade of a perps row of the wallet feed, for the receipt that shows a trade from the history. The row knows
 * the trade by its journal: the market, the side, the leverage and the transfer to or from the wallet. What only the
 * venue reports (the price, the size, the P&L) stays empty until the history brings the trade itself.
 *
 * A leverage change is no trade of the history, and a bare transfer belongs to no market, so they have no receipt.
 */
export function buildFuturesActivityFill(
  activity: ApiFuturesActivity,
  asset?: Pick<ApiPerpsMarketAsset, 'name'>,
): ApiPerpsFill | undefined {
  const { operation } = activity;
  const eventKind = operation && FILL_EVENT_BY_OPERATION[operation.kind];
  if (!operation || !eventKind) return undefined;

  return {
    activityId: parseTxId(activity.id).hash,
    assetId: operation.assetId,
    leverage: operation.leverage,
    // The receipt finds the market by its wire name, and names an unknown market by its ticker
    coin: asset?.name ?? getPerpsAssetIdSymbol(operation.assetId),
    oid: operation.orderId,
    time: activity.timestamp,
    feeToken: ARBITRUM_USDC_MAINNET.symbol,
    eventKind,
    positionSide: operation.side,
    ...(activity.direction === 'deposit'
      ? { deposit: activity.deposit }
      : { withdrawal: activity.withdrawal }),
  };
}

/**
 * The fill of the operation in the loaded history, which carries its actual fees and withdrawal: the trade of its
 * backend activity or of its order ID (`isPerpsOperationTrade`)
 */
export function findPerpsOperationFill(
  operation: PerpsTradeOperation, fills?: ApiPerpsFill[], longOperations?: ApiOperation[], marketName?: string,
) {
  return fills?.find((fill) => isPerpsOperationTrade(fill, operation, longOperations, marketName));
}

/**
 * The position right after the operation, once the snapshot shows it. The receipt keeps this position, since a later
 * snapshot also reflects price moves and later trades.
 */
export function findPerpsReceiptPosition(
  operation: ApiPerpsOperation,
  quote: ApiPerpsQuote,
  snapshot?: PerpsAccountSnapshot,
  fill?: ApiPerpsFill,
) {
  if ((operation.state !== 'completed' && operation.state !== 'partial') || !snapshot) return undefined;
  if (snapshot.timestamp < operation.createdAt) return undefined;

  const position = snapshot.positions.find(({ assetId }) => assetId === operation.assetId);
  if (!position || snapshot.unavailableDexs.includes(position.dex)) return undefined;
  if (position.side !== quote.side || position.raw.leverage.value !== quote.leverage) return undefined;

  // A trade changes the size, so the position shows the trade only when its size is the size after the fill. The sizes
  // are compared by value without sign, since `position.size` has none and one size may come as `0.20` and `0.2`.
  const sizeAfterFill = fill && (operation.positionSize ?? fill.sizeAfter);
  const isPositionAfterFill = isPerpsNumber(sizeAfterFill) && Big(sizeAfterFill).abs().eq(position.size);
  if (operation.kind !== 'leverage' && !isPositionAfterFill) return undefined;

  // eslint-disable-next-line no-null/no-null -- A position without a liquidation price uses null in the SDK.
  return { ...position, raw: { ...position.raw, liquidationPx: null } };
}
