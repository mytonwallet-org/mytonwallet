import React, { memo, useEffect, useRef, useState } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { GlobalState, ReserveKeyPublication } from '../../../global/types';
import type { ProgressStepState } from '../../common/ProgressStep';
import { ApiTransactionDraftError } from '../../../api/types';
import { ReserveKeyPublicationState } from '../../../global/types';

import { forceMutation, requestForcedReflow, requestMutation } from '../../../lib/fasterdom/fasterdom';
import { errorCodeToMessage } from '../../../global/helpers/errors';
import { RESERVE_KEY_UNSUPPORTED_VERSION } from '../../../global/helpers/reserveKey';
import {
  selectCurrentAccountTokenBalance,
  selectReserveKeyPublication,
} from '../../../global/selectors';
import { parseAccountId } from '../../../util/account';
import buildClassName from '../../../util/buildClassName';
import { getReserveKeyChain } from '../../../util/chain';
import { copyTextToClipboard } from '../../../util/clipboard';
import { formatShortDay, SECOND } from '../../../util/dateFormat';
import { MISSING_VALUE } from '../../../util/formatNumber';
import getTestId from '../../../util/getTestId';
import { animateShift } from '../../../util/layoutChangeAnimation';
import resolveSlideTransitionName from '../../../util/resolveSlideTransitionName';
import { shortenAddress } from '../../../util/shortenAddress';
import { getNativeToken } from '../../../util/tokens';
import { getExplorerTransactionUrl } from '../../../util/url';
import { ANIMATED_STICKERS_PATHS } from '../../ui/helpers/animatedAssets';

import useCurrentOrPrev from '../../../hooks/useCurrentOrPrev';
import useInterval from '../../../hooks/useInterval';
import useIsMotionDisabled from '../../../hooks/useIsMotionDisabled';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useModalTransitionKeys from '../../../hooks/useModalTransitionKeys';
import useScrolledState from '../../../hooks/useScrolledState';
import useTimeout from '../../../hooks/useTimeout';
import useValueAfterExit from '../../../hooks/useValueAfterExit';

import MfaConfirm from '../../common/MfaConfirm';
import ProgressStep from '../../common/ProgressStep';
import ReserveKeyArticleLink from '../../common/ReserveKeyArticleLink';
import AnimatedIconWithPreview from '../../ui/AnimatedIconWithPreview';
import Button from '../../ui/Button';
import Fee from '../../ui/Fee';
import Modal from '../../ui/Modal';
import PasswordForm from '../../ui/PasswordForm';
import Skeleton from '../../ui/Skeleton';
import Transition from '../../ui/Transition';
import QuantumOrb from './QuantumOrb';

import modalStyles from '../../ui/Modal.module.scss';
import styles from './ReserveKeyModal.module.scss';

interface StateProps {
  flow?: GlobalState['currentReserveKeyPublication'];
  publication?: ReserveKeyPublication;
  nativeBalance?: bigint;
  selectedExplorerId?: string;
  animationLevel: number;
}

enum Screen {
  Intro,
  Password,
  Sending,
  ConfirmMfa,
  Ready,
  Failed,
}

// What the slide of the orb shows under it. One replaces another in place, so its texts leave before the next come
type Stage = Screen.Sending | Screen.Ready | Screen.Failed | 'delayed';

const HASH_HEAD_LENGTH = 6;
const HASH_TAIL_LENGTH = 5;
const SLOW_CONFIRMATION_DELAY = 15 * SECOND;
const MFA_STATUS_POLL_DELAY = SECOND;
// Both match the animations of `ReserveKeyModal.module.scss`
const STAGE_EXIT_DURATION = 180;
// The list shows its last steps done before it gives way to the ready screen
const STEPS_FINISH_DURATION = 550;
const BODY_SHIFT_DURATION = 380;
const BODY_SHIFT_EASING = 'cubic-bezier(0.25, 1, 0.5, 1)';
const FROM_SLIDE_CLASS = 'Transition_slide-from';
const TO_SLIDE_CLASS = 'Transition_slide-to';
const PASSWORD_STICKER_SIZE = 180;
// One stroke weight and one level of detail for the three icons, which the icon font does not give
const FACTS = [
  ['$qp_fact_once', 'M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10'],
  ['$qp_fact_same', 'M5 6h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM3 10h18M7 14.5h3'],
  ['$qp_fact_phrase', 'M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM14 3v5h5M9 13h6M9 17h6'],
] as const;

