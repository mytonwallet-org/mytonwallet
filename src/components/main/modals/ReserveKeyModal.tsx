import React, { memo, useEffect, useRef, useState } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { GlobalState, ReserveKeyPublication } from '../../../global/types';
import type { ProgressStepState } from '../../common/ProgressStep';
import { ApiTransactionDraftError } from '../../../api/types';
import { ReserveKeyPublicationState } from '../../../global/types';

import { requestForcedReflow, requestMutation } from '../../../lib/fasterdom/fasterdom';
import { errorCodeToMessage } from '../../../global/helpers/errors';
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
import resolveSlideTransitionName from '../../../util/resolveSlideTransitionName';
import { shortenAddress } from '../../../util/shortenAddress';
import { getNativeToken } from '../../../util/tokens';
import { getExplorerTransactionUrl } from '../../../util/url';
import { ANIMATED_STICKERS_PATHS } from '../../ui/helpers/animatedAssets';

import useCurrentOrPrev from '../../../hooks/useCurrentOrPrev';
import useInterval from '../../../hooks/useInterval';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useModalTransitionKeys from '../../../hooks/useModalTransitionKeys';
import useScrolledState from '../../../hooks/useScrolledState';
import useTimeout from '../../../hooks/useTimeout';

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
}

enum Screen {
  Intro,
  Password,
  Sending,
  ConfirmMfa,
  Ready,
  Failed,
}

