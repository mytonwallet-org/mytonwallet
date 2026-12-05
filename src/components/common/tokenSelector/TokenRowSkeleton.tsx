import React, { memo } from '../../../lib/teact/teact';

import buildClassName from '../../../util/buildClassName';

import styles from './SelectableRow.module.scss';

function TokenRowSkeleton() {
  return (
    <div className={buildClassName(styles.tokenContainer, styles.tokenContainerDisabled)}>
      <div className={styles.tokenLogoContainer}>
        <div className={styles.logoContainer}>
          <div className={styles.tokenLogoSkeleton} />
          <div className={styles.tokenNetworkLogoSkeleton} />
        </div>
        <div className={styles.nameContainer}>
          <span className={styles.tokenNameSkeleton} />
          <span className={styles.tokenValueSkeleton} />
        </div>
      </div>
      <div className={styles.tokenPriceContainer}>
        <span className={styles.tokenNameSkeleton} />
        <span className={styles.tokenValueSkeleton} />
      </div>
    </div>
  );
}

export default memo(TokenRowSkeleton);
