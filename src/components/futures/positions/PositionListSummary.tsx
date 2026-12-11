import React, { memo, useEffect } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { PerpsCurrency, Theme } from '../../../global/types';

import { DEFAULT_PRICE_CURRENCY } from '../../../config';
import { Big } from '../../../lib/big.js';
import { selectPerpsPositionsTitle } from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { formatNumber, formatPercent, MISSING_VALUE } from '../../../util/formatNumber';
import {
  convertPerpsMoney,
  formatPerpsRoundedNumber,
  formatPerpsSignedMoney,
  formatPerpsSignedMoneyRounded,
  getPerpsCurrencySymbol,
  getPerpsRatioPercent,
  getPerpsValueTone,
} from '../helpers/formatPerps';

import useAppTheme from '../../../hooks/useAppTheme';
import useCardController from '../../../hooks/useCardController';
import useFlag from '../../../hooks/useFlag';
import useIsMotionDisabled from '../../../hooks/useIsMotionDisabled';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useTimeout from '../../../hooks/useTimeout';

import PrivacyDust from '../../common/PrivacyDust';
import { REVEAL_AUTO_HIDE_DELAY } from '../../ui/SensitiveData';
import Skeleton from '../../ui/Skeleton';

import styles from './PositionListSummary.module.scss';

interface OwnProps {
  /** Replaces the Futures positions title */
  title?: string;
  /** Absent while the first snapshot has not loaded */
  totalEquity?: string;
  totalPnl?: string;
  totalReturnOnEquity?: string;
  /** The currency the dollar totals show in. Without it they stay in dollars. */
  currency?: PerpsCurrency;
  areTotalsRounded?: boolean;
  /** Some books did not load, so the totals would understate the account */
  isIncomplete?: boolean;
  /** The first snapshot is on its way, so the total is a placeholder of its height */
  isLoading?: boolean;
}

interface StateProps {
  titleKey: string;
  isSensitiveDataHidden?: true;
  theme: Theme;
  animationLevel: number;
}

const DOLLARS: PerpsCurrency = { code: DEFAULT_PRICE_CURRENCY, rate: '1' };

function PositionListSummary({
  titleKey,
  totalEquity,
  totalPnl,
  totalReturnOnEquity,
  currency = DOLLARS,
  areTotalsRounded,
  isIncomplete,
  isLoading,
  isSensitiveDataHidden,
  theme,
  animationLevel,
}: OwnProps & StateProps) {
  const { setIsSensitiveDataHidden } = getActions();
  const lang = useLang();
  const appTheme = useAppTheme(theme);
  const { cardRef, controller } = useCardController();
  const isMotionDisabled = useIsMotionDisabled(animationLevel);
  const [isRevealed, reveal, conceal] = useFlag();
  const isHidden = Boolean(isSensitiveDataHidden) && !isRevealed;
  const equity = totalEquity !== undefined ? convertPerpsMoney(totalEquity, currency) : undefined;
  const equityText = equity === undefined
    ? MISSING_VALUE
    : areTotalsRounded ? formatPerpsRoundedNumber(equity, currency) : formatNumber(equity);
  const [wholePart, fractionPart] = equityText.split('.');
  const currencySymbol = getPerpsCurrencySymbol(currency);
  const pnlPercent = getPerpsRatioPercent(totalReturnOnEquity);
  // As on iOS, an account with open positions shows its profit and loss even when it is zero
  const isPnlShown = !isIncomplete && totalPnl !== undefined && totalEquity !== undefined && !Big(totalEquity).eq(0);
  const pnlTone = getPerpsValueTone(totalPnl);
  // A hidden amount must not show by its color whether it is a profit or a loss
  const changeTone = isHidden ? 'neutral' : pnlTone ?? 'neutral';
  const pnlText = areTotalsRounded
    ? formatPerpsSignedMoneyRounded(totalPnl, currency)
    : formatPerpsSignedMoney(totalPnl, currency);

  useTimeout(conceal, isRevealed ? REVEAL_AUTO_HIDE_DELAY : undefined);

  useEffect(() => {
    if (!isSensitiveDataHidden) conceal();
  }, [isSensitiveDataHidden]);

  const handleTotalClick = useLastCallback(() => {
    if (!isSensitiveDataHidden) {
      setIsSensitiveDataHidden({ isHidden: true });
    } else if (isRevealed) {
      conceal();
    } else {
      reveal();
    }
  });

  function renderTotal() {
    if (isLoading) return <Skeleton className={styles.amountSkeleton} />;

    if (isIncomplete) return <p className={styles.incomplete}>{lang('PerpsIncompleteData')}</p>;

    return (
      <PrivacyDust
        isBalance
        isHidden={isHidden}
        isDisabled={isMotionDisabled}
        controller={controller}
        revision={appTheme}
        className={styles.total}
        onClick={handleTotalClick}
      >
        <span className={buildClassName(styles.amount, 'rounded-font')}>
          {currencySymbol.length === 1 && <span className={styles.currency}>{currencySymbol}</span>}
          {wholePart}
          {fractionPart && <span className={styles.fraction}>.{fractionPart}</span>}
          {/* A symbol longer than one letter, such as "BTC", follows the amount, as on the wallet card */}
          {currencySymbol.length > 1 && <span className={styles.fraction}>&nbsp;{currencySymbol}</span>}
        </span>
      </PrivacyDust>
    );
  }

  return (
    <section ref={cardRef} className={styles.root}>
      <h2 className={styles.title}>{lang(titleKey)}</h2>
      {renderTotal()}
      {isPnlShown && (
        <PrivacyDust
          isHidden={isHidden}
          isDisabled={isMotionDisabled}
          controller={controller}
          revision={`${appTheme}:${changeTone}`}
          onClick={isSensitiveDataHidden ? handleTotalClick : undefined}
        >
          <div className={buildClassName(styles.change, styles[changeTone])}>
            {pnlText}
            {pnlPercent !== undefined && ` · ${formatPercent(Math.abs(pnlPercent))}`}
          </div>
        </PrivacyDust>
      )}
    </section>
  );
}

export default memo(withGlobal<OwnProps>((global, { title }): StateProps => {
  return {
    titleKey: title ?? selectPerpsPositionsTitle(global),
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
    theme: global.settings.theme,
    animationLevel: global.settings.animationLevel,
  };
})(PositionListSummary));