function ReserveKeyModal({
  flow: currentFlow, publication, nativeBalance, selectedExplorerId, animationLevel,
}: StateProps) {
  const {
    closeReserveKeyModal,
    loadReserveKeyEstimate,
    startReserveKeyPublication,
    submitReserveKeyPublication,
    clearReserveKeyPublicationError,
    updateReserveKeyMfaRequestStatus,
    openTransactionInfo,
    showToast,
  } = getActions();
  const lang = useLang();
  const isOpen = Boolean(currentFlow);
  // The sheet keeps its last screen while it closes
  const flow = useCurrentOrPrev(currentFlow, true);
  const [slowSubmittedAt, setSlowSubmittedAt] = useState<number>();
  const [isStartRequested, setIsStartRequested] = useState(false);
  const transitionRef = useRef<HTMLDivElement>();
  const lockedHeightRef = useRef(0);
  const bodyRef = useRef<HTMLDivElement>();
  const bodyPlaceRef = useRef<{ element: HTMLElement; top: number }>();

  const chain = getReserveKeyChain();
  const nativeToken = getNativeToken(chain);
  const estimate = flow?.estimate;
  const feeTerms = (estimate ?? flow?.previousEstimate)?.explainedFee?.realFee?.terms;
  const isReady = Boolean(publication?.txHash);
  const isUnsupported = flow?.error === RESERVE_KEY_UNSUPPORTED_VERSION;
  // The sending time is kept with the record, so a reload keeps the wait and does not offer a second transfer
  const submittedAt = isReady ? undefined : publication?.submittedAt;
  const isSent = flow?.state !== ReserveKeyPublicationState.Sending;
  const isSending = !isReady && (!isSent || Boolean(submittedAt));
  const isSlow = Boolean(submittedAt) && slowSubmittedAt === submittedAt;
  // The slow notice says the record is sent, so a transfer still in the SDK keeps the screen waiting
  const isDelayed = isSending && isSlow && isSent;
  const isLocked = isSending && Boolean(flow?.isLocked);
  const screen = isReady ? Screen.Ready
    : flow?.state === ReserveKeyPublicationState.ConfirmMfa && submittedAt ? Screen.ConfirmMfa
      : flow?.state === ReserveKeyPublicationState.Password ? Screen.Password
        : isSending ? Screen.Sending
          : flow?.error ? Screen.Failed
            : Screen.Intro;
  // Done comes only with a record confirmed while the dialog showed another screen, however the
  // confirmation arrived, and stays through the closing; an opening on a ready wallet has none
  const isFreshOutcomeRef = useRef(false);
  const lastOpenScreenRef = useRef<Screen>();
  if (!isOpen) {
    lastOpenScreenRef.current = undefined;
  } else {
    if (lastOpenScreenRef.current === undefined) {
      isFreshOutcomeRef.current = false;
    } else if (screen === Screen.Ready && lastOpenScreenRef.current !== Screen.Ready) {
      isFreshOutcomeRef.current = true;
    }
    lastOpenScreenRef.current = screen;
  }
  const isFreshOutcome = isFreshOutcomeRef.current;
  // The orb plays the passage from sending to its outcome, so these screens share one slide and one orb
  const slideKey = screen === Screen.Ready || screen === Screen.Failed ? Screen.Sending : screen;
  const outcomeScreen = useCurrentOrPrev(slideKey === Screen.Sending ? screen : undefined, true);
  const isMotionDisabled = useIsMotionDisabled(animationLevel);
  const stage: Stage | undefined = slideKey !== Screen.Sending ? undefined
    : isDelayed ? 'delayed' : screen as Stage;
  const stageChange = useValueAfterExit(stage, (from, to) => {
    // Only a change within the slide is played out, and the slide itself comes and goes as a whole
    if (from === undefined || to === undefined || !isOpen || isMotionDisabled) return undefined;

    return to === Screen.Ready ? STEPS_FINISH_DURATION + STAGE_EXIT_DURATION : STAGE_EXIT_DURATION;
  });
  const shownStage = useCurrentOrPrev(stageChange.shown, true);

  // New texts may take more or fewer lines, and the card that stays under them moves to its new place
  useEffect(() => {
    const element = bodyRef.current;
    const place = bodyPlaceRef.current;
    if (!element) return;

    const top = element.offsetTop;
    bodyPlaceRef.current = { element, top };
    if (!stageChange.hasEntered || place?.element !== element || place.top === top) return;

    requestMutation(() => {
      animateShift(element, 0, place.top - top, BODY_SHIFT_DURATION, BODY_SHIFT_EASING);
    });
  }, [shownStage, stageChange.hasEntered]);
  const { renderingKey, nextKey } = useModalTransitionKeys(slideKey, isOpen);
  const { isScrolled, handleScroll } = useScrolledState();

  useTimeout(
    () => setSlowSubmittedAt(submittedAt),
    submittedAt ? Math.max(0, submittedAt + SLOW_CONFIRMATION_DELAY - Date.now()) : undefined,
    [submittedAt],
  );

  useEffect(() => {
    if (isOpen && !isReady) loadReserveKeyEstimate();
  }, [isOpen, isReady, nativeBalance]);

  // The button is ready before the fee is, so a press made in between starts the publication once the fee arrives
  useEffect(() => {
    if (!isOpen || estimate?.error) setIsStartRequested(false);
    if (!isStartRequested || !estimate || estimate.error) return;

    setIsStartRequested(false);
    startReserveKeyPublication();
  }, [isOpen, estimate, isStartRequested]);

  const handleStart = useLastCallback(() => {
    if (estimate) startReserveKeyPublication();
    else setIsStartRequested(true);
  });

  useInterval(
    updateReserveKeyMfaRequestStatus,
    isOpen && screen === Screen.ConfirmMfa ? MFA_STATUS_POLL_DELAY : undefined,
  );

  // Slides leave the flow while they move, so the sheet would collapse to its header. It keeps the height of its
  // tallest screen instead, which also spares it a resize on the way to a shorter one
  const handleTransitionStart = useLastCallback(() => {
    const container = transitionRef.current!;

    requestForcedReflow(() => {
      const slides = Array.from(
        container.querySelectorAll<HTMLElement>(`.${FROM_SLIDE_CLASS}, .${TO_SLIDE_CLASS}`),
      );
      forceMutation(() => {
        slides.forEach((slide) => {
          slide.style.height = 'auto';
        });
      }, slides);
      const height = Math.max(lockedHeightRef.current, ...slides.map((slide) => slide.offsetHeight));
      forceMutation(() => {
        slides.forEach((slide) => {
          slide.style.height = '';
        });
      }, slides);
      lockedHeightRef.current = height;

      return pinHeight(container, height);
    });
  });

  // The room of the dialog follows the window and the header, whose cross comes back once the lock lifts
  useEffect(() => {
    const dialogScroller = transitionRef.current?.parentElement;
    if (!isOpen || !dialogScroller) return undefined;

    // The reflow comes after the observer, when the sheet may have closed or left the page
    const observer = new ResizeObserver(() => {
      requestForcedReflow(() => {
        const container = transitionRef.current;
        if (!container || !lockedHeightRef.current) return undefined;

        const pin = pinHeight(container, lockedHeightRef.current);
        return () => {
          if (lockedHeightRef.current) pin();
        };
      });
    });
    observer.observe(dialogScroller);

    return () => observer.disconnect();
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) return;

    lockedHeightRef.current = 0;
    requestMutation(() => {
      if (transitionRef.current) transitionRef.current.style.minHeight = '';
    });
  }, [isOpen]);

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    submitReserveKeyPublication({ enclaveToken });
  });

  const handleShowInHistory = useLastCallback(() => {
    closeReserveKeyModal();
    openTransactionInfo({ txHash: publication!.txHash!, chain });
  });

  const handleCopyHash = useLastCallback(() => {
    showToast({ message: lang('Copied'), icon: 'icon-copy' });
    void copyTextToClipboard(publication!.bodyHash);
  });

  function renderFeeValue(isActive: boolean) {
    if (feeTerms) {
      return (
        <span className={styles.feeValue} data-testid={isActive ? getTestId('quantum_protection_fee') : undefined}>
          <Fee terms={feeTerms} token={nativeToken} precision="approximate" />
        </span>
      );
    }

    // A wallet short of funds can come without a fee, and no fee is on its way then
    if (estimate?.error) return <span className={styles.feeValue}>{MISSING_VALUE}</span>;

    return <Skeleton className={styles.feeSkeleton} />;
  }

  function renderFeeRow(isActive: boolean) {
    return (
      <div className={styles.feeRow}>
        {lang('Network Fee')}
        {renderFeeValue(isActive)}
      </div>
    );
  }

  function renderReadyCard(isActive: boolean) {
    // The next screen is rendered ahead, before the record has a transaction
    if (!publication?.txHash) return undefined;

    const { txHash, bodyHash, submittedAt: addedAt } = publication;
    const isTestnet = parseAccountId(flow!.accountId).network === 'testnet';
    const txUrl = getExplorerTransactionUrl(chain, { hash: txHash }, isTestnet, selectedExplorerId);
    const interactiveRowClassName = buildClassName(styles.row, styles.rowInteractive);

    return (
      <div className={styles.card}>
        {Boolean(addedAt) && (
          <div className={styles.row}>
            {lang('$qp_added')}
            <span className={styles.rowValue}>{formatShortDay(lang.code!, addedAt)}</span>
          </div>
        )}
        <button
          type="button"
          className={interactiveRowClassName}
          data-testid={isActive ? getTestId('quantum_protection_record_hash') : undefined}
          onClick={handleCopyHash}
        >
          {lang('$qp_record_hash')}
          <span className={styles.rowValue}>{shortenAddress(bodyHash, HASH_HEAD_LENGTH, HASH_TAIL_LENGTH)}</span>
          <span className={styles.rowAction}>{lang('Copy')}</span>
        </button>
        <button type="button" className={interactiveRowClassName} onClick={handleShowInHistory}>
          {lang('$qp_history')}
          <i className={buildClassName(styles.rowIcon, styles.rowChevron, 'icon-chevron-right')} aria-hidden />
        </button>
        <a className={interactiveRowClassName} href={txUrl} target="_blank" rel="noopener noreferrer">
          {lang('View on Explorer')}
          <i className={buildClassName(styles.rowIcon, 'icon-external')} aria-hidden />
        </a>
      </div>
    );
  }

  function renderSteps() {
    // A refusal lets the sending go, and the list leaves the screen as it stood
    const isStepSent = isSent && screen !== Screen.Failed;
    const areKeysCreated = Boolean(flow?.hasCreatedKeys || submittedAt) || isStepSent;
    // A confirmed record finishes the list while it is still on the screen
    const steps: [string, ProgressStepState][] = [
      [areKeysCreated ? '$qp_step_keys' : '$qp_step_keys_creating', areKeysCreated ? 'done' : 'current'],
      [
        isStepSent ? '$qp_step_sent' : '$qp_step_sending',
        isStepSent ? 'done' : areKeysCreated ? 'current' : 'future',
      ],
      ['$qp_step_confirming', isReady ? 'done' : isStepSent ? 'current' : 'future'],
      ['$qp_ready_title', isReady ? 'done' : 'future'],
    ];

    return (
      <ol className={buildClassName(styles.card, styles.steps)}>
        {steps.map(([key, state], index) => (
          // The title of a step changes as it finishes, and the step itself stays to play the change out
          <ProgressStep key={index} state={state} title={lang(key)} isLoading />
        ))}
      </ol>
    );
  }

  function renderFacts(isActive: boolean) {
    return (
      <div className={styles.card}>
        <ul className={styles.facts}>
          {FACTS.map(([key, path]) => (
            <li key={key} className={styles.fact}>
              <svg className={styles.factIcon} viewBox="0 0 24 24" aria-hidden>
                <path d={path} />
              </svg>
              {lang(key)}
            </li>
          ))}
        </ul>
        {renderFeeRow(isActive)}
      </div>
    );
  }

  // A wallet that cannot start reads why on the button itself, as the swap form does
  function renderActionText(currentKey: Screen) {
    if (estimate?.error === ApiTransactionDraftError.InsufficientBalance) return lang('Insufficient Balance');
    if (estimate?.error) return lang(errorCodeToMessage(estimate.error));

    return lang(currentKey === Screen.Failed ? 'Try Again' : 'Prepare Wallet');
  }

  function renderAction(currentKey: Screen, isActive: boolean) {
    const className = buildClassName(modalStyles.buttonFullWidth, styles.action);
    const testId = isActive ? getTestId('quantum_protection_continue') : undefined;

    if (currentKey === Screen.Failed && isUnsupported) {
      return (
        <Button isPrimary className={className} testId={testId} onClick={closeReserveKeyModal}>
          {lang('Close')}
        </Button>
      );
    }

    switch (currentKey) {
      // The sending screen is left with the cross of the header
      case Screen.Sending:
        return undefined;

      case Screen.Ready:
        return isFreshOutcome && (
          <Button
            isPrimary
            className={className}
            testId={isActive ? getTestId('quantum_protection_done') : undefined}
            onClick={closeReserveKeyModal}
          >
            {lang('Done')}
          </Button>
        );

      default:
        return (
          <Button
            isPrimary
            className={className}
            testId={testId}
            isDisabled={Boolean(estimate?.error)}
            isLoading={isStartRequested}
            onClick={handleStart}
          >
            {renderActionText(currentKey)}
          </Button>
        );
    }
  }

  function renderStatus(currentKey: Screen, isActive: boolean, isDelayedStage?: boolean) {
    const isReadyScreen = currentKey === Screen.Ready;
    const isFailedScreen = currentKey === Screen.Failed;
    const isSendingScreen = currentKey === Screen.Sending;
    const titleKey = isReadyScreen ? '$qp_ready_title'
      : isFailedScreen ? '$qp_failed_title'
        : isSendingScreen ? (isDelayedStage ? '$qp_slow_title' : '$qp_adding')
          : '$qp_not_ready_title';
    const leadKey = isReadyScreen ? '$qp_ready_nothing'
      : isFailedScreen ? (isUnsupported ? RESERVE_KEY_UNSUPPORTED_VERSION : '$qp_failed_text')
        : isSendingScreen ? (isDelayedStage ? '$qp_slow_text' : '$qp_fact_same')
          : '$qp_lead';
    // The orb and its badge turn to the outcome at once, and the texts follow them
    const orbScreen = currentKey === Screen.Intro ? currentKey : outcomeScreen ?? currentKey;
    const isFailedOrb = orbScreen === Screen.Failed;
    const hasBadge = orbScreen === Screen.Ready || isFailedOrb;
    const orbMood = orbScreen === Screen.Ready ? 'ready' : isFailedOrb ? 'failed'
      : orbScreen === Screen.Sending ? 'busy' : 'calm';
    const isStageSlide = currentKey !== Screen.Intro;
    const isLeaving = isStageSlide && stageChange.isLeaving;
    const hasEntered = isStageSlide && stageChange.hasEntered;
    const leaveClassName = isLeaving && (
      stage === Screen.Ready ? styles.leavingAfterSteps : styles.leaving
    );
    // The slow notice changes only the texts, and the list of steps stays under them
    const isScreenLeaving = isLeaving && getStageScreen(stage) !== currentKey;
    const hasScreenEntered = hasEntered && getStageScreen(stageChange.exited) !== currentKey;

    return (
      <div className={buildClassName(modalStyles.transitionContent, styles.content)}>
        <div className={styles.hero}>
          <QuantumOrb mood={orbMood} hasBadge={hasBadge} />
          {hasBadge && (
            <i
              className={buildClassName(
                styles.heroBadge,
                (isLeaving || hasEntered) && styles.heroBadgeFresh,
                isFailedOrb && styles.heroBadgeFailed,
                isFailedOrb ? 'icon-exclamation-mark' : 'icon-check',
              )}
              aria-hidden
            />
          )}
        </div>
        <div
          key={titleKey}
          className={buildClassName(styles.texts, leaveClassName, hasEntered && styles.entered)}
        >
          <h3
            className={styles.heading}
            role={currentKey !== Screen.Intro ? 'status' : undefined}
            data-testid={isActive ? getTestId('quantum_protection_title') : undefined}
          >
            {lang(titleKey)}
          </h3>
          <p className={styles.lead}>{lang(leadKey)}</p>
        </div>
        <div
          key={currentKey}
          ref={isStageSlide ? bodyRef : undefined}
          className={buildClassName(
            styles.body, isScreenLeaving && leaveClassName, hasScreenEntered && styles.entered,
          )}
        >
          {isReadyScreen ? renderReadyCard(isActive)
            : isSendingScreen ? renderSteps()
              : isFailedScreen ? !isUnsupported && (
                <div className={styles.card}>
                  <div className={styles.row}>
                    {lang('$qp_reason')}
                    <span
                      role="alert"
                      className={styles.rowReason}
                      data-testid={isActive ? getTestId('quantum_protection_reason') : undefined}
                    >
                      {flow?.error && lang(flow.error)}
                    </span>
                  </div>
                  {renderFeeRow(isActive)}
                </div>
              ) : renderFacts(isActive)}
          {!isSendingScreen && <ReserveKeyArticleLink className={styles.articleLink} />}
          {renderAction(currentKey, isActive)}
        </div>
      </div>
    );
  }

  function renderPasswordForm(isActive: boolean) {
    return (
      <PasswordForm
        containerClassName={styles.passwordContent}
        isActive={isActive}
        noAutoConfirm
        // Deriving the record reads the phrase once, and signing its transfer reads it again
        extraAuthUsages={1}
        operationTitle="Prepare Wallet"
        submitLabel={lang('Confirm')}
        onAuthorize={handleAuthorize}
        onUpdate={clearReserveKeyPublicationError}
        onCancel={closeReserveKeyModal}
      >
        <AnimatedIconWithPreview
          tgsUrl={ANIMATED_STICKERS_PATHS.holdTon}
          previewUrl={ANIMATED_STICKERS_PATHS.holdTonPreview}
          play={isActive}
          size={PASSWORD_STICKER_SIZE}
          nonInteractive
          noLoop={false}
          className={styles.passwordSticker}
        />
        {feeTerms && (
          <div className={styles.passwordLead}>
            {lang('$fee_value_with_colon', {
              fee: <Fee terms={feeTerms} token={nativeToken} precision="approximate" />,
            })}
          </div>
        )}
      </PasswordForm>
    );
  }

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: Screen) {
    switch (currentKey) {
      case Screen.Password:
        return renderPasswordForm(isActive);

      case Screen.ConfirmMfa:
        return (
          <MfaConfirm isActive={isActive} mfaRequestHash={flow?.mfaRequestHash} onClose={closeReserveKeyModal} />
        );

      case Screen.Sending:
        return renderStatus(getStageScreen(shownStage) ?? currentKey, isActive, shownStage === 'delayed');

      case Screen.Ready:
      case Screen.Failed:
        return undefined;

      default:
        return renderStatus(currentKey, isActive);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      title={lang('Quantum Readiness')}
      titleClassName={styles.title}
      headerClassName={buildClassName(
        styles.header, isScrolled && styles.headerScrolled, screen !== Screen.Password && styles.headerOpen,
      )}
      contentClassName={styles.modalContent}
      hasCloseButton
      closeButtonTestId={getTestId('nav_close')}
      noClose={isLocked}
      onClose={closeReserveKeyModal}
    >
      <Transition
        ref={transitionRef}
        name={resolveSlideTransitionName()}
        className={buildClassName(modalStyles.transition, styles.transition, 'custom-scroll')}
        slideClassName={buildClassName(modalStyles.transitionSlide, styles.slide)}
        activeKey={renderingKey}
        nextKey={nextKey}
        onScroll={handleScroll}
        onStart={handleTransitionStart}
      >
        {renderContent}
      </Transition>
    </Modal>
  );
}

