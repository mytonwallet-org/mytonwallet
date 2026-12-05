import type { TeactNode } from '../../../lib/teact/teact';
import React, { memo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiMfaRecoveryState } from '../../../api/types';
import type { LangCode } from '../../../global/types';
import { AccountSelectorState } from '../../../global/types';

import { ANIMATED_STICKER_BIG_SIZE_PX } from '../../../config';
import { selectCurrentAccountState } from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { formatFullDay, formatTime } from '../../../util/dateFormat';
import { getLiveRecoveryPhase, getRecoveryTimeLeft } from '../../../util/mfaRecoveryPhase';
import { ANIMATED_STICKERS_PATHS } from '../../ui/helpers/animatedAssets';

import useForceUpdate from '../../../hooks/useForceUpdate';
import useInterval from '../../../hooks/useInterval';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useScrolledState from '../../../hooks/useScrolledState';

import AnimatedIconWithPreview from '../../ui/AnimatedIconWithPreview';
import Button from '../../ui/Button';
import ModalHeader from '../../ui/ModalHeader';
import Spinner from '../../ui/Spinner';

import modalStyles from '../../ui/Modal.module.scss';
import settingsStyles from '../Settings.module.scss';
import styles from './Mfa.module.scss';

import benefitChainImg from '../../../assets/settings/mfa/benefit_chain.svg';
import benefitCheckImg from '../../../assets/settings/mfa/benefit_check.svg';
import benefitInfoImg from '../../../assets/settings/mfa/benefit_info.svg';
import benefitPauseImg from '../../../assets/settings/mfa/benefit_pause.svg';
import benefitTelegramImg from '../../../assets/settings/mfa/benefit_telegram.svg';

const POLL_INTERVAL = 10000;

const COUNTDOWN_UNITS = 2;

type Screen = 'idle' | 'inProgress' | 'readyToFinish' | 'cooldown' | 'removed' | 'loading' | 'unknown';

type StepState = 'done' | 'current' | 'future';

type StickerName = 'guard' | 'wait' | 'thumbUp';

interface ScreenContent {
  sticker?: StickerName;
  body: TeactNode;
  actions?: TeactNode;
}

interface OwnProps {
  isSlideActive?: boolean;
  isInsideModal?: boolean;

  openRecoveryPassword: (purpose: 'start' | 'cancel') => void;
  onBackClick: NoneToVoidFunction;
}

interface StateProps {
  recovery?: ApiMfaRecoveryState;
  isLoading?: boolean;
  hasLoadFailed?: boolean;
  error?: string;
  langCode: LangCode;
}

