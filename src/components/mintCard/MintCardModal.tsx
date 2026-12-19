import React, { memo } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiCardsInfo, ApiMwCardType, ApiTokenWithPrice } from '../../api/types';
import { MintCardState } from '../../global/types';

import { selectCurrentAccountState, selectToken } from '../../global/selectors';
import { getDoesUsePinPad } from '../../util/biometrics';
import buildClassName from '../../util/buildClassName';
import { toDecimal } from '../../util/decimals';
import { formatCurrency } from '../../util/formatNumber';
import resolveSlideTransitionName from '../../util/resolveSlideTransitionName';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useModalTransitionKeys from '../../hooks/useModalTransitionKeys';

import TransactionBanner from '../common/TransactionBanner';
import LedgerConfirmOperation from '../ledger/LedgerConfirmOperation';
import LedgerConnect from '../ledger/LedgerConnect';
import Modal from '../ui/Modal';
import ModalHeader from '../ui/ModalHeader';
import PasswordForm from '../ui/PasswordForm';
import Transition from '../ui/Transition';
import CardRoster, { MAP_CARD_TYPE_TO_NAME } from './CardRoster';

import styles from './MintCardModal.module.scss';

interface StateProps {
  isOpen: boolean;
  cardsInfo?: ApiCardsInfo;
  isLoading?: boolean;
  state?: MintCardState;
  error?: string;
  selectedCardType?: ApiMwCardType;
  paymentToken?: ApiTokenWithPrice;
  paymentAmount?: bigint;
}

function MintCardModal({
  isOpen,
  cardsInfo,
  isLoading,
  state,
  error,
  selectedCardType,
  paymentToken,
  paymentAmount,
}: StateProps) {
  const { closeMintCardModal, cancelMintCardConfirmation, clearMintCardError, submitMintCard } = getActions();

  const lang = useLang();
  const { renderingKey, nextKey } = useModalTransitionKeys(state ?? 0, isOpen);

  const selectedCardName = selectedCardType ? lang(MAP_CARD_TYPE_TO_NAME[selectedCardType]) : '';
  // The exact amount the transfer sends, in every fraction digit the token has
  const paymentText = paymentToken && paymentAmount !== undefined
    ? formatCurrency(toDecimal(paymentAmount, paymentToken.decimals), paymentToken.symbol, paymentToken.decimals)
    : undefined;

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    submitMintCard({ enclaveToken });
  });

  const handleHardwareSubmit = useLastCallback(() => {
    submitMintCard();
  });

  function renderPasswordForm(isActive: boolean) {
    return (
      <>
        <ModalHeader
          title={!getDoesUsePinPad() ? lang('Confirm Upgrading') : undefined}
          onClose={getDoesUsePinPad() && !isLoading ? cancelMintCardConfirmation : undefined}
          onBackButtonClick={!getDoesUsePinPad() && !isLoading ? cancelMintCardConfirmation : undefined}
        />
        <PasswordForm
          isActive={isActive}
          error={error}
          isLoading={isLoading}
          submitLabel={lang('Confirm')}
          cancelLabel={lang('Cancel')}
          onAuthorize={handleAuthorize}
          onCancel={cancelMintCardConfirmation}
          onUpdate={clearMintCardError}
          operationType="mintCard"
        >
          <TransactionBanner
            tokenIn={paymentToken}
            text={paymentText}
            className={styles.mintCardBanner}
            textClassName={styles.mintCardBannerText}
            secondText={selectedCardName}
          />
        </PasswordForm>
      </>
    );
  }

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: MintCardState) {
    switch (currentKey) {
      case MintCardState.Initial:
        return (<CardRoster cardsInfo={cardsInfo} />);

      case MintCardState.Password:
        return renderPasswordForm(isActive);

      case MintCardState.ConnectHardware:
        return (
          <LedgerConnect
            isActive={isActive}
            onConnected={handleHardwareSubmit}
            onClose={closeMintCardModal}
          />
        );

      case MintCardState.ConfirmHardware:
        return (
          <LedgerConfirmOperation
            text={lang('Please confirm transfer on your Ledger')}
            error={error}
            onClose={closeMintCardModal}
            onTryAgain={handleHardwareSubmit}
          />
        );
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      dialogClassName={styles.dialog}
      onClose={closeMintCardModal}
    >
      <Transition
        activeKey={renderingKey}
        nextKey={nextKey}
        name={resolveSlideTransitionName()}
        className={buildClassName(styles.transition, 'custom-scroll')}
        slideClassName={styles.transitionSlide}
      >
        {renderContent}
      </Transition>
    </Modal>
  );
}

export default memo(withGlobal((global): StateProps => {
  const { currentMintCard } = global;
  const { config } = selectCurrentAccountState(global) || {};
  const { cardsInfo } = config || {};
  const payment = currentMintCard?.payment;

  return {
    isOpen: currentMintCard?.state !== undefined,
    cardsInfo,
    isLoading: currentMintCard?.isLoading,
    state: currentMintCard?.state,
    error: currentMintCard?.error,
    selectedCardType: currentMintCard?.type,
    paymentToken: payment && selectToken(global, payment.tokenId),
    paymentAmount: payment?.amount,
  };
})(MintCardModal));
