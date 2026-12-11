import React, { memo, useMemo } from '../../../lib/teact/teact';

import type { ApiPerpsAccountPosition, ApiPerpsMarketAsset } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import buildClassName from '../../../util/buildClassName';
import { formatPercent } from '../../../util/formatNumber';
import { buildPerpsToken } from '../helpers/buildPerpsSections';
import {
  formatLeverage,
  formatPerpsMoneyRounded,
  formatPerpsSignedMoneyRounded,
  getPerpsRatioPercent,
  getPerpsValueTone,
  getSideLabel,
} from '../helpers/formatPerps';
import { PERPS_ROW_AMOUNT_MASK, PERPS_ROW_PNL_MASK } from '../helpers/sensitiveDataMasks';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TokenIcon from '../../common/TokenIcon';
import SensitiveData from '../../ui/SensitiveData';

import futuresStyles from '../Futures.module.scss';
import styles from './PositionRow.module.scss';

interface OwnProps {
  position: ApiPerpsAccountPosition;
  /** Absent until the catalogue loads, so the row falls back to the wire name and a letter icon */
  asset?: ApiPerpsMarketAsset;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  isStale?: boolean;
  onClick: (assetId: string) => void;
}

function PositionRow({
  position, asset, currency, isSensitiveDataHidden, isStale, onClick,
}: OwnProps) {
  const lang = useLang();

  const { assetId, side, raw } = position;
  const token = useMemo(
    () => buildPerpsToken(asset ?? { id: assetId, symbol: raw.coin, chain: 'hyperliquid' }),
    [asset, assetId, raw.coin],
  );
  const pnlPercent = getPerpsRatioPercent(position.returnOnEquity);
  const pnlTone = getPerpsValueTone(raw.unrealizedPnl);

  const handleClick = useLastCallback(() => {
    onClick(assetId);
  });

  return (
    <button type="button" className={styles.root} onClick={handleClick}>
      <TokenIcon token={token} size="large" />
      <span className={styles.primary}>
        <span className={styles.name}>{token.name}</span>
        <span className={styles.subtitle}>{`${getSideLabel(lang, side)} ${formatLeverage(raw.leverage.value)}`}</span>
      </span>
      <span className={buildClassName(styles.secondary, futuresStyles.dimmable, isStale && futuresStyles.stale)}>
        <SensitiveData
          isActive={isSensitiveDataHidden}
          {...PERPS_ROW_AMOUNT_MASK}
          seed={assetId}
          align="right"
          className={styles.value}
        >
          {formatPerpsMoneyRounded(position.equity, currency)}
        </SensitiveData>
        <span className={styles.pnlRow}>
          {position.isNearLiquidation && (
            <i
              className={buildClassName(styles.warning, 'icon-exclamation')}
              aria-label={lang('Liquidation Risk')}
              role="img"
            />
          )}
          <SensitiveData
            isActive={isSensitiveDataHidden}
            {...PERPS_ROW_PNL_MASK}
            seed={assetId}
            align="right"
            className={buildClassName(
              styles.pnl,
              pnlTone === 'positive' && styles.pnlPositive,
              pnlTone === 'negative' && styles.pnlNegative,
            )}
          >
            {formatPerpsSignedMoneyRounded(raw.unrealizedPnl, currency)}
            {pnlPercent !== undefined && ` · ${formatPercent(Math.abs(pnlPercent))}`}
          </SensitiveData>
        </span>
      </span>
    </button>
  );
}

export default memo(PositionRow);
