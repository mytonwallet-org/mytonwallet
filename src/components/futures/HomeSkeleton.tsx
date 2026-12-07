import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import { useDeviceScreen } from '../../hooks/useDeviceScreen';
import useLang from '../../hooks/useLang';

import ShowcaseSkeleton from '../market/ShowcaseSkeleton';

import marketStyles from '../market/Market.module.scss';
import futuresStyles from './Futures.module.scss';
import styles from './Home.module.scss';

function HomeSkeleton() {
  const lang = useLang();
  const { isPortrait } = useDeviceScreen();

  const positions = <div className={styles.positions} />;
  const divider = <h2 className={styles.marketDivider}>{lang('Futures Market')}</h2>;

  if (!isPortrait) {
    return (
      <div className={buildClassName(marketStyles.slideWrapper, futuresStyles.screen)}>
        <div className={buildClassName(marketStyles.slide, 'custom-scroll')}>
          {positions}
          {divider}
          <div className={styles.panel}>
            <ShowcaseSkeleton />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={futuresStyles.screen}>
      <div className={buildClassName(futuresStyles.body, styles.body, 'custom-scroll')}>
        {positions}
        {divider}
        <div className={styles.catalogue}>
          <ShowcaseSkeleton />
        </div>
      </div>
    </div>
  );
}

export default memo(HomeSkeleton);
