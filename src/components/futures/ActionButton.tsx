import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useLockTip from './hooks/useLockTip';

import Button from '../ui/Button';

import styles from './ActionButton.module.scss';

type ActionKind = 'long' | 'short' | 'primary' | 'secondary';

interface OwnProps {
  kind: ActionKind;
  label: string;
  isDisabled?: boolean;
  isLoading?: boolean;
  lockReason?: string;
  onClick?: NoneToVoidFunction;
}

function ActionButton({
  kind, label, isDisabled, isLoading, lockReason, onClick,
}: OwnProps) {
  const {
    rootRef, tipRef, shouldRenderTip, handleClick,
  } = useLockTip(lockReason, onClick);

  return (
    <div ref={rootRef} className={styles.wrapper}>
      <Button
        isSimple
        isDisabled={!lockReason && (isDisabled || isLoading)}
        isLoading={isLoading}
        className={buildClassName(styles.root, styles[kind], lockReason && styles.locked, isLoading && styles.loading)}
        ariaLabel={lockReason ? `${label}. ${lockReason}` : undefined}
        onClick={handleClick}
      >
        {renderIcon()}
        <span className={styles.label}>{label}</span>
      </Button>
      {shouldRenderTip && (
        <div ref={tipRef} role="tooltip" className={styles.tip}>
          {lockReason}
        </div>
      )}
    </div>
  );

  function renderIcon() {
    if (lockReason) return <i className={buildClassName(styles.icon, styles.lockIcon, 'icon-lock')} aria-hidden />;
    if (kind !== 'long' && kind !== 'short') return undefined;

    return (
      <svg className={styles.icon} viewBox="0 0 18 18" aria-hidden>
        <path
          d={kind === 'long' ? 'M2 13l4.5-4.5 3 3L16 5m0 0h-4.5M16 5v4.5' : 'M2 5l4.5 4.5 3-3L16 13m0 0h-4.5m4.5 0V8.5'}
        />
      </svg>
    );
  }
}

export default memo(ActionButton);
