import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';

import Spinner from '../ui/Spinner';

import styles from './ProgressStep.module.scss';

export type ProgressStepState = 'done' | 'current' | 'future';

interface OwnProps {
  state: ProgressStepState;
  title: string;
  meta?: string;
  isLoading?: boolean;
}

function ProgressStep({
  state, title, meta, isLoading,
}: OwnProps) {
  const lang = useLang();
  const isCurrent = state === 'current';
  const hasSpinner = isCurrent && isLoading;

  return (
    <li className={styles.step} aria-current={isCurrent ? 'step' : undefined}>
      <div
        className={buildClassName(
          styles.dot,
          isCurrent && !hasSpinner && styles.dotCurrent,
          state === 'future' && styles.dotFuture,
          hasSpinner && styles.dotLoading,
        )}
      >
        {state === 'done' && (
          <>
            <i className="icon-check-alt" aria-hidden />
            <span className="visually-hidden">{lang('Done')}</span>
          </>
        )}
        {hasSpinner && <Spinner className={styles.spinner} />}
      </div>
      <div>
        <div className={buildClassName(styles.title, isCurrent && styles.titleCurrent)}>
          {title}
        </div>
        {Boolean(meta) && <p className={styles.meta}>{meta}</p>}
      </div>
    </li>
  );
}

export default memo(ProgressStep);
