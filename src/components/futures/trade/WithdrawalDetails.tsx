import React, { memo } from '../../../lib/teact/teact';

import type { ApiPerpsBalanceWithdrawalQuote } from '../../../api/types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { getChainTitle } from '../../../util/chain';
import { shortenAddress } from '../../../util/shortenAddress';
import { formatPerpsUsdc } from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';

import DetailRow from '../DetailRow';

import styles from './TradeModal.module.scss';

interface OwnProps {
  withdrawal: ApiPerpsBalanceWithdrawalQuote;
  isReview?: boolean;
}

/** Where a withdrawal from the Hyperliquid balance takes the USDC, and what it charges on the way */
function WithdrawalDetails({ withdrawal, isReview }: OwnProps) {
  const lang = useLang();

  return (
    <div className={styles.cardGroup}>
      <div className={styles.card}>
        {isReview && <DetailRow label={lang('You Receive')} value={formatPerpsUsdc(withdrawal.receiveAmount)} />}
        <DetailRow label={lang('PerpsFromBalance')} value={formatPerpsUsdc(withdrawal.amount)} />
        <DetailRow
          label={lang('PerpsBridgeFee')}
          hint={lang('PerpsWithdrawalBridgeHelp')}
          value={formatPerpsUsdc(withdrawal.bridgeFee)}
        />
        {withdrawal.firstTransferFee !== undefined && (
          <DetailRow label={lang('PerpsFirstWithdrawalFee')} value={formatPerpsUsdc(withdrawal.firstTransferFee)} />
        )}
      </div>
      <div className={styles.card}>
        <DetailRow label={lang('Network')} value={getChainTitle(ARBITRUM_USDC_MAINNET.chain)} />
        <DetailRow label={lang('PerpsWithdrawalToWallet')} value={shortenAddress(withdrawal.destination)} />
      </div>
    </div>
  );
}

export default memo(WithdrawalDetails);