function MfaRecovery({
  isSlideActive,
  isInsideModal,
  openRecoveryPassword,
  onBackClick,
  recovery,
  isLoading,
  hasLoadFailed,
  error,
  langCode,
}: OwnProps & StateProps) {
  const lang = useLang();
  const { refreshMfaRecoveryState, openAddAccountModal, closeSettings } = getActions();
  const { handleScroll: handleContentScroll, isScrolled } = useScrolledState();

  const forceUpdate = useForceUpdate();
  useInterval(forceUpdate, isSlideActive ? 1000 : undefined);
  useInterval(refreshMfaRecoveryState, isSlideActive ? POLL_INTERVAL : undefined);

  const screen: Screen = getLiveRecoveryPhase(recovery)
    ?? (hasLoadFailed ? 'unknown' : 'loading');

  const unlockAt = recovery?.blockedUntil
    ? `${formatFullDay(langCode, recovery.blockedUntil * 1000)}, ${formatTime(recovery.blockedUntil * 1000)}`
    : undefined;
  const timeLeft = recovery?.blockedUntil
    ? getRecoveryTimeLeft(lang, langCode, recovery.blockedUntil, COUNTDOWN_UNITS)
    : undefined;

  const handleStart = useLastCallback(() => openRecoveryPassword('start'));
  const handleCancel = useLastCallback(() => openRecoveryPassword('cancel'));
  const handleCreateWallet = useLastCallback(() => openAddAccountModal({
    initialState: AccountSelectorState.AddAccountInitial,
    shouldHideBackButton: true,
  }));

  function renderStep(state: StepState, title: TeactNode, meta?: TeactNode) {
    const isDone = state === 'done';

    return (
      <li className={styles.step} aria-current={state === 'current' ? 'step' : undefined}>
        <div
          className={buildClassName(
            styles.stepDot,
            state === 'current' && styles.stepDotCurrent,
            state === 'future' && styles.stepDotFuture,
          )}
        >
          {isDone && (
            <>
              <i className="icon-check-alt" aria-hidden />
              <span className="visually-hidden">{lang('Done')}</span>
            </>
          )}
        </div>
        <div>
          <div className={buildClassName(styles.stepTitle, state === 'current' && styles.stepTitleCurrent)}>
            {title}
          </div>
          {Boolean(meta) && <p className={styles.stepMeta}>{meta}</p>}
        </div>
      </li>
    );
  }

  function renderBlock(icon: string, text: TeactNode) {
    return (
      <div className={styles.block}>
        <img src={icon} alt="" className={styles.benefitIcon} />
        <p className={styles.benefitText}>{text}</p>
      </div>
    );
  }

  function renderIdle(): ScreenContent {
    return {
      sticker: 'guard',
      body: (
        <>
          <div className={styles.title}>{lang('Remove 2FA')}</div>
          <p className={buildClassName(styles.description, styles.recoveryDescription)}>
            {lang('Your recovery phrase can remove Telegram confirmation. It takes 14 days.')}
          </p>

          <div className={buildClassName(styles.benefitsContainer, styles.recoveryBenefitsContainer)}>
            {renderBlock(benefitInfoImg, lang('The 14-day wait is fixed by the blockchain.'))}
            {renderBlock(
              benefitPauseImg,
              lang('Sending is paused while you wait.'),
            )}
            {renderBlock(
              benefitChainImg,
              lang('Progress lives on the blockchain. Come back on any device.'),
            )}
          </div>
        </>
      ),
      actions: (
        <Button isPrimary isLoading={isLoading} className={modalStyles.buttonFullWidth} onClick={handleStart}>
          {lang('Start Removal')}
        </Button>
      ),
    };
  }

  function renderInProgress(): ScreenContent {
    const isReady = screen === 'readyToFinish';

    return {
      sticker: isReady ? 'guard' : 'wait',
      body: (
        <>
          <div className={styles.title}>{isReady ? lang('Ready to Finish') : lang('Removal Started')}</div>
          {isReady ? (
            <p className={buildClassName(styles.description, styles.recoveryDescription)}>
              {lang('The 14-day wait is over. Confirm once more and Telegram confirmation is gone.')}
            </p>
          ) : (

            <div className={styles.countdown} role="status" aria-live="polite" aria-atomic="true">
              <div className={styles.countdownValue}>
                {lang('%time% left', { time: timeLeft })}
              </div>
              <div className={styles.countdownMeta}>{lang('Unlocks %date%', { date: unlockAt })}</div>
            </div>
          )}

          <ol className={styles.timeline}>
            {renderStep('done', lang('Request sent'))}
            {renderStep(
              isReady ? 'done' : 'current',
              lang('Funds stay locked for 14 days'),
              isReady ? lang('The wait is over') : lang('Nothing is needed from you until the wait is over.'),
            )}
            {renderStep(
              isReady ? 'current' : 'future',
              lang('Come back and confirm'),
              lang('Removal is not automatic - you finish it here'),
            )}
          </ol>
        </>
      ),
      actions: (
        <>
          <Button
            isPrimary
            isLoading={isLoading}
            isDisabled={!isReady}
            className={modalStyles.buttonFullWidth}
            onClick={handleStart}
          >
            {lang('Finish Removal')}
          </Button>
          <Button isLoading={isLoading} className={modalStyles.buttonFullWidth} onClick={handleCancel}>
            {lang('Stop Removal, Keep 2FA')}
          </Button>
          {!isReady && (
            <Button
              isText
              className={buildClassName(modalStyles.buttonFullWidth, styles.textButton)}
              onClick={closeSettings}
            >
              {lang('Back to Wallet')}
            </Button>
          )}
        </>
      ),
    };
  }

  function renderStopped(): ScreenContent {
    return {
      sticker: 'guard',
      body: (
        <>
          <div className={styles.title}>{lang('Removal Stopped')}</div>
          <p className={buildClassName(styles.description, styles.recoveryDescription)}>
            {lang('Telegram confirmation stays on, and sending works again.')}
          </p>

          <div className={buildClassName(styles.benefitsContainer, styles.recoveryBenefitsContainer)}>
            {renderBlock(benefitInfoImg, lang('You can start the removal over on %date%.', { date: unlockAt }))}
            {renderBlock(
              benefitChainImg,
              lang('Did not start this removal? Someone else has your recovery phrase - move your funds to a wallet'
                + ' with a new one.'),
            )}
          </div>
        </>
      ),
      actions: (
        <>
          <Button isPrimary className={modalStyles.buttonFullWidth} onClick={onBackClick}>{lang('Done')}</Button>
          <Button className={modalStyles.buttonFullWidth} onClick={handleCreateWallet}>
            {lang('Create a New Wallet')}
          </Button>
        </>
      ),
    };
  }

  function renderRemoved(): ScreenContent {
    return {
      sticker: 'thumbUp',
      body: (
        <>
          <div className={styles.title}>{lang('2FA Removed')}</div>
          <p className={buildClassName(styles.description, styles.recoveryDescription)}>
            {lang('Your wallet works with the passcode and recovery phrase again.')}
          </p>

          <div className={buildClassName(styles.benefitsContainer, styles.recoveryBenefitsContainer)}>
            {renderBlock(benefitCheckImg, lang('Transfers, swaps and staking work as usual.'))}
            {renderBlock(
              benefitTelegramImg,
              lang('You can connect Telegram again at any time from Security settings.'),
            )}
          </div>
        </>
      ),
      actions: (
        <Button isPrimary className={modalStyles.buttonFullWidth} onClick={onBackClick}>{lang('Done')}</Button>
      ),
    };
  }

  function renderLoading(): ScreenContent {
    return {
      body: <div className={styles.loading}><Spinner /></div>,
      actions: undefined,
    };
  }

  function renderUnknown(): ScreenContent {
    return {
      sticker: 'wait',
      body: (
        <>
          <div className={styles.title}>{lang('State Unavailable')}</div>
          <p className={buildClassName(styles.description, styles.recoveryDescription)}>
            {lang('The 2FA service did not answer. Check your connection and try again.')}
          </p>
        </>
      ),
      actions: (
        <Button isPrimary className={modalStyles.buttonFullWidth} onClick={refreshMfaRecoveryState}>
          {lang('Try Again')}
        </Button>
      ),
    };
  }

  function renderScreen(): ScreenContent {
    switch (screen) {
      case 'cooldown':
        return renderStopped();
      case 'inProgress':
      case 'readyToFinish':
        return renderInProgress();
      case 'removed':
        return renderRemoved();
      case 'idle':
        return renderIdle();
      case 'loading':
        return renderLoading();
      default:
        return renderUnknown();
    }
  }

  const { sticker, body, actions } = renderScreen();

  return (
    <div className={settingsStyles.slide}>
      {isInsideModal ? (
        <ModalHeader onBackButtonClick={onBackClick} className={settingsStyles.modalHeader} withNotch={isScrolled} />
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
        {sticker && (
          <AnimatedIconWithPreview
            tgsUrl={ANIMATED_STICKERS_PATHS[sticker]}
            previewUrl={ANIMATED_STICKERS_PATHS[`${sticker}Preview`]}
            play={isSlideActive}
            size={ANIMATED_STICKER_BIG_SIZE_PX}
            nonInteractive
            noLoop={false}
            className={settingsStyles.sticker}
          />
        )}

        {body}

        {Boolean(error) && (
          <div className={buildClassName(styles.feeInfo, styles.recoveryFeeInfo, styles.feeInfoError)}>
            {lang(error)}
          </div>
        )}
      </div>

      {Boolean(actions) && (
        <div className={styles.footer}>
          <div className={buildClassName(modalStyles.footerButtons, modalStyles.footerButtonsVertical)}>
            {actions}
          </div>
        </div>
      )}
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const accountState = selectCurrentAccountState(global);

  return {
    recovery: accountState?.mfaRecovery,
    isLoading: accountState?.mfaRecoveryFlow?.isLoading,
    hasLoadFailed: accountState?.mfaRecoveryFlow?.hasLoadFailed,
    error: accountState?.mfaRecoveryFlow?.error,
    langCode: global.settings.langCode,
  };
})(MfaRecovery));
