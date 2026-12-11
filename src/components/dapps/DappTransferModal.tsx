import React, {
  memo, useEffect, useMemo, useRef,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiToken } from '../../api/types';
import type { GlobalState } from '../../global/types';
import { TransferState } from '../../global/types';

import { getDoesUsePinPad } from '../../util/biometrics';
import buildClassName from '../../util/buildClassName';
import resolveSlideTransitionName from '../../util/resolveSlideTransitionName';
import { getDappTransferAssets } from '../common/helpers/confirmationHeader';
import buildDappTransferSuccessToast from './helpers/buildDappTransferSuccessToast';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useModalTransitionKeys from '../../hooks/useModalTransitionKeys';
import useSuccessToastCompletion from '../successToast/hooks/useSuccessToastCompletion';

import ConfirmationHeader from '../common/ConfirmationHeader';
import LedgerConfirmOperation from '../ledger/LedgerConfirmOperation';
import LedgerConnect from '../ledger/LedgerConnect';
import Modal from '../ui/Modal';
import ModalHeader from '../ui/ModalHeader';
import PasswordForm from '../ui/PasswordForm';
import Transition from '../ui/Transition';
import DappMfaConfirm from './DappMfaConfirm';
import DappTransaction from './DappTransaction';
import DappTransferInitial from './DappTransferInitial';

import modalStyles from '../ui/Modal.module.scss';
import styles from './Dapp.module.scss';

interface StateProps {
  currentDappTransfer: GlobalState['currentDappTransfer'];
  tokensByTokenId: Record<string, ApiToken>;
  isMediaViewerOpen?: boolean;
  isAppLocked?: boolean;
  isSensitiveDataHidden?: true;
}

function DappTransferModal({
  currentDappTransfer: {
    isLoading,
    viewTransactionOnIdx,
    state,
    promiseId,
    transactions,
    dapp,
    shouldHideTransfers,
    error,
  },
  tokensByTokenId,
  isMediaViewerOpen,
  isAppLocked,
  isSensitiveDataHidden,
}: StateProps) {
  const {
    setDappTransferScreen,
    clearDappTransferError,
    submitDappTransfer,
    closeDappTransfer,
    cancelDappTransfer,
  } = getActions();

  const lang = useLang();

  const isOpen = state !== TransferState.None;

  // The close animation can end after a newer request opened, so it cancels the request this modal showed when the
  // close began, snapshotted at that moment
  const shownPromiseIdRef = useRef<string>();
  const closingPromiseIdRef = useRef<string>();
  useEffect(() => {
    if (isOpen) {
      shownPromiseIdRef.current = promiseId;
    } else {
      closingPromiseIdRef.current = shownPromiseIdRef.current;
    }
  }, [isOpen, promiseId]);

  const confirmationAssets = useMemo(
    () => getDappTransferAssets(transactions ?? [], shouldHideTransfers, tokensByTokenId),
    [shouldHideTransfers, tokensByTokenId, transactions],
  );

  const getSuccessToast = useLastCallback(() => buildDappTransferSuccessToast(lang, {
    assets: confirmationAssets,
    dappName: dapp!.name,
    dappIconUrl: dapp!.iconUrl,
    isSensitiveDataHidden,
  }));
  const shownState = useSuccessToastCompletion(
    state, state === TransferState.Complete, getSuccessToast, closeDappTransfer,
  );
  const { renderingKey, nextKey, updateNextKey } = useModalTransitionKeys(shownState, isOpen);

  const handleBackClick = useLastCallback(() => {
    if (state === TransferState.Confirm || state === TransferState.Password) {
      setDappTransferScreen({ state: TransferState.Initial });
    }
  });

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    submitDappTransfer({ enclaveToken });
  });

  const handleLedgerConnect = useLastCallback(() => {
    submitDappTransfer();
  });

  const handleResetTransfer = useLastCallback(() => {
    cancelDappTransfer({ promiseId: closingPromiseIdRef.current });
    updateNextKey();
  });

  function renderPassword(isActive: boolean) {
    return (
      <>
        {!getDoesUsePinPad() && (
          <ModalHeader title={lang('Confirm')} onClose={closeDappTransfer} />
        )}
        <PasswordForm
          isActive={isActive}
          isLoading={isLoading}
          operationTitle="Confirm"
          error={error}
          submitLabel={lang('Confirm')}
          cancelLabel={lang('Back')}
          noAutoConfirm
          onAuthorize={handleAuthorize}
          onCancel={handleBackClick}
          onUpdate={clearDappTransferError}
        >
          <ConfirmationHeader
            assets={confirmationAssets}
            title={confirmationAssets.length ? undefined : lang('Unknown Transfer')}
            countLangKey="$many_transactions"
            subtitlePrefix={(transactions?.length ?? 0) > 1 ? lang('to') : undefined}
            dapp={dapp}
          />
        </PasswordForm>
      </>
    );
  }

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: TransferState) {
    switch (currentKey) {
      case TransferState.Initial:
        return <DappTransferInitial isActive={isActive} onClose={closeDappTransfer} />;

      case TransferState.Confirm:
        return (
          <DappTransaction
            transaction={viewTransactionOnIdx !== undefined ? transactions?.[viewTransactionOnIdx] : undefined}
            tokensByTokenId={tokensByTokenId}
            isActive={isActive}
            onBack={handleBackClick}
            onClose={closeDappTransfer}
          />
        );

      case TransferState.Password:
        return renderPassword(isActive);

      case TransferState.ConnectHardware:
        return (
          <LedgerConnect
            isActive={isActive}
            onConnected={handleLedgerConnect}
            onClose={closeDappTransfer}
          />
        );

      case TransferState.ConfirmHardware:
        return (
          <LedgerConfirmOperation
            text={lang('Please confirm transfer on your Ledger')}
            error={error}
            onTryAgain={handleLedgerConnect}
            onClose={closeDappTransfer}
          />
        );

      case TransferState.ConfirmMfa:
        return (
          <DappMfaConfirm
            isActive={isActive}
            onClose={closeDappTransfer}
          />
        );
    }
  }

  return (
    <Modal
      hasCloseButton
      isOpen={isOpen && !isMediaViewerOpen}
      isKeyboardDisabled={isAppLocked}
      noBackdropClose
      dialogClassName={styles.modalDialog}
      onClose={closeDappTransfer}
      onCloseAnimationEnd={handleResetTransfer}
    >
      <Transition
        name={resolveSlideTransitionName()}
        className={buildClassName(modalStyles.transition, modalStyles.transition_stableScroll, 'custom-scroll')}
        slideClassName={modalStyles.transitionSlide}
        activeKey={renderingKey}
        nextKey={nextKey}
        onStop={updateNextKey}
      >
        {renderContent}
      </Transition>
    </Modal>
  );
}

export default memo(withGlobal((global): StateProps => {
  return {
    currentDappTransfer: global.currentDappTransfer,
    tokensByTokenId: global.tokenInfo.byTokenId,
    isMediaViewerOpen: Boolean(global.mediaViewer.mediaId),
    isAppLocked: global.isAppLockActive,
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
  };
})(DappTransferModal));
