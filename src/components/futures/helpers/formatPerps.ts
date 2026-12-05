import type {
  ApiPerpsMarketAsset,
  ApiPerpsOperation,
  ApiPerpsOperationKind,
  ApiPerpsPositionSide,
  ApiPerpsQuote,
} from '../../../api/types';
import type { PerpsCurrency, PerpsErrorDetails } from '../../../global/types';
import type { RoundingMode } from '../../../lib/big.js';
import type { LangFn } from '../../../util/langProvider';

import { ARBITRUM, ARBITRUM_USDC_MAINNET, CURRENCIES } from '../../../config';
import { Big } from '../../../lib/big.js';
import {
  getPerpsErrorKey, isPerpsNumber, isPerpsWithdrawalRejected, PERPS_AMOUNT_DECIMALS,
} from '../../../global/helpers/perps';
import { formatTimeUnit } from '../../../util/dateFormat';
import {
  formatCurrency, formatCurrencyExtended, formatCurrencySimple, formatNumber, getShortCurrencySymbol, MISSING_VALUE,
} from '../../../util/formatNumber';
import { toNativeDigits } from '../../../util/nativeDigits';

type AmountRounding = { decimals: number; roundingMode: RoundingMode };

const ONE_CENT = '0.01';
const QUANTITY_DECIMALS = 12;
const FUNDING_DECIMALS = 6;
const WHOLE_UNITS: AmountRounding = { decimals: 0, roundingMode: Big.roundHalfUp };
const ROUNDING_BY_CURRENCY: Partial<Record<PerpsCurrency['code'], AmountRounding>> = {
  BTC: { decimals: 4, roundingMode: Big.roundUp },
};

const SIDE_LABEL_KEYS: Record<ApiPerpsPositionSide, string> = {
  long: 'Long',
  short: 'Short',
};

const OPERATION_TITLE_KEYS: Record<ApiPerpsOperationKind, string> = {
  open: 'Open Position',
  increase: 'Increase Position',
  reduce: 'Reduce Position',
  close: 'Close Position',
  leverage: 'PerpsChangeLeverage',
};

export function getSideLabel(lang: LangFn, side: ApiPerpsPositionSide) {
  return lang(SIDE_LABEL_KEYS[side]);
}

export function formatLeverage(leverage: number) {
  return toNativeDigits(`${leverage}x`);
}

/** The leverage and the side, as in "5x Long" */
export function formatLeverageDirection(lang: LangFn, leverage: number, side: ApiPerpsPositionSide) {
  return lang('$perps_leverage_direction', [toNativeDigits(String(leverage)), getSideLabel(lang, side)]) as string;
}

/** The ticker, the leverage and the side, as in "BTC 5x Long" */
export function formatPositionLabel(lang: LangFn, symbol: string, leverage: number, side: ApiPerpsPositionSide) {
  return `${symbol} ${formatLeverageDirection(lang, leverage, side)}`;
}

export function getPerpsAssetName(asset: Pick<ApiPerpsMarketAsset, 'displayName' | 'symbol'>) {
  return asset.displayName ?? asset.symbol;
}

/** The ticker of a market before the catalogue loads, as in "SKHX" for the coin "xyz:SKHX" of a HIP-3 market */
export function getPerpsCoinSymbol(coin: string) {
  return coin.slice(coin.indexOf(':') + 1);
}

export function getOperationTitle(lang: LangFn, kind: ApiPerpsOperationKind) {
  return lang(OPERATION_TITLE_KEYS[kind]);
}

/** A USDC amount the user pays or receives on Arbitrum */
export function formatPerpsUsdc(value?: string) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return formatCurrency(value, ARBITRUM_USDC_MAINNET.symbol);
}

/**
 * The Arbitrum gas of the deposit an order makes, or `undefined` for an order that deposits nothing and pays no gas.
 * A wallet without enough ETH pays the gas in USDC. A deposit the SDK could not estimate shows a dash.
 */
