import type { TeactNode } from '../../lib/teact/teact';
import React from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useScrolledState from '../../hooks/useScrolledState';

import BackHeader from '../common/BackHeader';
import OperationBanner from './OperationBanner';

import styles from './Futures.module.scss';

interface OwnProps {
  title: TeactNode;
  children: TeactNode;
  bodyClassName?: string;
  /** The Futures screen, whose operation banners it shows. Addon screens reuse the layout without them. */
  screen?: 'market' | 'position' | 'section';
  assetId?: string;
  onBackClick: NoneToVoidFunction;
}

function Screen({
  title, children, bodyClassName, screen, assetId, onBackClick,
}: OwnProps) {
  const { isScrolled, handleScroll } = useScrolledState();

  return (
    <div className={styles.screen}>
      <BackHeader title={title} withNotchOnScroll isScrolled={isScrolled} onBackClick={onBackClick} />
      <div className={buildClassName(styles.body, bodyClassName, 'custom-scroll')} onScroll={handleScroll}>
        {screen && <OperationBanner screen={screen} assetId={assetId} className={styles.tradeBlockNotice} />}
        {children}
      </div>
    </div>
  );
}

export default Screen;
