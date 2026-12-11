import React, { memo } from '../../lib/teact/teact';

import type { MarketToken } from './helpers/buildMarketSections';

import buildClassName from '../../util/buildClassName';
import getTestId from '../../util/getTestId';
import { getIsRwaStockToken } from '../../util/tokens';

import useLastCallback from '../../hooks/useLastCallback';

import TokenIcon from '../common/TokenIcon';
import TokenLabel from '../common/TokenLabel';
import TokenChange from './TokenChange';

import styles from './Market.module.scss';

interface OwnProps {
  token: MarketToken;
  isStale?: boolean;
  onClick: (tokenId: string) => void;
}

function TokenRow({ token, isStale, onClick }: OwnProps) {
  const { tokenId, token: apiToken, priceText, change, withChainIcon } = token;

  const handleClick = useLastCallback(() => {
    onClick(tokenId);
  });

  return (
    <button
      type="button"
      className={buildClassName(styles.row, styles.interactive)}
      data-testid={getTestId('market_row')}
      onClick={handleClick}
    >
      <TokenIcon token={apiToken} size="large" withChainIcon={withChainIcon} />
      <span className={styles.rowText}>
        <span className={styles.rowTitle}>
          {apiToken.symbol}
          {Boolean(apiToken.label) && <TokenLabel label={apiToken.label} isRwaStock={getIsRwaStockToken(apiToken)} />}
        </span>
        <span className={buildClassName(styles.rowSubtitle, styles.dimmable, isStale && styles.stale)}>
          {priceText}
          <TokenChange change={change} />
        </span>
      </span>
      <i className={buildClassName(styles.rowChevron, 'icon-chevron-right')} aria-hidden />
    </button>
  );
}

export default memo(TokenRow);
