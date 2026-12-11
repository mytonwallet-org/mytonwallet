import type { ApiBaseCurrency, ApiCurrencyRates, ApiTokenWithPrice } from '../api/types';
import type { RoundingMode } from '../lib/big.js';

import { CURRENCIES, DEFAULT_PRICE_CURRENCY, WHOLE_PART_DELIMITER } from '../config';
import { Big } from '../lib/big.js';
import { bigintAbs } from './bigint';
import { calculateTokenPrice } from './calculatePrice';
import { toDecimal } from './decimals';
import { toNativeDigits } from './nativeDigits';
import withCache from './withCache';

/** A value the app doesn't know */
export const MISSING_VALUE = '—';
/** The symbol of the currency prices are quoted in, which Futures shows dollars with */
export const PRICE_CURRENCY_SYMBOL = getShortCurrencySymbol(DEFAULT_PRICE_CURRENCY);

// Suffixes for the compact notation used by market metrics (7_580_000_000 -> 7.58B). The `$amount_*`
// i18n keys are not reused here: in several languages they stand for other magnitudes (`万` is 10⁴).
const COMPACT_UNITS = [
  { threshold: 1e9, suffix: 'B' },
  { threshold: 1e6, suffix: 'M' },
  { threshold: 1e3, suffix: 'K' },
];

const ZERO_COUNT_SUBSCRIPT_MIN_COUNT = 6;
const ZERO_COUNT_SUBSCRIPT_REGEX = new RegExp(`^0\\.(0{${ZERO_COUNT_SUBSCRIPT_MIN_COUNT},})(?=\\d)`);
const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';

// Short symbols sit before the amount by default (e.g. `$100`); a currency can opt into the end (e.g. `100 GRAM`)
const DEFAULT_SHORT_SYMBOL_POSITION = 'start' as const;

const SHORT_SYMBOL_POSITIONS = new Map(
  Object.values(CURRENCIES)
    .filter((currency) => currency.shortSymbol)
    .map((currency) => [currency.shortSymbol!, currency.shortSymbolPosition ?? DEFAULT_SHORT_SYMBOL_POSITION] as const),
);

export const formatNumber = withCache((
  value: number | Big | string,
  fractionDigits = 2,
  noTruncate?: boolean,
  noZeroCountSubscript?: boolean,
  roundingMode: RoundingMode = noTruncate ? Big.roundHalfUp : Big.roundDown,
) => {
  let bigValue = new Big(value);

  if (bigValue.eq(0)) return '0';

  const isNegative = bigValue.lt(0);
  if (isNegative) bigValue = bigValue.neg();

  // `toPrecision` requires a positive digit count; `0` is used for cheap-asset amounts
  const method = bigValue.lt(1) && fractionDigits >= 1 ? 'toPrecision' : 'round';
  let formatted = bigValue[method](fractionDigits, roundingMode)
    .toString()
    // Remove extra zeros after rounding to the specified accuracy
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');

  if (!noZeroCountSubscript) formatted = applyZeroCountSubscript(formatted);
  formatted = applyThousandsGrouping(formatted);

  if (isNegative) formatted = `-${formatted}`;

  return formatted;
});

export function formatCurrency(
  value: number | string | Big,
  currency: string,
  fractionDigits?: number,
  noTruncate?: boolean,
  noZeroCountSubscript?: boolean,
  roundingMode?: RoundingMode,
) {
  const formatted = formatNumber(value, fractionDigits, noTruncate, noZeroCountSubscript, roundingMode);
  return addCurrency(formatted, currency);
}

/**
 * An amount in a base currency, such as a balance or a payment but never a price, rounded half up to the fraction
 * digits the currency gives amounts. An amount smaller than that step, such as $0.40, keeps its digits instead of zero.
 */
export function roundCurrencyAmount(value: number | string | Big, currency: ApiBaseCurrency) {
  const { amountDecimals } = CURRENCIES[currency];
  const amount = new Big(value);
  if (amount.abs().lt(new Big(1).div(10 ** amountDecimals))) return { value: amount.toFixed() };

  return { value: amount.round(amountDecimals, Big.roundHalfUp).toFixed(), fractionDigits: amountDecimals };
}

