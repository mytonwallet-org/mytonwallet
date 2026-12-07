import React, { memo } from '../../../lib/teact/teact';

import type { ApiPerpsBalanceWithdrawalQuote } from '../../../api/types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';

import useLang from '../../../hooks/useLang';

import TradeSummary from './TradeSummary';

interface OwnProps {
  withdrawal: ApiPerpsBalanceWithdrawalQuote;
  isAuthorizing?: boolean;
}

/** The USDC that a withdrawal from the Hyperliquid balance brings to the wallet */
function BalanceWithdrawalSummary({ withdrawal, isAuthorizing }: OwnProps) {
  const lang = useLang();

  return (
    <TradeSummary
      amount={withdrawal.receiveAmount}
      currency="$"
      token={isAuthorizing ? ARBITRUM_USDC_MAINNET : undefined}
      label={isAuthorizing ? lang('PerpsWithdrawalAuthorization') : undefined}
    />
  );
}

export default memo(BalanceWithdrawalSummary);
