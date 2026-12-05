import React, { memo } from '../../lib/teact/teact';

import type { UserToken } from '../../global/types';

import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import buildClassName from '../../util/buildClassName';
import { formatHumanDay, formatTime } from '../../util/dateFormat';
import { formatCurrencyExtended } from '../../util/formatNumber';

import useLang from '../../hooks/useLang';

import SensitiveData from '../ui/SensitiveData';

import styles from './StakingProfileItem.module.scss';

interface OwnProps {
  tonToken: UserToken;
  timestamp: number;
  profit: string;
  isSensitiveDataHidden?: true;
}

function StakingProfitItem({
  tonToken, timestamp, profit, isSensitiveDataHidden,
}: OwnProps) {
  const lang = useLang();

  return (
    <div className={styles.item}>
      <i className={buildClassName(styles.icon, 'icon-earn')} aria-hidden />
      <div className={styles.leftBlock}>
        <div className={styles.operationName}>{lang('Earned')}</div>
        <div className={styles.date}>{formatHumanDay(lang, timestamp)}, {formatTime(timestamp)}</div>
      </div>
      <SensitiveData
        isActive={isSensitiveDataHidden}
        cellSize={8}
        rows={2}
        min={4}
        max={10}
        seed={timestamp.toString()}
        align="right"
        className={styles.amount}
      >
        {formatCurrencyExtended(profit, tonToken.symbol, false, getAssetAmountFractionDigits(tonToken, profit))}
      </SensitiveData>
    </div>
  );
}

export default memo(StakingProfitItem);
