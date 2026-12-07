import type { ApiPerpsBalanceWithdrawalQuote } from '../../../api/types';
import type { LangFn } from '../../../util/langProvider';

import { Big } from '../../../lib/big.js';
import { isPerpsNumber } from '../../../global/helpers/perps';
import { MISSING_VALUE } from '../../../util/formatNumber';
import { formatPerpsUsdc } from './formatPerps';

/** A part of a fee, as in "Bridge Fee" and "1 USDC" */
export type PerpsFeeLine = {
  label: string;
  value: string;
};

/** The fee of a withdrawal from the Hyperliquid balance: the bridge fee, and the fee of the first withdrawal on top */
export function buildPerpsWithdrawalFee(
  lang: LangFn,
  { bridgeFee, firstTransferFee }: ApiPerpsBalanceWithdrawalQuote,
) {
  const lines: PerpsFeeLine[] = [{ label: lang('PerpsBridgeFee'), value: formatPerpsUsdc(bridgeFee) }];
  if (firstTransferFee !== undefined) {
    lines.push({ label: lang('PerpsFirstWithdrawalFee'), value: formatPerpsUsdc(firstTransferFee) });
  }

  const firstTransfer = firstTransferFee ?? '0';
  const total = isPerpsNumber(bridgeFee) && isPerpsNumber(firstTransfer)
    ? formatPerpsUsdc(Big(bridgeFee).plus(firstTransfer).toFixed())
    : MISSING_VALUE;

  return { total, lines };
}
