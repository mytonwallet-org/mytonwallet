import React, { memo, useMemo, useState } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiStakingState, ApiTokenWithPrice } from '../../api/types';
import type { GlobalState } from '../../global/types';
import type { ConfirmationAsset } from '../common/helpers/confirmationHeader';
import { StakingState } from '../../global/types';

import {
  selectAccountStakingState,
  selectCurrentAccount,
  selectCurrentAccountId,
  selectHasMultipleAccounts,
} from '../../global/selectors';
import { getDoesUsePinPad } from '../../util/biometrics';
import buildClassName from '../../util/buildClassName';
import getTestId from '../../util/getTestId';
import { getIsViewAccountDisabled } from '../../util/isViewAccount';
import resolveSlideTransitionName from '../../util/resolveSlideTransitionName';
import { getNativeToken } from '../../util/tokens';
import { SEC } from '../../api/constants';
import buildStakingSuccessToast from './helpers/buildStakingSuccessToast';

import useInterval from '../../hooks/useInterval';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useModalTransitionKeys from '../../hooks/useModalTransitionKeys';
import useSuccessToastCompletion from '../successToast/hooks/useSuccessToastCompletion';

import AccountSwitcherPill from '../common/AccountSwitcherPill';
import AccountSwitcherSlide from '../common/AccountSwitcherSlide';
import ConfirmationHeader from '../common/ConfirmationHeader';
import MfaConfirm from '../common/MfaConfirm';
import LedgerConfirmOperation from '../ledger/LedgerConfirmOperation';
import LedgerConnect from '../ledger/LedgerConnect';
import Modal from '../ui/Modal';
import ModalHeader from '../ui/ModalHeader';
import PasswordForm from '../ui/PasswordForm';
import Transition from '../ui/Transition';
import StakingInitial from './StakingInitial';

import modalStyles from '../ui/Modal.module.scss';
import styles from './Staking.module.scss';

type StateProps = GlobalState['currentStaking'] & {
  stakingState?: ApiStakingState;
  tokenByTokenId?: Record<string, ApiTokenWithPrice>;
  accountId?: string;
  accountTitle?: string;
  hasMultipleAccounts?: boolean;
  isSensitiveDataHidden?: true;
};

const IS_OPEN_STATES = new Set([
  StakingState.StakeInitial,
  StakingState.StakePassword,
  StakingState.StakeConnectHardware,
  StakingState.StakeConfirmHardware,
  StakingState.StakeConfirmMfa,
  StakingState.StakeComplete,
  StakingState.StakeSelectAccount,
  StakingState.ForeignUnstakePassword,
  StakingState.ForeignUnstakeConnectHardware,
  StakingState.ForeignUnstakeConfirmHardware,
  StakingState.ForeignUnstakeConfirmMfa,
]);

const MFA_STATES = new Set([StakingState.StakeConfirmMfa, StakingState.ForeignUnstakeConfirmMfa]);