export function formatPerpsNetworkFee(quote: ApiPerpsQuote, currency: PerpsCurrency) {
  const { estimatedNetworkFeeUsdc, estimatedNetworkFeeUsd, estimatedNetworkFeeEth } = quote;
  // The origin chain's fee is known only when the deposit is signed, so the form does not show an Arbitrum dash
  if (quote.funding === 'nearIntents') return undefined;
  if (isPerpsNumber(estimatedNetworkFeeUsdc)) return formatPerpsUsdcRounded(estimatedNetworkFeeUsdc);
  if (isPerpsNumber(estimatedNetworkFeeUsd)) return formatPerpsFeeRounded(estimatedNetworkFeeUsd, currency);
  if (isPerpsNumber(estimatedNetworkFeeEth)) return formatCurrency(estimatedNetworkFeeEth, ARBITRUM.symbol);

  // A reduce or a close returns the margin, and the Hyperliquid balance pays without a deposit
  const isDeposit = quote.funding !== 'balance' && quote.receiveStatus !== 'pending' && Number(quote.paymentAmount) > 0;

  return isDeposit ? MISSING_VALUE : undefined;
}

/** A dollar amount from the SDK in the base currency of the user */
export function convertPerpsMoney(value: string, { rate }: PerpsCurrency) {
  return Big(value).mul(rate).toString();
}

export function getPerpsCurrencySymbol({ code }: PerpsCurrency) {
  return getShortCurrencySymbol(code);
}

/**
 * A dollar amount from the SDK, as Hyperliquid quotes every market and settles every position in USDC, shown in the
 * base currency of the user. A missing or broken value shows a dash, never zero.
 */
export function formatPerpsMoney(value: string | undefined, currency: PerpsCurrency) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return formatCurrency(convertPerpsMoney(value, currency), getPerpsCurrencySymbol(currency));
}

export function formatPerpsRoundedNumber(amount: string, currency?: PerpsCurrency) {
  const { value, fractionDigits } = roundPerpsAmount(amount, currency && ROUNDING_BY_CURRENCY[currency.code]);

  return formatNumber(value, fractionDigits);
}

export function formatPerpsMoneyRounded(value: string | undefined, currency: PerpsCurrency) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return formatCurrencySimple(
    formatPerpsRoundedNumber(convertPerpsMoney(value, currency), currency), getPerpsCurrencySymbol(currency),
  );
}

export function formatPerpsSignedMoneyRounded(value: string | undefined, currency: PerpsCurrency) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  const { value: amount, fractionDigits } = roundPerpsAmount(
    convertPerpsMoney(value, currency), ROUNDING_BY_CURRENCY[currency.code],
  );
  if (Big(amount).eq(0)) return formatPerpsMoneyRounded(value, currency);

  return formatCurrencyExtended(amount, getPerpsCurrencySymbol(currency), false, fractionDigits);
}

export function formatPerpsFeedbackMoney(value: string, currency: PerpsCurrency, shouldShowSign?: boolean) {
  const formatted = shouldShowSign
    ? formatPerpsSignedMoneyRounded(value, currency)
    : formatPerpsMoneyRounded(value, currency);

  return CURRENCIES[currency.code].decimals === 2 ? formatted.replace(/\b0\.\d(?=\s|$)/, '$&0') : formatted;
}

export function formatPerpsUsdcRounded(value?: string) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return formatCurrencySimple(formatPerpsRoundedNumber(value), ARBITRUM_USDC_MAINNET.symbol);
}

export function formatPerpsFeeRounded(value: string | undefined, currency: PerpsCurrency) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return formatTinyPerpsFee(value, currency) ?? formatPerpsMoneyRounded(value, currency);
}

