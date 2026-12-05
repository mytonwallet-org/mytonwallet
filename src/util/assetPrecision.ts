/** Below this USD price a token shows no fractional digits (matches backend). */
export const ASSET_AMOUNT_PRECISION_ONE_MIN_USD = 0.48;

/** Minimum USD price for two fractional digits (matches backend stablecoin-range tweak). */
export const ASSET_AMOUNT_PRECISION_TWO_MIN_USD = 0.98;

const ASSET_AMOUNT_PRECISION_FOUR_MIN_USD = 1000;

/** Used when neither backend `precision` nor a usable USD price is available. */
export const DEFAULT_ASSET_AMOUNT_PRECISION = 2;

/** Exclusive upper bound in whole tokens for the small-holding display rule. */
export const ASSET_AMOUNT_SMALL_HOLDING_MAX_EXCLUSIVE = 10;

/**
 * Fractional digits for displaying a token amount, derived from its USD price.
 * Same thresholds as backend `pricePrecisionFromUsdPrice`.
 */
export function pricePrecisionFromUsdPrice(priceUsd: number | string): number {
  const price = Number(priceUsd);
  if (!Number.isFinite(price) || price < ASSET_AMOUNT_PRECISION_ONE_MIN_USD) {
    return 0;
  }
  if (price < ASSET_AMOUNT_PRECISION_TWO_MIN_USD) {
    return 1;
  }
  if (price < ASSET_AMOUNT_PRECISION_FOUR_MIN_USD) {
    return 2;
  }
  return 4;
}

/** The most fractional digits a backend `precision` may ask for; a value outside 0..this is ignored. */
export const MAX_ASSET_AMOUNT_PRECISION = 18;

/** Prefers the backend field; otherwise derives from `priceUsd`, else the historic default of 2. */
export function getAssetAmountPrecision(token: { precision?: number; priceUsd?: number }): number {
  const { precision } = token;
  if (precision !== undefined && Number.isInteger(precision)
    && precision >= 0 && precision <= MAX_ASSET_AMOUNT_PRECISION) {
    return precision;
  }

  const price = Number(token.priceUsd);
  if (!Number.isFinite(price) || price <= 0) {
    return DEFAULT_ASSET_AMOUNT_PRECISION;
  }

  return pricePrecisionFromUsdPrice(price);
}

/**
 * Fraction digits for displaying a token amount. Below {@link ASSET_AMOUNT_SMALL_HOLDING_MAX_EXCLUSIVE}
 * whole tokens, never fewer than {@link DEFAULT_ASSET_AMOUNT_PRECISION} (catalog precision 0 → 2, 4 → 4).
 */
export function getAssetAmountFractionDigits(
  token: { precision?: number; priceUsd?: number },
  amount?: number | string,
): number {
  const catalogPrecision = getAssetAmountPrecision(token);
  if (amount === undefined) return catalogPrecision;

  const amountAbs = Math.abs(Number(amount));
  if (!Number.isFinite(amountAbs)
    || amountAbs <= 0
    || amountAbs >= ASSET_AMOUNT_SMALL_HOLDING_MAX_EXCLUSIVE) {
    return catalogPrecision;
  }

  return Math.max(catalogPrecision, DEFAULT_ASSET_AMOUNT_PRECISION);
}