function StakeModal({
  state,
  stakingState,
  isLoading,
  amount,
  error,
  tokenByTokenId,
  mfaRequestHash,
  foreignUnstake,
  accountId,
  accountTitle,
  hasMultipleAccounts,
  isSensitiveDataHidden,
}: StateProps) {
  const {
    setStakingScreen,
    cancelStaking,
    clearStakingError,
    submitStaking,
    updateStakingMfaRequestStatus,
    switchStakingAccount,
    cancelForeignUnstake,
    submitForeignUnstake,
  } = getActions();

  const { tokenId } = stakingState ?? {};

  const token = tokenId && tokenByTokenId ? tokenByTokenId[tokenId] : undefined;
  const foreignUnstakeToken = foreignUnstake && tokenByTokenId?.[getNativeToken(foreignUnstake.chain).tokenId];

  const lang = useLang();
  const isOpen = IS_OPEN_STATES.has(state);
  const [renderedStakingAmount, setRenderedStakingAmount] = useState(amount);

  const stakeAssets = useMemo((): ConfirmationAsset[] | undefined => (
    token && amount ? [{ type: 'token', token, amount }] : undefined
  ), [amount, token]);
  const foreignUnstakeAmount = foreignUnstake?.draft?.amountNative;
  const foreignUnstakeAssets = useMemo((): ConfirmationAsset[] | undefined => (
    foreignUnstakeToken && foreignUnstakeAmount !== undefined
      ? [{ type: 'token', token: foreignUnstakeToken, amount: foreignUnstakeAmount }]
      : undefined
  ), [foreignUnstakeAmount, foreignUnstakeToken]);

  const getSuccessToast = useLastCallback(() => (
    buildStakingSuccessToast(lang, 'stake', token!, renderedStakingAmount!, isSensitiveDataHidden)
  ));
  const shownState = useSuccessToastCompletion(
    state, state === StakingState.StakeComplete, getSuccessToast, cancelStaking,
  );
  const { renderingKey, nextKey, updateNextKey } = useModalTransitionKeys(shownState, isOpen);

  useInterval(() => {
    if (MFA_STATES.has(state) && mfaRequestHash) {
      updateStakingMfaRequestStatus();
    }
  }, MFA_STATES.has(state) ? SEC : undefined);

  const handleBackClick = useLastCallback(() => {
    if (state === StakingState.StakePassword) {
      clearStakingError();
      setStakingScreen({ state: StakingState.StakeInitial });
    } else if (state === StakingState.ForeignUnstakePassword) {
      cancelForeignUnstake();
    }
  });

  const handleLedgerConnect = useLastCallback(() => {
    setRenderedStakingAmount(amount);
    submitStaking();
  });

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    setRenderedStakingAmount(amount);
    submitStaking({ enclaveToken });
  });

  const handleForeignUnstakeLedgerConnect = useLastCallback(() => {
    submitForeignUnstake();
  });

  const handleForeignUnstakeAuthorize = useLastCallback((enclaveToken: string) => {
    submitForeignUnstake({ enclaveToken });
  });

  const handleOpenAccountSelector = useLastCallback(() => {
    setStakingScreen({ state: StakingState.StakeSelectAccount });
  });

  const handleSelectAccount = useLastCallback((nextAccountId: string) => {
    switchStakingAccount({ accountId: nextAccountId, mode: 'stake' });
  });

  const handleSelectAccountBack = useLastCallback(() => {
    setStakingScreen({ state: StakingState.StakeInitial });
  });

  function renderConfirmationHeader() {
    if (!stakeAssets) return undefined;

    return (
      <ConfirmationHeader
        assets={stakeAssets}
        amountSign="none"
        subtitle={lang('Moving to staking balance')}
      />
    );
  }

  function renderForeignUnstakeHeader() {
    if (!foreignUnstakeAssets) return undefined;

    return (
      <ConfirmationHeader
        assets={foreignUnstakeAssets}
        amountSign="plus"
        subtitle={lang('Request for unstaking')}
      />
    );
  }

  function renderPassword(isActive: boolean, isForeignUnstake?: boolean) {
    const placeholder = getDoesUsePinPad()
      ? 'Confirm action with your passcode'
      : 'Confirm action with your password';

    return (
      <>
        {!getDoesUsePinPad() && (
          <ModalHeader
            title={lang(isForeignUnstake ? 'Confirm Unstaking' : 'Confirm Staking')}
            onClose={cancelStaking}
          />
        )}
        <PasswordForm
          isActive={isActive}
          isLoading={isLoading}
          error={error}
          operationType={isForeignUnstake ? 'unstaking' : 'staking'}
          placeholder={lang(placeholder)}
          submitLabel={lang('Confirm')}
          cancelLabel={lang('Back')}
          onAuthorize={isForeignUnstake ? handleForeignUnstakeAuthorize : handleAuthorize}
          onCancel={handleBackClick}
          onUpdate={clearStakingError}
        >
          {isForeignUnstake ? renderForeignUnstakeHeader() : renderConfirmationHeader()}
        </PasswordForm>
      </>
    );
  }

  function renderContent(isSlideActive: boolean, isFrom: boolean, currentKey: StakingState) {
    // `Transition` keeps the last slide active while the modal closes
    const isActive = isSlideActive && isOpen;

    switch (currentKey) {
      case StakingState.StakeInitial:
        return (
          <>
            <div
              className={buildClassName(styles.initialHeader, hasMultipleAccounts && styles.initialHeaderWithSwitcher)}
            >
              <ModalHeader
                title={lang('Add Stake')}
                titleClassName={styles.modalTitle}
                titleTestId={getTestId('stake_title')}
                onClose={cancelStaking}
              />
              {hasMultipleAccounts && accountId && (
                <AccountSwitcherPill
                  accountId={accountId}
                  title={accountTitle}
                  className={styles.accountPill}
                  onClick={handleOpenAccountSelector}
                />
              )}
            </div>
            <StakingInitial />
          </>
        );

      case StakingState.StakeSelectAccount:
        return (
          <AccountSwitcherSlide
            isActive={isActive}
            getIsAccountDisabled={getIsViewAccountDisabled}
            onAccountSelect={handleSelectAccount}
            onBack={handleSelectAccountBack}
            onClose={cancelStaking}
          />
        );

      case StakingState.StakePassword:
        return renderPassword(isActive);

      case StakingState.StakeConnectHardware:
        return (
          <LedgerConnect
            isActive={isActive}
            onConnected={handleLedgerConnect}
            onClose={cancelStaking}
          />
        );

      case StakingState.StakeConfirmHardware:
        return (
          <LedgerConfirmOperation
            text={lang('Please confirm action on your Ledger')}
            error={error}
            onClose={cancelStaking}
            onTryAgain={handleLedgerConnect}
          />
        );

      case StakingState.StakeConfirmMfa:
      case StakingState.ForeignUnstakeConfirmMfa:
        return (
          <>
            <ModalHeader onClose={cancelStaking} />
            <MfaConfirm
              onClose={cancelStaking}
              mfaRequestHash={mfaRequestHash}
            />
          </>
        );

      case StakingState.ForeignUnstakePassword:
        return renderPassword(isActive, true);

      case StakingState.ForeignUnstakeConnectHardware:
        return (
          <LedgerConnect
            isActive={isActive}
            onConnected={handleForeignUnstakeLedgerConnect}
            onClose={cancelStaking}
          />
        );

      case StakingState.ForeignUnstakeConfirmHardware:
        return (
          <LedgerConfirmOperation
            text={lang('Please confirm action on your Ledger')}
            error={error}
            onClose={cancelStaking}
            onTryAgain={handleForeignUnstakeLedgerConnect}
          />
        );
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      hasCloseButton
      dialogClassName={styles.modalDialog}
      onClose={cancelStaking}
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
  const accountId = selectCurrentAccountId(global)!;
  const stakingState = selectAccountStakingState(global, accountId);
  const tokenByTokenId = global.tokenInfo.byTokenId;

  return {
    ...global.currentStaking,
    stakingState,
    tokenByTokenId,
    accountId,
    accountTitle: selectCurrentAccount(global)?.title,
    hasMultipleAccounts: selectHasMultipleAccounts(global),
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
  };
})(StakeModal));
