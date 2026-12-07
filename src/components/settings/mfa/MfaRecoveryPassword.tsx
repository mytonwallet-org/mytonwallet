import React, { memo, useState } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import { ANIMATED_STICKER_BIG_SIZE_PX } from '../../../config';
import { selectCurrentAccountState } from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { ANIMATED_STICKERS_PATHS } from '../../ui/helpers/animatedAssets';

import useEffectWithPrevDeps from '../../../hooks/useEffectWithPrevDeps';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useScrolledState from '../../../hooks/useScrolledState';

import AnimatedIconWithPreview from '../../ui/AnimatedIconWithPreview';
import Button from '../../ui/Button';
import ModalHeader from '../../ui/ModalHeader';
import PasswordForm from '../../ui/PasswordForm';

import settingsStyles from '../Settings.module.scss';
import styles from './Mfa.module.scss';

export type MfaRecoveryPurpose = 'start' | 'cancel';

interface OwnProps {
  isActive: boolean;
  isSlideActive?: boolean;
  isInsideModal?: boolean;

  purpose: MfaRecoveryPurpose;

  isFinishing?: boolean;
  onBackClick: NoneToVoidFunction;
  openMfaRecovery: NoneToVoidFunction;
}

interface StateProps {
  isLoading?: boolean;
  error?: string;
}

function MfaRecoveryPassword({
  isActive,
  isSlideActive,
  isInsideModal,
  purpose,
  isFinishing,
  isLoading,
  error,
  onBackClick,
  openMfaRecovery,
}: OwnProps & StateProps) {
  const lang = useLang();
  const [failedAttemptCount, setFailedAttemptCount] = useState(0);
  const { startMfaRecoveryProcess, cancelMfaRecoveryProcess, clearMfaRecoveryError } = getActions();

  const {
    handleScroll: handleContentScroll,
    isScrolled,
  } = useScrolledState();

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    if (purpose === 'cancel') {
      cancelMfaRecoveryProcess({ enclaveToken });
    } else {
      startMfaRecoveryProcess({ enclaveToken, isFinishing });
    }
  });

  useEffectWithPrevDeps(([prevIsLoading]) => {
    if (!isSlideActive || !prevIsLoading || isLoading) return;

    if (error) {
      setFailedAttemptCount((count) => count + 1);
    } else {
      openMfaRecovery();
    }
  }, [isLoading, isSlideActive, error, openMfaRecovery]);

  function renderTitle() {
    if (purpose === 'cancel') return lang('Stop Removal');

    return isFinishing ? lang('Finish Removal') : lang('Start Removal');
  }

  function renderDescription() {
    if (purpose === 'cancel') {
      return lang('Continuing stops the countdown. Starting over becomes available in 24 hours.');
    }

    if (isFinishing) {
      return lang('Continuing unlinks your Telegram account and ends the second factor.');
    }

    return lang('Continuing starts the 14-day wait.');
  }

  return (
    <div className={settingsStyles.slide}>
      {isInsideModal ? (
        <ModalHeader
          onBackButtonClick={onBackClick}
          className={settingsStyles.modalHeader}
          withNotch={isScrolled}
        />
      ) : (
        <div className={settingsStyles.header}>
          <Button isSimple isText onClick={onBackClick} className={settingsStyles.headerBack}>
            <i className={buildClassName(settingsStyles.iconChevron, 'icon-chevron-left')} aria-hidden />
            <span>{lang('Back')}</span>
          </Button>
        </div>
      )}

      <div
        className={buildClassName(settingsStyles.content, 'custom-scroll')}
        onScroll={handleContentScroll}
      >
        <PasswordForm
          key={failedAttemptCount}
          isActive={isActive}
          isLoading={isLoading}
          error={error}
          submitLabel={lang('Continue')}
          onAuthorize={handleAuthorize}
          onCancel={onBackClick}
          onUpdate={clearMfaRecoveryError}
          noAnimatedIcon
        >
          <AnimatedIconWithPreview
            tgsUrl={ANIMATED_STICKERS_PATHS.guard}
            previewUrl={ANIMATED_STICKERS_PATHS.guardPreview}
            play={isSlideActive}
            size={ANIMATED_STICKER_BIG_SIZE_PX}
            nonInteractive
            noLoop={false}
            className={settingsStyles.sticker}
          />
          <div className={styles.title}>{renderTitle()}</div>
          <p className={buildClassName(styles.description, styles.recoveryDescription, styles.passwordDescription)}>
            {renderDescription()}
          </p>
        </PasswordForm>
      </div>
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const flow = selectCurrentAccountState(global)?.mfaRecoveryFlow;

  return {
    isLoading: flow?.isLoading,
    error: flow?.error,
  };
})(MfaRecoveryPassword));
