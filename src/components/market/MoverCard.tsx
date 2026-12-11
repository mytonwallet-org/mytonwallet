import React, { memo } from '../../lib/teact/teact';

import type { MarketToken } from './helpers/buildMarketSections';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { hex2rgb } from '../../util/colors';
import getTestId from '../../util/getTestId';

import useLastCallback from '../../hooks/useLastCallback';

import TokenIcon from '../common/TokenIcon';
import Sparkline from './Sparkline';
import TokenChange from './TokenChange';

import styles from './Market.module.scss';

interface OwnProps {
  token: MarketToken;
  isStale?: boolean;
  onClick: (tokenId: string) => void;
}

function MoverCard({ token, isStale, onClick }: OwnProps) {
  const { tokenId, token: apiToken, name, priceText, change, sparkline, tintColor, withChainIcon } = token;

  const handleClick = useLastCallback(() => {
    onClick(tokenId);
  });

  // The tint paints the card background and the chart, at different opacities per theme
  const style = tintColor ? buildStyle(`--market-tint-rgb: ${hex2rgb(tintColor).join(' ')}`) : undefined;

  return (
    <button
      type="button"
      className={buildClassName(styles.card, styles.moverCard)}
      style={style}
      data-testid={getTestId('market_mover')}
      onClick={handleClick}
    >
      {sparkline && (
        <Sparkline points={sparkline} className={buildClassName(styles.dimmable, isStale && styles.stale)} />
      )}
      <TokenIcon token={apiToken} withChainIcon={withChainIcon} iconClassName={styles.moverIcon} />
      <span className={styles.moverName}>{name}</span>
      <span className={buildClassName(styles.moverPrice, styles.dimmable, isStale && styles.stale)}>
        {priceText}
        <TokenChange change={change} />
      </span>
    </button>
  );
}

export default memo(MoverCard);
