import React, { memo, useLayoutEffect, useRef } from '../../../lib/teact/teact';

import type { ApiPerpsPositionSide, ApiToken } from '../../../api/types';

import { Big } from '../../../lib/big.js';
import buildClassName from '../../../util/buildClassName';
import { formatNumber, getIsCurrencySymbolAtStart } from '../../../util/formatNumber';
import { MISSING_VALUE } from '../../../util/formatNumber';
import { ATTACHMENT_CLASS, SPIN_COIN_CLASS } from '../../successToast/helpers/spinClasses';
import { getPerpsValueTone } from '../helpers/formatPerps';

import useFontScale from '../../../hooks/useFontScale';

import TokenIcon from '../../common/TokenIcon';

import styles from './TradeSummary.module.scss';

interface OwnProps {
  /** Absent when the SDK does not know it, and a dash shows instead */
  amount?: string;
  /** The amount before the operation, shown with an arrow to `amount` */
  prevAmount?: string;
  /** Defaults to the symbol of `token` */
  currency?: string;
  formatAmount?: (amount: string) => string;
  /** Shown above the amount, which then goes without its gray box */
  token?: ApiToken;
  /** Names the amount, as in "Profit and Loss" */
  caption?: string;
  label?: string;
  badge?: string;
  side?: ApiPerpsPositionSide;
  /** The amount is a profit or a loss, so it gets a plus or a minus */
  withSign?: boolean;
  isToned?: boolean;
  /** An unknown amount is left out instead of showing a dash */
  shouldHideMissingAmount?: boolean;
  className?: string;
}

// The signs match `formatCurrencyExtended`
const SIGN_BY_TONE = {
  positive: '+ ',
  negative: '− ',
} as const;

function TradeSummary({
  amount,
  prevAmount,
  currency: currencyProp,
  formatAmount,
  token,
  caption,
  label,
  badge,
  side,
  withSign,
  isToned,
  shouldHideMissingAmount,
  className,
}: OwnProps) {
  const amountRef = useRef<HTMLDivElement>();
  const { updateFontScale } = useFontScale(amountRef);

  const currency = currencyProp ?? token?.symbol ?? '';
  const isSymbolAtStart = getIsCurrencySymbolAtStart(currency);
  const isBoxed = !token;

  // A long change, as in "$12,345.67 → $12,400.12", shrinks to fit the width, as on iOS
  useLayoutEffect(updateFontScale, [amount, prevAmount, currency, withSign, isBoxed, updateFontScale]);

  function formatAbsoluteAmount(value: string) {
    return (formatAmount ?? formatNumber)(Big(value).abs().toFixed());
  }

  const amountText = amount !== undefined ? formatAbsoluteAmount(amount) : undefined;
  const prevAmountText = prevAmount !== undefined ? formatAbsoluteAmount(prevAmount) : undefined;
  const tone = isToned && amount !== undefined ? getPerpsValueTone(amount) : undefined;
  const isPrevAmountShown = prevAmountText !== undefined && (
    amountText === undefined || prevAmountText !== amountText || getSign(prevAmount!) !== getSign(amount!)
  );

  function renderAmount(value: string, text: string) {
    const sign = withSign ? getSign(value) : '';
    const [wholePart, fractionPart] = text.split('.');
    const prefix = `${sign}${isSymbolAtStart ? currency : ''}`;

    return (
      <>
        {prefix && <span className={styles.symbol}>{prefix}</span>}
        {wholePart}
        {fractionPart && <span className={styles.fraction}>.{fractionPart}</span>}
        {!isSymbolAtStart && <span className={styles.symbol}>&thinsp;{currency}</span>}
      </>
    );
  }

  return (
    <div className={buildClassName(styles.root, className)}>
      {token && (
        <TokenIcon
          token={token}
          size="xxx-large"
          className={buildClassName(styles.icon, badge && styles.iconWithBadge)}
          iconClassName={SPIN_COIN_CLASS}
        >
          {badge && (
            <span className={styles.badgeRow}>
              <span
                className={buildClassName(
                  styles.badge, side === 'short' ? styles.badgeShort : styles.badgeLong, ATTACHMENT_CLASS,
                )}
              >
                {badge}
              </span>
            </span>
          )}
        </TokenIcon>
      )}
      {(amount !== undefined || !shouldHideMissingAmount) && (
        <div
          ref={amountRef}
          className={buildClassName(
            styles.amount, isBoxed && styles.amountBoxed, tone && styles[`amount_${tone}`], 'rounded-font',
          )}
        >
          {isPrevAmountShown && (
            <>
              {renderAmount(prevAmount!, prevAmountText)}
              <span className={styles.arrow}>→</span>
            </>
          )}
          {amount !== undefined ? renderAmount(amount, amountText!) : MISSING_VALUE}
        </div>
      )}
      {caption && <div className={styles.caption}>{caption}</div>}
      {label && (
        <div
          className={buildClassName(
            styles.label,
            side === 'short' && styles.labelShort,
            side === 'long' && styles.labelLong,
          )}
        >
          {label}
        </div>
      )}
    </div>
  );
}

export default memo(TradeSummary);

function getSign(value: string) {
  const tone = getPerpsValueTone(value);

  return tone ? SIGN_BY_TONE[tone] : '';
}
