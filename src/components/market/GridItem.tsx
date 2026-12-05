import React, { memo } from '../../lib/teact/teact';

import type { MarketToken } from './helpers/buildMarketSections';

import buildClassName from '../../util/buildClassName';

import useLastCallback from '../../hooks/useLastCallback';

import TokenIcon from '../common/TokenIcon';
import TokenChange from './TokenChange';

import styles from './Market.module.scss';

interface OwnProps {
  token: MarketToken;
  onClick: (tokenId: string) => void;
}

function GridItem({ token, onClick }: OwnProps) {
  const { tokenId, token: apiToken, name, change, withChainIcon } = token;

  const handleClick = useLastCallback(() => {
    onClick(tokenId);
  });

  return (
    <button type="button" className={buildClassName(styles.gridItem, styles.interactive)} onClick={handleClick}>
      <TokenIcon token={apiToken} size="xx-large" withChainIcon={withChainIcon} />
      <span className={styles.gridItemName}>{name}</span>
      <TokenChange change={change} />
    </button>
  );
}

export default memo(GridItem);
