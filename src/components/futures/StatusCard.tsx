import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';
import { getActions } from '../../global';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';
import useUniqueId from '../../hooks/useUniqueId';

import styles from './StatusCard.module.scss';

type CardAction = { label: string; onClick: NoneToVoidFunction };

interface OwnProps {
  title: TeactNode;
  description: TeactNode;
  icon: string;
  tone: 'pending' | 'warning' | 'done' | 'neutral';
  action?: CardAction;
  onClose?: NoneToVoidFunction;
  onDetails?: NoneToVoidFunction;
  className?: string;
}

function StatusCard({
  title, description, icon, tone, action, onClose, onDetails, className,
}: OwnProps) {
  const lang = useLang();
  // The clock of a running operation spins, and the clock of a warning stands still
  const isClockSpinning = tone === 'pending';
  const descriptionId = useUniqueId('status-description-');
  const heading = (
    <span className={styles.headingRow} data-action-label={action?.label}>
      <span className={styles.title}>{title}</span>
    </span>
  );

  return (
    <div
      className={buildClassName(
        styles.card, action && styles.withAction, onClose && !action && styles.withClose, className,
      )}
    >
      <i className={buildClassName(styles.icon, styles[tone], icon === 'clock' ? styles.clock : icon)} aria-hidden>
        {icon === 'clock' && (
          <>
            <span
              className={buildClassName(styles.clockHand, styles.clockMinuteHand, isClockSpinning && styles.spinning)}
            />
            <span
              className={buildClassName(styles.clockHand, styles.clockHourHand, isClockSpinning && styles.spinning)}
            />
          </>
        )}
      </i>
      {onDetails ? (
        <button
          type="button"
          className={buildClassName(styles.heading, styles.details)}
          aria-describedby={descriptionId}
          onClick={onDetails}
        >
          {heading}
        </button>
      ) : <div className={styles.heading}>{heading}</div>}
      <span id={descriptionId} className={styles.description}>{description}</span>
      {action ? (
        <button type="button" className={styles.action} onClick={action.onClick}>{action.label}</button>
      ) : onClose && (
        <button type="button" className={styles.close} aria-label={lang('Close')} onClick={onClose}>
          <i className="icon-close" aria-hidden />
        </button>
      )}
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
      tone="neutral"
      action={isViewOnly
        ? { label: lang('Import'), onClick: openAuthImportWalletModal }
        : { label: lang('Switch'), onClick: openAccountSelector }}
    />
  );
});

export const DataStatusCard = memo(function DataStatusCard({ className }: { className?: string }) {
  const { loadPerpsSnapshot } = getActions();
  const lang = useLang();

  return (
    <StatusCard
      className={className}
      title={lang('PerpsDataOutdated')}
      description={lang('PerpsDataOutdatedDescription')}
      icon="icon-update"
      tone="neutral"
      action={{ label: lang('Retry'), onClick: loadPerpsSnapshot }}
    />
  );
});

export default memo(StatusCard);
