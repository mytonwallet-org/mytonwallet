import React, { memo } from '../../lib/teact/teact';

import type { ApiCardInfo } from '../../api/types';

import buildClassName from '../../util/buildClassName';
import { formatNumber } from '../../util/formatNumber';
import { getHasNativeDigits, toNativeDigits } from '../../util/nativeDigits';
import { round } from '../../util/round';

import useLang from '../../hooks/useLang';

import styles from './MintCardModal.module.scss';

interface OwnProps {
  cardInfo?: ApiCardInfo;
  label?: string;
  className?: string;
  progress?: number;
  isMintScheduled?: boolean;
}

function AvailabilityIndicator({
  cardInfo, label, className, progress, isMintScheduled,
}: OwnProps) {
  const lang = useLang();
  const { all, notMinted } = cardInfo || {};

  if (!cardInfo && !label) return undefined;

  if (isMintScheduled) {
    if (!all || all < 0) return undefined;

    return (
      <div className={buildClassName(styles.availability, styles.availabilityScheduled, className)}>
        <div className={styles.soldOut}>
          {lang('%amount% unique cards total', { amount: formatCount(all) }, undefined, all)}
        </div>
      </div>
    );
  }

  // A fully minted tier and a tier the current campaign does not carry (`all: 0`) both fall through
  // to the sold-out text below
  if (all !== undefined && notMinted !== undefined && all > 0 && notMinted > 0) {
    const sold = all - notMinted;
    const leftAmount = lang('%amount% left', { amount: formatCount(notMinted) });
    const soldAmount = lang('%amount% sold', { amount: formatCount(sold) });

    return (
      <div className={buildClassName(styles.availability, className)}>
        <div
          className={styles.progress}
          style={`--progress: ${round(notMinted / all, 2)};`}
        >
          <div className={buildClassName(styles.amount, styles.amountInner, styles.amountLeft)}>{leftAmount}</div>
          <div className={buildClassName(styles.amount, styles.amountInner, styles.amountSold)}>{soldAmount}</div>
        </div>
        <div className={buildClassName(styles.amount, styles.amountLeft)}>{leftAmount}</div>
        <div className={buildClassName(styles.amount, styles.amountSold)}>{soldAmount}</div>
      </div>
    );
  }

  if (cardInfo?.isAwaitingWave) {
    return (
      <div className={buildClassName(styles.availability, className)}>
        <div className={buildClassName(styles.amount, styles.amountLeft)}>
          {lang('%amount% left', { amount: formatCount(0) })}
        </div>
      </div>
    );
  }

  const fallbackText = label || lang('This card has been sold out');

  return (
    <div className={buildClassName(styles.availability, className)}>
      {progress !== undefined && (
        <div className={styles.progress} style={`--progress: ${round(progress, 2)};`}>
          <div className={buildClassName(styles.amount, styles.amountInner, styles.center)}>{fallbackText}</div>
        </div>
      )}
      {!progress && <div className={styles.soldOut}>{fallbackText}</div>}
    </div>
  );
}

// Persian and Arabic write a count in their own digits and ungrouped, as the iOS and Android apps do
function formatCount(value: number) {
  return getHasNativeDigits() ? toNativeDigits(String(value)) : formatNumber(value);
}

export default memo(AvailabilityIndicator);
