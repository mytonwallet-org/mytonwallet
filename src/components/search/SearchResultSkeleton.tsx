import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import Skeleton from '../ui/Skeleton';

import styles from './SearchResultItem.module.scss';

/** A row of the best match while its result is loading. It is not a result, so the keyboard selection skips it. */
function SearchResultSkeleton() {
  return (
    <div className={buildClassName(styles.skeleton, styles.bestMatch)}>
      <Skeleton className={styles.skeletonIcon} />
      <div className={styles.skeletonLines}>
        <Skeleton className={styles.skeletonTitle} />
        <Skeleton className={styles.skeletonSubtitle} />
      </div>
    </div>
  );
}

export default memo(SearchResultSkeleton);