// A height above the room of the dialog would leave the slides unable to shrink and move the scrolling to the dialog,
// which neither the header nor the swipe to close watches, so the height stops at that room
function pinHeight(container: HTMLElement, height: number) {
  const dialogScroller = container.parentElement!;
  forceMutation(() => {
    container.style.minHeight = `${height}px`;
  }, container);
  const pinnedHeight = height - Math.max(0, dialogScroller.scrollHeight - dialogScroller.clientHeight);

  return () => {
    container.style.minHeight = `${pinnedHeight}px`;
  };
}

export default memo(withGlobal((global): StateProps => {
  const flow = global.currentReserveKeyPublication;
  const isOpen = Boolean(flow) && flow.accountId === global.currentAccountId;
  const chain = getReserveKeyChain();

  return {
    flow: isOpen ? flow : undefined,
    publication: selectReserveKeyPublication(global),
    nativeBalance: isOpen ? selectCurrentAccountTokenBalance(global, getNativeToken(chain).tokenId) : undefined,
    selectedExplorerId: global.settings.selectedExplorerIds?.[chain],
    animationLevel: global.settings.animationLevel,
  };
})(ReserveKeyModal));

function getStageScreen(stage?: Stage) {
  return stage === 'delayed' ? Screen.Sending : stage;
}
