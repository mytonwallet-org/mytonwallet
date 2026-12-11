import { SENSITIVE_DATA_MASK } from '../../../config';
import { getAssetAmountFractionDigits } from '../../../util/assetPrecision';
import { toDecimal } from '../../../util/decimals';
import { formatCurrency } from '../../../util/formatNumber';

interface Token {
  symbol: string;
  decimals: number;
  precision?: number;
  priceUsd?: number;
}

export default function formatSuccessToastAmount(
  token: Token, amount: bigint | string, isSensitiveDataHidden?: boolean,
) {
  if (isSensitiveDataHidden) return `${SENSITIVE_DATA_MASK} ${token.symbol}`;

  const value = typeof amount === 'bigint' ? toDecimal(amount, token.decimals) : amount;

  return formatCurrency(value, token.symbol, getAssetAmountFractionDigits(token, value));
}
