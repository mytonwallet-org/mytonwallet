import type { TeactNode } from '../../../lib/teact/teact';
import React from '../../../lib/teact/teact';

import buildClassName from '../../../util/buildClassName';
import { PERPS_ROW_AMOUNT_MASK } from '../helpers/sensitiveDataMasks';

import SensitiveData from '../../ui/SensitiveData';

import styles from './BalanceRow.module.scss';

interface OwnProps {
  icon: TeactNode;
  /** The formatted amount, which hides with the wallet's other amounts */
  value: string;
  subtitle: TeactNode;
  /** A second line under the subtitle */
  note?: TeactNode;
  /** Keeps the mask of the hidden amount the same between renders */
  seed: string;
  isSensitiveDataHidden?: true;
  valueClassName?: string;
  /** The row's buttons, which take `buttonClassName` of this module */
  children?: TeactNode;
}

/** A balance that a list of positions keeps on top of them, with the buttons that move it */
function BalanceRow({
  icon, value, subtitle, note, seed, isSensitiveDataHidden, valueClassName, children,
}: OwnProps) {
  return (
    <div className={styles.root}>
      {icon}
      <span className={styles.primary}>
        <SensitiveData
          isActive={isSensitiveDataHidden}
          {...PERPS_ROW_AMOUNT_MASK}
          seed={seed}
          className={buildClassName(styles.value, valueClassName)}
        >
          {value}
        </SensitiveData>
        <span className={styles.subtitle}>{subtitle}</span>
        {Boolean(note) && <span className={styles.subtitle}>{note}</span>}
      </span>
      {children}
    </div>
  );
}

export default BalanceRow;

export const buttonClassName = styles.button;
/** The question mark next to a subtitle that explains it */
export const helpClassName = styles.help;
