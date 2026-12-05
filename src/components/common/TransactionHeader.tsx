import React, { memo } from '../../lib/teact/teact';

import type { UiAddonTransferLabel } from '../../addons';
import type { ApiTransactionActivity } from '../../api/types';
import type { AppTheme } from '../../global/types';
import type { LangFn } from '../../hooks/useLang';

import { ANIMATED_STICKER_TINY_ICON_PX } from '../../config';
import { getIsActivityPendingForUser, getTransactionTitle, isScamTransaction } from '../../util/activities';
import buildClassName from '../../util/buildClassName';
import { formatFullDay, formatTime } from '../../util/dateFormat';
import { toNativeDigits } from '../../util/nativeDigits';
import { ANIMATED_STICKERS_PATHS } from '../ui/helpers/animatedAssets';

import useLang from '../../hooks/useLang';

import AnimatedIconWithPreview from '../ui/AnimatedIconWithPreview';
import Button from '../ui/Button';

import modalStyles from '../ui/Modal.module.scss';
import styles from './TransactionHeader.module.scss';

import scamImg from '../../assets/scam.svg';

interface OwnProps {
  isModalOpen?: boolean;
  transaction: ApiTransactionActivity;
  appTheme: AppTheme;
  isFuturesEnabled?: boolean;
  /** An addon names the transfer */
  transferLabel?: UiAddonTransferLabel;
  className?: string;
  onBackClick?: NoneToVoidFunction;
  onShareClick?: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
}

function TransactionHeader({
  isModalOpen,
  transaction,
  appTheme,
  isFuturesEnabled,
  transferLabel,
  className,
  onBackClick,
  onShareClick,
  onClose,
}: OwnProps) {
  const lang = useLang();

  const { status, isIncoming, timestamp } = transaction;

  const isAnyPending = getIsActivityPendingForUser(transaction);
  const titleTense = isAnyPending ? 'present' : status === 'failed' ? 'future' : 'past';
  // Orange marks a transfer the chain reports that the wallet did not send itself
  const iconClock = status === 'pending' ? 'iconClockOrange' : 'iconClock';
  const isScam = isScamTransaction(transaction);
  const utxoConfirmationSubtitle = getUtxoConfirmationSubtitle(transaction, lang);

  return (
    <div
      className={buildClassName(
        modalStyles.header,
        !onBackClick && modalStyles.header_wideContent,
        className,
      )}
    >
      {onBackClick && (
        <Button isSimple isText onClick={onBackClick} className={modalStyles.header_back}>
          <i className={buildClassName(modalStyles.header_backIcon, 'icon-chevron-left')} aria-hidden />
          <span>{lang('Back')}</span>
        </Button>
      )}
      {onShareClick && !onBackClick && (
        <Button
          isSimple
          isText
          className={modalStyles.header_share}
          ariaLabel={lang('Share Link')}
          onClick={onShareClick}
        >
          <i className="icon-link" aria-hidden />
        </Button>
      )}
      <div className={buildClassName(modalStyles.title, styles.modalTitle)}>
        <div className={styles.headerTitle}>
          {getTransactionTitle(transaction, titleTense, lang, isFuturesEnabled, transferLabel)}
          {isAnyPending && (
            <AnimatedIconWithPreview
              play={isModalOpen}
              size={ANIMATED_STICKER_TINY_ICON_PX}
              nonInteractive
              noLoop={false}
              tgsUrl={ANIMATED_STICKERS_PATHS[appTheme][iconClock]}
              previewUrl={ANIMATED_STICKERS_PATHS[appTheme].preview[iconClock]}
            />
          )}
          {status === 'failed' && (
            <span className={styles.headerTitle__badge}>
              {lang('Failed')}
            </span>
          )}
          {isScam && isIncoming && <img src={scamImg} alt={lang('Scam')} className={styles.scamImage} />}
        </div>
        {utxoConfirmationSubtitle ? (
          <div className={styles.headerDate}>
            {utxoConfirmationSubtitle}
          </div>
        ) : !!timestamp && (
          <div className={styles.headerDate}>
            {formatFullDay(lang.code!, timestamp)}, {formatTime(timestamp)}
          </div>
        )}
      </div>
      <Button
        isRound
        className={modalStyles.closeButton}
        ariaLabel={lang('Close')}
        onClick={onClose}
      >
        <i className={buildClassName(modalStyles.closeIcon, 'icon-close')} aria-hidden />
      </Button>
    </div>
  );
}

export function getUtxoConfirmationSubtitle(transaction: ApiTransactionActivity, lang: LangFn) {
  const { confirmations, maxConfirmations } = transaction;

  if (confirmations === undefined || maxConfirmations === undefined || confirmations >= maxConfirmations) {
    return undefined;
  }

  return lang('$utxo_confirmations', {
    count: toNativeDigits(`${Math.max(0, confirmations)}`),
    max: toNativeDigits(`${maxConfirmations}`),
  }, undefined, maxConfirmations);
}

export default memo(TransactionHeader);
