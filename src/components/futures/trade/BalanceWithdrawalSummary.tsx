import React, { memo } from '../../../lib/teact/teact';

import type { ApiPerpsBalanceWithdrawalQuote } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { convertPerpsMoney, formatPerpsRoundedNumber, getPerpsCurrencySymbol } from '../helpers/formatPerps';

import useLastCallback from '../../../hooks/useLastCallback';

import TradeSummary from './TradeSummary';

interface OwnProps {
  withdrawal: ApiPerpsBalanceWithdrawalQuote;
  currency: PerpsCurrency;
}

function BalanceWithdrawalSummary({ withdrawal, currency }: OwnProps) {
  const formatAmount = useLastCallback((amount: string) => formatPerpsRoundedNumber(amount, currency));

  return (
    <TradeSummary
      token={ARBITRUM_USDC_MAINNET}
      amount={convertPerpsMoney(withdrawal.receiveAmount, currency)}
      currency={getPerpsCurrencySymbol(currency)}
      formatAmount={formatAmount}
    />
  );
}

export default memo(BalanceWithdrawalSummary);
