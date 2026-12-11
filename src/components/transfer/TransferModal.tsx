import React, {
  memo, useEffect, useMemo,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { Account, GlobalState, SavedAddress, UserToken } from '../../global/types';
import { TransferState } from '../../global/types';

import { BURN_ADDRESS, NFT_BATCH_SIZE } from '../../config';
import {
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectCurrentAccountTokens,
  selectNetworkAccounts,
} from '../../global/selectors';
import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import { getDoesUsePinPad } from '../../util/biometrics';
import buildClassName from '../../util/buildClassName';
import captureKeyboardListeners from '../../util/captureKeyboardListeners';
import { getChainConfig } from '../../util/chain';
import { toDecimal } from '../../util/decimals';
import { formatCurrency } from '../../util/formatNumber';
import { getIsViewAccountDisabled } from '../../util/isViewAccount';
import resolveSlideTransitionName from '../../util/resolveSlideTransitionName';
import { shortenAddress } from '../../util/shortenAddress';
import { getChainByTokenId } from '../../util/tokens';
import { getTransferRecipient } from '../common/helpers/confirmationHeader';
import buildTransferSuccessToast from './helpers/buildTransferSuccessToast';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useModalTransitionKeys from '../../hooks/useModalTransitionKeys';
import usePrevious from '../../hooks/usePrevious';
import useSuccessToastCompletion from '../successToast/hooks/useSuccessToastCompletion';

import AccountSwitcherSlide from '../common/AccountSwitcherSlide';
import TransactionBanner from '../common/TransactionBanner';
import LedgerConfirmOperation from '../ledger/LedgerConfirmOperation';
import LedgerConnect from '../ledger/LedgerConnect';
import Modal from '../ui/Modal';
import Transition from '../ui/Transition';
import TransferConfirm from './TransferConfirm';
import TransferConfirmationHeader from './TransferConfirmationHeader';
import TransferConfirmMfa from './TransferConfirmMfa';
import TransferInitial from './TransferInitial';
import TransferMultiNftProcess from './TransferMultiNftProcess';
import TransferPassword from './TransferPassword';

import modalStyles from '../ui/Modal.module.scss';
import styles from './Transfer.module.scss';

interface StateProps {
  currentTransfer: GlobalState['currentTransfer'];
  currentAccountId?: string;
  tokens?: UserToken[];
  accounts?: Record<string, Account>;
  savedAddresses?: SavedAddress[];
  isMediaViewerOpen?: boolean;
  isSensitiveDataHidden?: true;
}

function TransferModal({
  currentTransfer,
  currentAccountId,
  tokens,
  accounts,
  savedAddresses,
  isMediaViewerOpen,
  isSensitiveDataHidden,
}: StateProps) {
  const {
    state,
    toAddress,
    error,
    isLoading,
    txId,
    tokenId,
    nfts,
    sentNftsCount,
    diesel,
  } = currentTransfer;
  const {
    submitTransferConfirm,
    submitTransfer,
    setTransferScreen,
    cancelTransfer,
    switchTransferAccount,
  } = getActions();

  const lang = useLang();
  const isOpen = state !== TransferState.None;

  // The closed modal maps no tokens, while its last slide still shows the token through the closing animation
  const renderedTokens = useCurrentOrPrev(tokens, true);
  const selectedToken = useMemo(
    () => renderedTokens?.find((token) => token.tokenId === tokenId),
    [tokenId, renderedTokens],
  );
  const decimals = selectedToken?.decimals;
  const symbol = selectedToken?.symbol || '';
  const extraNftBatchCount = nfts?.length && !getChainConfig(nfts[0].chain).canSubmitMultipleNftTransactions
    ? Math.ceil(nfts.length / NFT_BATCH_SIZE) - 1
    : 0;
  const isPartialNftTransfer = Boolean(nfts?.length && sentNftsCount && sentNftsCount < nfts.length);
  // Closing the modal clears the transfer before the closing animation ends, while the last slide is still shown
  const renderedTransfer = useCurrentOrPrev(isOpen ? currentTransfer : undefined, true);
  const isBurning = renderedTransfer?.toAddress === BURN_ADDRESS || renderedTransfer?.isNftBurn;
  // After confirming the transaction, `toAddress` is set to empty string, so we need to use the previous value
  const renderedToAddress = usePrevious(toAddress || undefined, true);

  const handleClose = useLastCallback(() => {
    cancelTransfer({ shouldReset: true });
  });

  const getSuccessToast = useLastCallback(() => {
    const recipient = !isBurning && renderedToAddress ? getTransferRecipient({
      address: renderedToAddress,
      addressName: currentTransfer.toAddressName,
      chain: nfts?.length ? nfts[0].chain : getChainByTokenId(tokenId),
      currentAccountId: currentAccountId!,
      accounts,
      savedAddresses,
    }) : undefined;

    return buildTransferSuccessToast(lang, {
      token: selectedToken,
      amount: renderedTransfer?.amount,
      nfts,
      recipient: recipient && (recipient.type === 'wallet' ? recipient.name : recipient.text),
      isBurning,
      activityId: txId,
      isSensitiveDataHidden,
    });
  });

  const shownState = useSuccessToastCompletion(
    state, state === TransferState.Complete && !isPartialNftTransfer, getSuccessToast, handleClose,
  );
  const { renderingKey, nextKey, updateNextKey } = useModalTransitionKeys(shownState, isOpen);

  useEffect(() => (
    state === TransferState.Confirm
      ? captureKeyboardListeners({ onEnter: () => submitTransferConfirm() })
      : undefined
  ), [state, submitTransferConfirm]);

  const handleTransferSubmit = useLastCallback((enclaveToken: string) => {
    submitTransfer({ enclaveToken });
  });

  const handleBackClick = useLastCallback(() => {
    if (state === TransferState.Confirm) {
      setTransferScreen({ state: TransferState.Initial });
    }
    if (state === TransferState.Password) {
      setTransferScreen({ state: TransferState.Confirm });
    }
  });

  const handleLedgerConnect = useLastCallback(() => {
    submitTransfer();
  });

  const handleSelectAccount = useLastCallback((accountId: string) => {
    switchTransferAccount({ accountId });
  });

  const handleSelectAccountBack = useLastCallback(() => {
    setTransferScreen({ state: TransferState.Initial });
  });

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: TransferState) {
    switch (currentKey) {
      case TransferState.Initial:
        return (
          <TransferInitial key={currentAccountId} />
        );
      case TransferState.SelectAccount:
        return (
          <AccountSwitcherSlide
            isActive={isActive}
            getIsAccountDisabled={getIsViewAccountDisabled}
            onAccountSelect={handleSelectAccount}
            onBack={handleSelectAccountBack}
            onClose={handleClose}
          />
        );
      case TransferState.Confirm:
        return (
          <TransferConfirm
            isActive={isActive}
            token={selectedToken}
            savedAddresses={savedAddresses}
            onBack={handleBackClick}
            onClose={handleClose}
          />
        );
      case TransferState.Password:
        return (
          <TransferPassword
            isActive={isActive}
            isLoading={isLoading}
            isBurning={isBurning}
            error={error}
            extraAuthUsages={extraNftBatchCount}
            isGaslessWithStars={diesel?.status === 'stars-fee'}
            onAuthorize={handleTransferSubmit}
            onCancel={handleBackClick}
            onClose={handleClose}
          >
            <TransferConfirmationHeader
              transfer={renderedTransfer!}
              token={selectedToken}
              isBurning={isBurning}
            />
          </TransferPassword>
        );
      case TransferState.ConnectHardware:
        return (
          <LedgerConnect
            isActive={isActive}
            onConnected={handleLedgerConnect}
            onClose={handleClose}
          />
        );
      case TransferState.ConfirmHardware:
        return (
          <LedgerConfirmOperation
            text={lang('Please confirm transfer on your Ledger')}
            error={error}
            onClose={handleClose}
            onTryAgain={handleLedgerConnect}
          />
        );
      case TransferState.Complete:
        return (
          <TransferMultiNftProcess
            nfts={nfts!}
            sentNftsCount={sentNftsCount}
            onClose={handleClose}
          />
        );
      case TransferState.ConfirmMfa: {
        const { amount: mfaAmount, nfts: mfaNfts, toAddress: mfaToAddress } = renderedTransfer!;

        return (
          <TransferConfirmMfa
            isActive={isActive}
            onClose={handleClose}
          >
            <TransactionBanner
              tokenIn={selectedToken}
              imageUrl={mfaNfts?.[0]?.thumbnail}
              withNftPlaceholder={Boolean(mfaNfts?.length)}
              withChainIcon
              text={mfaNfts?.length
                ? (mfaNfts.length > 1 ? lang('%amount% NFTs', mfaNfts.length, 'i') : mfaNfts[0]?.name || 'NFT')
                : formatCurrency(
                  toDecimal(mfaAmount!, decimals),
                  symbol,
                  getAssetAmountFractionDigits(selectedToken ?? {}, toDecimal(mfaAmount!, decimals)),
                )}
              className={!getDoesUsePinPad() ? styles.transactionBanner : undefined}
              secondText={shortenAddress(mfaToAddress!)}
            />
          </TransferConfirmMfa>
        );
      }
    }
  }

  return (
    <Modal
      isOpen={isOpen && !isMediaViewerOpen}
      dialogClassName={styles.modalDialog}
      onClose={handleClose}
      onCloseAnimationEnd={updateNextKey}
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
  const accountState = selectCurrentAccountState(global);
  const isOpen = global.currentTransfer.state !== TransferState.None;

  return {
    currentTransfer: global.currentTransfer,
    currentAccountId: selectCurrentAccountId(global),
    // The token list changes with every price tick, and the closed modal has no token to show
    tokens: isOpen ? selectCurrentAccountTokens(global) : undefined,
    accounts: selectNetworkAccounts(global),
    savedAddresses: accountState?.savedAddresses,
    isMediaViewerOpen: Boolean(global.mediaViewer.mediaId),
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
  };
})(TransferModal));
