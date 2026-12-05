import { Big } from '../../../lib/big.js';
import { getAssetAmountFractionDigits } from '../../../util/assetPrecision';
import { formatCurrency } from '../../../util/formatNumber';

type SwapLimitToken = { symbol?: string; precision?: number; priceUsd?: number };

// A minimum rounds up and a maximum down, so the shown amount stays within the provider limits
export function formatSwapLimit(token: SwapLimitToken | undefined, amount: string, isMinimum?: boolean) {
  const fractionDigits = getAssetAmountFractionDigits(token ?? {}, amount);

  return formatCurrency(
    amount,
    token?.symbol ?? '',
    fractionDigits,
    undefined,
    undefined,
    isMinimum ? Big.roundUp : undefined,
  );
}
