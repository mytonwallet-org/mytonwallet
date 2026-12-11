import React, { memo, useRef } from '../../lib/teact/teact';

import type { MarketSection } from './helpers/buildMarketSections';

import buildClassName from '../../util/buildClassName';
import getTestId from '../../util/getTestId';
import { IS_TOUCH_ENV } from '../../util/windowEnvironment';

import useDragScroll from '../../hooks/useDragScroll';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import GridItem from './GridItem';
import MoverCard from './MoverCard';
import TokenRow from './TokenRow';

import styles from './Market.module.scss';

// Two rows of the widest grid. `.grid` hides the items that do not fit two rows of a narrower one
export const GRID_MAX_ITEMS = 6 * 2;

interface OwnProps {
  section: MarketSection;
  showAllLabel?: string;
  isStale?: boolean;
  onTokenClick: (tokenId: string) => void;
  onShowAllClick: (sectionId: string) => void;
}

function Section({
  section, showAllLabel, isStale, onTokenClick, onShowAllClick,
}: OwnProps) {
  const { id, title, layout, visibleLimit, hasMore, tokens } = section;

  const lang = useLang();
  const moversRef = useRef<HTMLDivElement>();

  useDragScroll({
    containerRef: moversRef,
    isDisabled: IS_TOUCH_ENV || layout !== 'largeHorizontal',
  });

  const visibleTokens = layout === 'grid'
    ? tokens.slice(0, visibleLimit ?? GRID_MAX_ITEMS)
    : tokens;

  const handleShowAllClick = useLastCallback(() => {
    onShowAllClick(id);
  });

  function renderTokens() {
    switch (layout) {
      case 'largeHorizontal':
        return (
          <div ref={moversRef} className={buildClassName(styles.movers, 'no-swipe')}>
            {visibleTokens.map((token) => (
              <MoverCard key={token.tokenId} token={token} isStale={isStale} onClick={onTokenClick} />
            ))}
          </div>
        );
      case 'grid':
        return (
          <div className={buildClassName(styles.card, styles.grid)}>
            {visibleTokens.map((token) => (
              <GridItem key={token.tokenId} token={token} isStale={isStale} onClick={onTokenClick} />
            ))}
          </div>
        );
      case 'rows':
        return (
          <div className={buildClassName(styles.card, styles.rows)}>
            {visibleTokens.map((token) => (
              <TokenRow key={token.tokenId} token={token} isStale={isStale} onClick={onTokenClick} />
            ))}
          </div>
        );
    }
  }

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        {/* The backend decides which sections continue on the "Show All" screen, a trimmed grid alone does not */}
        {hasMore && (
          <button
            type="button"
            className={styles.showAll}
            data-testid={getTestId('market_see_all')}
            onClick={handleShowAllClick}
          >
            {showAllLabel ?? lang('Show All')}
          </button>
        )}
      </div>
      {renderTokens()}
    </div>
  );
}

export default memo(Section);
