import React, { memo } from '../../lib/teact/teact';
import { getActions } from '../../global';

import buildClassName from '../../util/buildClassName';

import useLastCallback from '../../hooks/useLastCallback';

import Spinner from '../ui/Spinner';

import futuresStyles from '../futures/Futures.module.scss';
import styles from './StatusRow.module.scss';

export type StatusRowIcon =
  'globe' | 'eye' | 'lock' | 'warning' | 'offline' | 'unavailable' | 'outdated' | 'updated';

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
  className?: string;
  onAction?: NoneToVoidFunction;
}

const ICONS: Record<StatusRowIcon, string> = {
  globe: 'icon-globe',
  eye: 'icon-eye',
  lock: 'icon-lock',
  warning: 'icon-exclamation',
  offline: 'icon-exclamation',
  unavailable: 'icon-exclamation',
  outdated: 'icon-update-failed',
  updated: 'icon-menu-reload',
};

/** A lasting limit on what the account can do, or why the portfolio shown is the one last saved */
function StatusRow({ status, className, onAction }: OwnProps) {
  const { showDialog } = getActions();

  const handleClick = useLastCallback(() => {
    if (status.isBusy) return;

    if (status.actionTitle) {
      onAction?.();
    } else if (status.tip) {
      showDialog({ title: status.title, message: status.tip });
    }
  });

  const isPlain = !status.actionTitle && !status.tip;
  const content = (
    <>
      <i
        className={buildClassName(ICONS[status.icon], styles.statusIcon, status.isWarning && styles.warning)}
        aria-hidden
      />
      <span className={styles.rowText}>
        <span className={styles.statusTitle}>{status.title}</span>
        {status.detail && <span className={styles.rowDetail}>{status.detail}</span>}
      </span>
      {status.actionTitle ? (
        <span className={styles.statusAction}>
          <span className={buildClassName(styles.statusActionTitle, status.isBusy && styles.statusActionTitle_hidden)}>
            {status.actionTitle}
          </span>
          {status.isBusy && <Spinner className={styles.statusActionSpinner} />}
        </span>
      ) : status.isBusy ? (
        <Spinner className={styles.statusSpinner} />
      ) : !isPlain && (
        <i className={buildClassName('icon-chevron-right', styles.statusChevron)} aria-hidden />
      )}
    </>
  );

  if (isPlain) {
    return <div className={buildClassName(futuresStyles.card, styles.status, className)}>{content}</div>;
  }

  return (
    <button
      type="button"
      className={buildClassName(futuresStyles.card, styles.status, styles.interactive, className)}
      disabled={status.isBusy}
      onClick={handleClick}
    >
      {content}
    </button>
  );
}

export default memo(StatusRow);