export function formatCurrencyExtended(
  value: number | string, currency: string, noSign = false, fractionDigits?: number, isZeroNegative?: boolean,
) {
  const numericValue = Number(value);
  const isNegative = numericValue === 0 ? isZeroNegative : (numericValue < 0);
  const prefix = !noSign ? (!isNegative ? '+\u202F' : '\u2212\u202F') : '';

  value = value.toString();
  return prefix + formatCurrency(noSign ? value : value.replace(/^-/, ''), currency, fractionDigits);
}

export function formatCurrencySimple(value: number | bigint | string, currency: string, decimals?: number) {
  if (typeof value !== 'string') {
    value = toDecimal(value, decimals);
  }
  return addCurrency(value, currency);
}

export function formatCurrencyExact(value: string, currency: string) {
  return addCurrency(applyThousandsGrouping(value), currency);
}

export function formatCompactNumber(value: number, fractionDigits?: number) {
  const unit = COMPACT_UNITS.find(({ threshold }) => Math.abs(value) >= threshold);
  if (!unit) {
    return toNativeDigits(formatNumber(value, fractionDigits));
  }

  return toNativeDigits(`${formatNumber(new Big(value).div(unit.threshold), fractionDigits)}${unit.suffix}`);
}

export function formatCompactCurrency(value: number, currency: string, fractionDigits?: number) {
  return addCurrency(formatCompactNumber(value, fractionDigits), currency);
}

function addCurrency(value: number | string, currency: string) {
  return getIsCurrencySymbolAtStart(currency)
    ? `${currency}${value}`.replace(`${currency}-`, `-${currency}`)
    : `${value} ${currency}`;
}

export function getIsCurrencySymbolAtStart(currency: string) {
  return SHORT_SYMBOL_POSITIONS.get(currency) === 'start';
}

export function getShortCurrencySymbol(currency?: ApiBaseCurrency) {
  if (!currency) currency = DEFAULT_PRICE_CURRENCY;
  return CURRENCIES[currency].shortSymbol ?? currency;
}

function applyThousandsGrouping(str: string) {
  const [wholePart, fractionPart = ''] = str.split('.');
  const groupedWhole = (wholePart || '0').replace(/\B(?=(\d{3})+(?!\d))/g, `$&${WHOLE_PART_DELIMITER}`);

  return [groupedWhole, fractionPart].filter(Boolean).join('.');
}

// Collapses leading fractional zeros into a subscript count, e.g. 0.00000056 -> 0.0₆56
function applyZeroCountSubscript(str: string) {
  return str.replace(ZERO_COUNT_SUBSCRIPT_REGEX, (_, zeros: string) => `0.0${toSubscript(zeros.length)}`);
}

function toSubscript(value: number) {
  return String(value).replace(/\d/g, (digit) => SUBSCRIPT_DIGITS[Number(digit)]);
}

// Round to integer at ≥10%, keep one decimal below. `roundHalfUp` keeps negative ties symmetric with positives
export function formatPercent(value: number): string {
  const dp = Math.abs(value) >= 10 ? 0 : 1;
  return toNativeDigits(`${new Big(value).round(dp, Big.roundHalfUp).toString()}%`);
}

// `formatPercent` renders a bare magnitude, so growth needs an explicit plus to be told from a drop
export function formatSignedPercent(percent: number): string {
  const sign = percent > 0 ? '+' : percent < 0 ? '−' : '';
  return `${sign}${formatPercent(Math.abs(percent))}`;
}

export function formatBaseCurrencyAmount(
  amount: bigint,
  baseCurrency: ApiBaseCurrency,
  token: Pick<ApiTokenWithPrice, 'decimals' | 'priceUsd'>,
  currencyRates: ApiCurrencyRates,
) {
  const price = calculateTokenPrice(token.priceUsd || 0, baseCurrency, currencyRates);
  const baseCurrencyAmount = Big(toDecimal(bigintAbs(amount), token.decimals, true)).mul(price);
  const shortBaseSymbol = getShortCurrencySymbol(baseCurrency);
  // The rounding logic should match the original amount rounding logic implemented by formatCurrencyExtended.
  // It's for cases when the base currency matches the transaction currency.
  return formatCurrency(baseCurrencyAmount, shortBaseSymbol);
}
