import type { TeactNode } from '../../lib/teact/teact';
import React, {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';
import { getActions } from '../../global';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';
import useUniqueId from '../../hooks/useUniqueId';

import Spinner from '../ui/Spinner';

import styles from './StatusCard.module.scss';

type CardAction = { label: string; onClick: NoneToVoidFunction };
type OperationPhase = 'inProgress' | 'needsAction' | 'completed' | 'failed';

interface OwnProps {
  title: TeactNode;
  description: TeactNode;
  phase?: OperationPhase;
  /** From 0 to 1; without it a spinner shows */
  progress?: number;
  icon?: string;
  action?: CardAction;
  className?: string;
  onClose?: NoneToVoidFunction;
  onDetails?: NoneToVoidFunction;
}

// The side paddings, the state column and the gap of `.operation`: 16 + 24 + 12 + 16 px
const OPERATION_TEXTS_INSET = 68;
const BESIDE_ACTION_SHARE = 0.4;
const RING_RADIUS = 9.5;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const PHASE_SYMBOLS = {
  needsAction: buildClassName(styles.phaseNeedsAction, 'icon-exclamation-mark'),
  completed: buildClassName(styles.phaseCompleted, 'icon-check'),
  failed: buildClassName(styles.phaseFailed, 'icon-close'),
};

function StatusCard({
  title, description, phase, progress, icon, action, className, onClose, onDetails,
}: OwnProps) {
  const lang = useLang();
  const descriptionId = useUniqueId('status-description-');
  const cardRef = useRef<HTMLDivElement>();
  const actionRef = useRef<HTMLButtonElement>();
  const [isActionStacked, setIsActionStacked] = useState(false);
  const isOperation = Boolean(phase);
  const hasChevron = isOperation && Boolean(onDetails) && !action && !onClose;
  const hasOperationAction = isOperation && Boolean(action);

  // Measured on the card, so the width stays the same wherever the button stands
  useEffect(() => {
    if (!hasOperationAction) return undefined;

    const observer = new ResizeObserver(([entry]) => {
      const textsWidth = entry.borderBoxSize[0].inlineSize - OPERATION_TEXTS_INSET;
      setIsActionStacked(actionRef.current!.offsetWidth > textsWidth * BESIDE_ACTION_SHARE);
    });
    observer.observe(cardRef.current!);

    return () => observer.disconnect();
  }, [hasOperationAction, action?.label]);
  const isActionBeside = hasOperationAction && !isActionStacked;
  const headingClassName = buildClassName(
    styles.heading,
    isOperation && styles.heading_operation,
    hasChevron && styles.heading_withChevron,
    isActionBeside && !onClose && styles.heading_withAction,
    isOperation && onClose && (isActionBeside ? styles.heading_withActionAndClose : styles.heading_withClose),
  );
  const heading = (
    <span className={styles.headingRow} data-action-label={action?.label}>
      <span className={buildClassName(styles.title, isOperation && styles.title_operation)}>{title}</span>
    </span>
  );

  return (
    <div
      ref={cardRef}
      className={buildClassName(
        styles.card,
        isOperation && styles.operation,
        !isOperation && action && styles.withAction,
        !isOperation && onClose && (action ? styles.withActionAndClose : styles.withClose),
        isOperation && action && styles.operationWithAction,
        hasOperationAction && isActionStacked && styles.operationWithStackedAction,
        isOperation && onClose && styles.operationWithClose,
        hasChevron && styles.operationWithChevron,
        className,
      )}
    >
      {phase ? renderPhase(phase, progress) : <i className={buildClassName(styles.icon, icon)} aria-hidden />}
      {onDetails ? (
        <button
          type="button"
          className={buildClassName(headingClassName, styles.details)}
          aria-describedby={descriptionId}
          onClick={onDetails}
        >
          {heading}
        </button>
      ) : <div className={headingClassName}>{heading}</div>}
      <span
        id={descriptionId}
        className={buildClassName(
          styles.description,
          isOperation && styles.description_operation,
          isActionBeside && styles.description_withAction,
        )}
      >
        {description}
      </span>
      {isActionBeside && <span className={styles.actionSpacer} aria-hidden>{action.label}</span>}
      {action && (
        <button
          ref={actionRef}
          type="button"
          className={buildClassName(
            styles.action,
            isOperation && styles.action_operation,
            hasOperationAction && isActionStacked && styles.action_stacked,
          )}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      )}
      {onClose && (
        <button
          type="button"
          className={buildClassName(styles.close, isOperation && styles.close_operation)}
          aria-label={lang('Close')}
          onClick={onClose}
        >
          <i className="icon-close" aria-hidden />
        </button>
      )}
      {hasChevron && <i className={buildClassName(styles.chevron, 'icon-chevron-right')} aria-hidden />}
    </div>
  );
}

export const WalletStatusCard = memo(function WalletStatusCard({
  isViewOnly, className,
}: { isViewOnly: boolean; className?: string }) {
  const { openAccountSelector, openAuthImportWalletModal } = getActions();
  const lang = useLang();

  return (
    <StatusCard
      className={className}
      title={lang(isViewOnly ? 'PerpsViewOnlyTitle' : 'PerpsSwitchWalletTitle')}
      description={lang(isViewOnly ? 'PerpsViewOnlyDescription' : 'PerpsSwitchWalletDescription')}
      icon={buildClassName(styles.walletIcon, 'icon-wallet-switch')}
      action={isViewOnly
        ? { label: lang('Import'), onClick: openAuthImportWalletModal }
        : { label: lang('Switch'), onClick: openAccountSelector }}
    />
  );
});

export default memo(StatusCard);

function renderPhase(phase: OperationPhase, progress?: number) {
  if (phase === 'inProgress') {
    return (
      <span className={buildClassName(styles.phase, styles.phase_operation)}>
        {progress === undefined ? <Spinner className={styles.phaseSpinner} /> : (
          <svg className={styles.phaseRing} viewBox="0 0 24 24" aria-hidden>
            <circle className={styles.phaseRingTrack} cx="12" cy="12" r={RING_RADIUS} />
            <circle
              className={styles.phaseRingProgress}
              cx="12"
              cy="12"
              r={RING_RADIUS}
              stroke-dasharray={RING_LENGTH}
              stroke-dashoffset={RING_LENGTH * (1 - progress)}
            />
          </svg>
        )}
      </span>
    );
  }

  return (
    <span className={buildClassName(styles.phase, styles.phase_operation)} aria-hidden>
      <i className={buildClassName(styles.phaseSymbol, PHASE_SYMBOLS[phase])} />
    </span>
  );
}