/** A signed dollar amount, as in "+ $30". Zero has no sign. */
export function formatPerpsSignedMoney(value: string | undefined, currency: PerpsCurrency) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  const amount = Big(value);
  if (amount.eq(0)) return formatPerpsMoney(value, currency);

  return formatCurrencyExtended(
    convertPerpsMoney(value, currency), getPerpsCurrencySymbol(currency), false, undefined, amount.lt(0),
  );
}

/** The colour role of a signed amount. Zero is neutral. */
export function getPerpsValueTone(value?: string): 'positive' | 'negative' | undefined {
  if (!isPerpsNumber(value)) return undefined;

  const amount = Big(value);
  if (amount.eq(0)) return undefined;

  return amount.gt(0) ? 'positive' : 'negative';
}

/** The caption of a realized result. A zero result is a profit, as on iOS. */
export function getPerpsPnlCaptionKey(value?: string) {
  if (!isPerpsNumber(value)) return 'Profit and Loss';

  return getPerpsValueTone(value) === 'negative' ? 'Loss' : 'Profit';
}

/** A coin amount, as in "1,250.005 BTC" */
export function formatPerpsQuantity(symbol: string, value?: string) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return toNativeDigits(formatCurrency(Big(value).abs(), symbol, QUANTITY_DECIMALS, false, true));
}

/** An amount the SDK reports in full precision, rounded for a notice, as in "0.000125" */
export function formatPerpsRequiredAmount(value: string) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return toNativeDigits(Big(value).round(FUNDING_DECIMALS, Big.roundHalfUp).toFixed());
}

/** A ratio from the SDK, such as `returnOnEquity`, as a percentage */
export function getPerpsRatioPercent(ratio?: string) {
  return isPerpsNumber(ratio) ? Number(Big(ratio).times(100)) : undefined;
}

/** The funding rate of the market, as in "0.0013%" */
export function formatPerpsFundingPercent({ context }: ApiPerpsMarketAsset) {
  if (!isPerpsNumber(context.fundingPercent)) return MISSING_VALUE;

  return toNativeDigits(`${Big(context.fundingPercent).round(FUNDING_DECIMALS, Big.roundHalfUp).toFixed()}%`);
}

/** The funding rate together with its interval, as in "0.0013% · 1h" */
export function formatPerpsFundingRate(lang: LangFn, asset: ApiPerpsMarketAsset) {
  const rate = formatPerpsFundingPercent(asset);
  const { fundingIntervalHours } = asset.context;
  if (rate === MISSING_VALUE || !fundingIntervalHours) return rate;

  return `${rate} · ${formatTimeUnit(lang.code!, fundingIntervalHours, 'hour')}`;
}

/** The text of an SDK or API error code. The amounts the SDK named in the error make the text exact, as on iOS. */
export function getPerpsErrorText(lang: LangFn, code?: string, details?: PerpsErrorDetails) {
  return (code && details && getPerpsErrorDetailsText(lang, code, details)) || lang(getPerpsErrorKey(code));
}

export function getOperationMessage(lang: LangFn, operation: ApiPerpsOperation) {
  if (isPerpsWithdrawalRejected(operation)) return getPerpsErrorText(lang, operation.error);
  if (operation.kind === 'withdraw') return getWithdrawalMessage(lang, operation);

  switch (operation.state) {
    case 'running':
      return lang('PerpsProcessing');
    case 'partial':
      return lang('PerpsWithdrawalPending');
    case 'unknown':
      return lang('PerpsExecutionUnknown');
    case 'failed':
      return getPerpsErrorText(lang, operation.error);
    default:
      return lang(operation.error === 'PerpsPartialFill' ? 'PerpsPartialFill' : 'PerpsReconciled');
  }
}

/** The operation and its market, as in "Increase Position · BTC" */
export function getOperationBannerTitle(lang: LangFn, operation: ApiPerpsOperation, symbol?: string) {
  if (operation.kind === 'withdraw') return formatTitleWithSymbol(lang('Withdrawal'), ARBITRUM_USDC_MAINNET.symbol);

  const title = operation.kind === 'leverage' ? lang('Edit Position') : getOperationTitle(lang, operation.kind);

  return formatTitleWithSymbol(title, symbol);
}