const HASH_HEAD_LENGTH = 6;
const HASH_TAIL_LENGTH = 5;
const SLOW_CONFIRMATION_DELAY = 15 * SECOND;
const MFA_STATUS_POLL_DELAY = SECOND;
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
  flow: currentFlow, publication, nativeBalance, selectedExplorerId,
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

  const chain = getReserveKeyChain();
  const nativeToken = getNativeToken(chain);
  const estimate = flow?.estimate;
  const feeTerms = estimate?.explainedFee?.realFee?.terms;
  const isReady = Boolean(publication?.txHash);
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
  // The orb plays the passage from sending to its outcome, so these screens share one slide and one orb
  const slideKey = screen === Screen.Ready || screen === Screen.Failed ? Screen.Sending : screen;
  const outcomeScreen = useCurrentOrPrev(slideKey === Screen.Sending ? screen : undefined, true);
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
      const slides = container.querySelectorAll<HTMLElement>(`.${FROM_SLIDE_CLASS}, .${TO_SLIDE_CLASS}`);
      slides.forEach((slide) => {
        slide.style.height = 'auto';
      });
      const height = Math.max(lockedHeightRef.current, ...Array.from(slides, (slide) => slide.offsetHeight));
      slides.forEach((slide) => {
        slide.style.height = '';
      });

      return () => {
        lockedHeightRef.current = height;
        container.style.minHeight = `${height}px`;
      };
    });
  });

  useEffect(() => {
    if (isOpen) return;

    lockedHeightRef.current = 0;
    requestMutation(() => {
      if (transitionRef.current) transitionRef.current.style.minHeight = '';
    });
  }, [isOpen]);

  // Esc, history back and a swipe close the sheet too, so they wait while it holds the user
  const handleClose = useLastCallback(() => {
    if (!isLocked) closeReserveKeyModal();
  });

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

  function renderFeeValue() {
    if (feeTerms) {
      return (
        <span className={styles.feeValue}>
          <Fee terms={feeTerms} token={nativeToken} precision="approximate" />
        </span>
      );
    }

    // A wallet short of funds can come without a fee, and no fee is on its way then
    if (estimate?.error) return <span className={styles.feeValue}>{MISSING_VALUE}</span>;

    return <Skeleton className={styles.feeSkeleton} />;
  }

  function renderFeeRow() {
    return (
      <div className={styles.feeRow}>
        {lang('Network Fee')}
        {renderFeeValue()}
      </div>
    );
  }

  function renderReadyCard() {
    // The next screen is rendered ahead, before the record has a transaction
    if (!publication?.txHash) return undefined;

    const { txHash, bodyHash, submittedAt: addedAt } = publication;
    const isTestnet = parseAccountId(flow!.accountId).network === 'testnet';
    const txUrl = getExplorerTransactionUrl(chain, { hash: txHash }, isTestnet, selectedExplorerId);

    return (
      <div className={styles.card}>
        {Boolean(addedAt) && (
          <div className={buildClassName(styles.row, styles.rowStatic)}>
            {lang('$qp_added')}
            <span className={styles.rowValue}>{formatShortDay(lang.code!, addedAt)}</span>
          </div>
        )}
        <button type="button" className={styles.row} onClick={handleCopyHash}>
          {lang('$qp_record_hash')}
          <span className={styles.rowValue}>{shortenAddress(bodyHash, HASH_HEAD_LENGTH, HASH_TAIL_LENGTH)}</span>
          <span className={styles.rowAction}>{lang('Copy')}</span>
        </button>
        <button type="button" className={styles.row} onClick={handleShowInHistory}>
          {lang('$qp_history')}
          <i className={buildClassName(styles.rowIcon, 'icon-chevron-right')} aria-hidden />
        </button>
        <a className={styles.row} href={txUrl} target="_blank" rel="noopener noreferrer">
          {lang('View on Explorer')}
          <i className={buildClassName(styles.rowIcon, 'icon-external')} aria-hidden />
        </a>
      </div>
    );
  }

  function renderSteps() {
    const areKeysCreated = Boolean(flow?.hasCreatedKeys || submittedAt) || isSent;
    const steps: [string, ProgressStepState][] = [
      [areKeysCreated ? '$qp_step_keys' : '$qp_step_keys_creating', areKeysCreated ? 'done' : 'current'],
      [isSent ? '$qp_step_sent' : '$qp_step_sending', isSent ? 'done' : areKeysCreated ? 'current' : 'future'],
      ['$qp_step_confirming', isSent ? 'current' : 'future'],
      ['$qp_ready_title', 'future'],
    ];

    return (
      <ol className={buildClassName(styles.card, styles.steps)}>
        {steps.map(([key, state]) => (
          <ProgressStep key={key} state={state} title={lang(key)} isLoading />
        ))}
      </ol>
    );
  }

  function renderFacts() {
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
        {renderFeeRow()}
      </div>
    );
  }

  // A wallet that cannot start reads why on the button itself, as the swap form does
  function renderActionText(currentKey: Screen) {
    if (estimate?.error === ApiTransactionDraftError.InsufficientBalance) return lang('Insufficient Balance');
    if (estimate?.error) return lang(errorCodeToMessage(estimate.error));

    return lang(currentKey === Screen.Failed ? 'Try Again' : 'Prepare Wallet');
  }

  function renderAction(currentKey: Screen) {
    const className = buildClassName(modalStyles.buttonFullWidth, styles.action);

    switch (currentKey) {
      // The sending and the ready screens are left with the cross of the header
      case Screen.Sending:
      case Screen.Ready:
        return undefined;

      default:
        return (
          <Button
            isPrimary
            className={className}
            isDisabled={Boolean(estimate?.error)}
            isLoading={isStartRequested}
            onClick={handleStart}
          >
            {renderActionText(currentKey)}
          </Button>
        );
    }
  }

  function renderStatus(currentKey: Screen) {
    const isReadyScreen = currentKey === Screen.Ready;
    const isFailedScreen = currentKey === Screen.Failed;
    const isSendingScreen = currentKey === Screen.Sending;
    const titleKey = isReadyScreen ? '$qp_ready_title'
      : isFailedScreen ? '$qp_failed_title'
        : isSendingScreen ? (isDelayed ? '$qp_slow_title' : '$qp_adding')
          : '$qp_not_ready_title';
    const leadKey = isReadyScreen ? '$qp_ready_nothing'
      : isFailedScreen ? '$qp_failed_text'
        : isSendingScreen ? (isDelayed ? '$qp_slow_text' : '$qp_fact_same')
          : '$qp_lead';
    const hasBadge = isReadyScreen || isFailedScreen;
    const orbMood = isReadyScreen ? 'ready' : isFailedScreen ? 'failed' : isSendingScreen ? 'busy' : 'calm';

    return (
      <div className={buildClassName(modalStyles.transitionContent, styles.content)}>
        <div className={styles.hero}>
          <QuantumOrb mood={orbMood} hasBadge={hasBadge} />
          {hasBadge && (
            <i
              className={buildClassName(
                styles.heroBadge,
                isFailedScreen && styles.heroBadgeFailed,
                isFailedScreen ? 'icon-exclamation-mark' : 'icon-check',
              )}
              aria-hidden
            />
          )}
        </div>
        {/* A new outcome replaces the texts under the orb in place, so they fade in */}
        <div key={currentKey} className={buildClassName(styles.body, hasBadge && styles.bodyFresh)}>
          <h3 className={styles.heading} role={currentKey !== Screen.Intro ? 'status' : undefined}>
            {lang(titleKey)}
          </h3>
          <p className={styles.lead}>{lang(leadKey)}</p>
          {isReadyScreen ? renderReadyCard()
            : isSendingScreen ? renderSteps()
              : isFailedScreen ? (
                <div className={styles.card}>
                  <div className={styles.row}>
                    {lang('$qp_reason')}
                    <span role="alert" className={styles.rowReason}>{flow?.error && lang(flow.error)}</span>
                  </div>
                  {renderFeeRow()}
                </div>
              ) : renderFacts()}
          {!isSendingScreen && <ReserveKeyArticleLink className={styles.articleLink} />}
          {renderAction(currentKey)}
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
        return renderStatus(outcomeScreen ?? currentKey);

      case Screen.Ready:
      case Screen.Failed:
        return undefined;

      default:
        return renderStatus(currentKey);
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
      hasCloseButton={!isLocked}
      noBackdropClose={isLocked}
      onClose={handleClose}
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

export default memo(withGlobal((global): StateProps => {
  const flow = global.currentReserveKeyPublication;
  const isOpen = Boolean(flow) && flow.accountId === global.currentAccountId;
  const chain = getReserveKeyChain();

  return {
    flow: isOpen ? flow : undefined,
    publication: selectReserveKeyPublication(global),
    nativeBalance: isOpen ? selectCurrentAccountTokenBalance(global, getNativeToken(chain).tokenId) : undefined,
    selectedExplorerId: global.settings.selectedExplorerIds?.[chain],
  };
})(ReserveKeyModal));
