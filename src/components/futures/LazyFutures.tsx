import React, { memo } from '../../lib/teact/teact';

import { loadChunk } from './helpers/loadChunk';

import useChunk from '../../hooks/useChunk';

import Transition from '../ui/Transition';
import HomeSkeleton from './HomeSkeleton';

import styles from './Futures.module.scss';

interface OwnProps {
  isActive?: boolean;
}

function LazyFutures({ isActive }: OwnProps) {
  const chunk = useChunk(loadChunk, true);

  return (
    <Transition name="semiFade" activeKey={chunk ? 1 : 0} shouldCleanup className={styles.root}>
      {chunk ? <chunk.Futures isActive={isActive} /> : <HomeSkeleton />}
    </Transition>
  );
}

export default memo(LazyFutures);