/** A title together with its market, as in "Increase Position · BTC" */
function formatTitleWithSymbol(title: string, symbol?: string) {
  return symbol ? `${title} · ${symbol}` : title;
}

function roundPerpsAmount(value: string, { decimals, roundingMode } = WHOLE_UNITS) {
  const amount = Big(value);
  if (amount.abs().lt(Big(1).div(10 ** decimals))) return { value };

  return { value: amount.round(decimals, roundingMode).toFixed(), fractionDigits: decimals };
}

function formatTinyPerpsFee(value: string, currency: PerpsCurrency) {
  const amount = Big(convertPerpsMoney(value, currency));
  const minShown = Big(1).div(10 ** CURRENCIES[currency.code].decimals);
  if (amount.lte(0) || amount.gte(minShown)) return undefined;

  return `<${formatCurrency(minShown, getPerpsCurrencySymbol(currency))}`;
}

function getPerpsErrorDetailsText(lang: LangFn, code: string, details: PerpsErrorDetails) {
  const { minimumAmount, isMinimumExclusive, minimumReduction, requiredBalance, availableBalance } = details;

  if (code === 'PerpsAmountTooSmall' && minimumAmount !== undefined) {
    const amount = formatPerpsRequiredAmount(getPerpsShownMinimum(minimumAmount, isMinimumExclusive));

    // The minimum names its token since it can be in the token paid with on iOS and Android; Classic reads it in USDC
    return lang('$perps_minimum_amount', { amount, symbol: ARBITRUM_USDC_MAINNET.symbol }) as string;
  }
  if (code === 'PerpsAmountTooSmall' && minimumReduction !== undefined) {
    return lang('$perps_minimum_reduction', { amount: formatPerpsRequiredAmount(minimumReduction) }) as string;
  }
  if (code === 'PerpsInsufficientDeposit' && details.symbol && availableBalance !== undefined) {
    const available = formatPerpsRequiredAmount(availableBalance);
    const symbol = details.symbol;
    if (requiredBalance === undefined) return lang('$perps_available_deposit', { available, symbol }) as string;

    return lang('$perps_required_deposit', {
      required: formatPerpsRequiredAmount(requiredBalance), available, symbol,
    }) as string;
  }
  if (code !== 'PerpsInsufficientBalance' || availableBalance === undefined) return undefined;

  const available = formatPerpsRequiredAmount(availableBalance);
  if (requiredBalance === undefined) return lang('$perps_available_balance', { available }) as string;

  return lang('$perps_required_balance', { required: formatPerpsRequiredAmount(requiredBalance), available }) as string;
}

// The field takes whole cents, so the minimum rounds up to an amount that passes. An exclusive minimum is passed only
// by an amount above it, which is one cent more than its value rounded down.
function getPerpsShownMinimum(minimumAmount: string, isExclusive?: boolean) {
  if (!isExclusive) return Big(minimumAmount).round(PERPS_AMOUNT_DECIMALS, Big.roundUp).toFixed();

  return Big(minimumAmount).round(PERPS_AMOUNT_DECIMALS, Big.roundDown).plus(ONE_CENT).toFixed();
}

// A withdrawal from the Hyperliquid balance reaches the wallet minutes after Hyperliquid accepts it
function getWithdrawalMessage(lang: LangFn, operation: ApiPerpsOperation) {
  switch (operation.state) {
    case 'running':
      return lang('PerpsWithdrawalProcessing');
    case 'unknown':
      return lang('PerpsWithdrawalUnknown');
    case 'failed':
      return getPerpsErrorText(lang, operation.error);
    default:
      return lang('PerpsWithdrawalOnItsWay');
  }
}
