import React, { memo } from '../../lib/teact/teact';
import { getActions } from '../../global';

import buildClassName from '../../util/buildClassName';

import useLastCallback from '../../hooks/useLastCallback';

import Spinner from '../ui/Spinner';

import futuresStyles from '../futures/Futures.module.scss';
import styles from './StatusRow.module.scss';

export type StatusRowIcon = 'globe' | 'eye' | 'lock' | 'warning' | 'offline' | 'unavailable';

export interface StatusRowData {
  icon: StatusRowIcon;
  title: string;
  detail?: string;
  isWarning?: boolean;
  /** Tapping explains it, or checks the region again */
  tip?: string;
  actionTitle?: string;
  isBusy?: boolean;
}

interface OwnProps {
  status: StatusRowData;
  onAction?: NoneToVoidFunction;
}

const ICONS: Record<StatusRowIcon, string> = {
  globe: 'icon-globe',
  eye: 'icon-eye',
  lock: 'icon-lock',
  warning: 'icon-exclamation',
  offline: 'icon-exclamation',
  unavailable: 'icon-exclamation',
};

/** A lasting limit on what the account can do, or why the portfolio shown is the one last saved */
function StatusRow({ status, onAction }: OwnProps) {
  const { showDialog } = getActions();

  const handleClick = useLastCallback(() => {
    if (status.isBusy) return;

    if (status.actionTitle) {
      onAction?.();
    } else if (status.tip) {
      showDialog({ title: status.title, message: status.tip });
    }
  });

  return (
    <button
      type="button"
      className={buildClassName(futuresStyles.card, styles.status)}
      disabled={status.isBusy}
      onClick={handleClick}
    >
      <i
        className={buildClassName(ICONS[status.icon], styles.statusIcon, status.isWarning && styles.warning)}
        aria-hidden
      />
      <span className={styles.rowText}>
        <span className={styles.statusTitle}>{status.title}</span>
        {status.detail && <span className={styles.rowDetail}>{status.detail}</span>}
      </span>
      {status.isBusy ? (
        <Spinner className={styles.statusSpinner} />
      ) : status.actionTitle ? (
        <span className={styles.statusAction}>{status.actionTitle}</span>
      ) : (
        <i className={buildClassName('icon-chevron-right', styles.statusChevron)} aria-hidden />
      )}
    </button>
  );
}

export default memo(StatusRow);
