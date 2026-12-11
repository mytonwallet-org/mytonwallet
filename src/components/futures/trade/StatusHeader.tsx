import React, { memo } from '../../../lib/teact/teact';

import buildClassName from '../../../util/buildClassName';

import Spinner from '../../ui/Spinner';

import styles from './TradeModal.module.scss';

interface OwnProps {
  /** `attention` is an operation that stopped and waits for the user, as a partly done one */
  state: 'running' | 'done' | 'failed' | 'attention';
  title?: string;
  message?: string;
}

/** The icon, the title and the message of an operation's state, as on iOS */
function StatusHeader({ state, title, message }: OwnProps) {
  const isDone = state === 'done';
  const iconTone = isDone ? styles.statusIconDone : state === 'failed' ? styles.statusIconFailed : undefined;

  return (
    <div className={styles.status}>
      {state === 'running' ? (
        <Spinner className={styles.statusSpinner} />
      ) : (
        <span className={buildClassName(styles.statusIcon, iconTone)}>
          <i className={isDone ? 'icon-check' : 'icon-exclamation-mark'} aria-hidden />
        </span>
      )}
      {title && <h3 className={buildClassName(styles.statusTitle, isDone && styles.positive)}>{title}</h3>}
      {message && <p className={styles.statusText}>{message}</p>}
    </div>
  );
}

export default memo(StatusHeader);
