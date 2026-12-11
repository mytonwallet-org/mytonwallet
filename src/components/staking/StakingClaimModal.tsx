import React, { memo, useMemo } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiEthenaStakingState, ApiJettonStakingState } from '../../api/types';
import type { UserToken } from '../../global/types';
import type { ConfirmationAsset } from '../common/helpers/confirmationHeader';
import { StakingState } from '../../global/types';

import { TONCOIN } from '../../config';
import renderText from '../../global/helpers/renderText';
import {
  selectAccount,
  selectAccountStakingState,
  selectCurrentAccountId,
  selectCurrentAccountTokens,
  selectHasMultipleAccounts,
  selectIsHardwareAccount,
} from '../../global/selectors';
import { getDoesUsePinPad } from '../../util/biometrics';
import buildClassName from '../../util/buildClassName';
import { getTonStakingFees } from '../../util/fee/getTonOperationFees';
import { getIsViewAccountDisabled } from '../../util/isViewAccount';
import resolveSlideTransitionName from '../../util/resolveSlideTransitionName';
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
import Fee from '../ui/Fee';
import Modal from '../ui/Modal';
import ModalHeader from '../ui/ModalHeader';
import PasswordForm from '../ui/PasswordForm';
import Transition from '../ui/Transition';

import modalStyles from '../ui/Modal.module.scss';
import stakingStyles from './Staking.module.scss';
import styles from './StakingClaimModal.module.scss';

interface StateProps {
  stakingState?: ApiJettonStakingState | ApiEthenaStakingState;
  isOpen?: boolean;
  tokens?: UserToken[];
  isLoading?: boolean;
  error?: string;
  state?: StakingState;
  mfaRequestHash?: string;
  isHardwareAccount?: boolean;
  isSensitiveDataHidden?: true;
  accountId?: string;
  accountTitle?: string;
  hasMultipleAccounts?: boolean;
}

const IS_OPEN_STATES = new Set([
  StakingState.ClaimPassword,
  StakingState.ClaimConfirmHardware,
  StakingState.ClaimConnectHardware,
  StakingState.ClaimConfirmMfa,
  StakingState.ClaimComplete,
  StakingState.ClaimSelectAccount,
]);

function StakingClaimModal({
  stakingState,
  isOpen,
  tokens,
  isLoading,
  error,
  state = StakingState.ClaimPassword,
  mfaRequestHash,
  isHardwareAccount,
  isSensitiveDataHidden,
  accountId,
  accountTitle,
  hasMultipleAccounts,
}: StateProps) {
  const {
    submitStakingClaim,
    cancelStakingClaim,
    clearStakingError,
    updateStakingMfaRequestStatus,
    setStakingScreen,
    startStakingClaim,
    switchStakingAccount,
  } = getActions();

  const {
    tokenId,
  } = stakingState ?? {};

  const rewardAmount = stakingState && 'unclaimedRewards' in stakingState
    ? stakingState.unclaimedRewards
    : stakingState?.unstakeRequestAmount ?? 0n;

  const lang = useLang();

  const token = useMemo(() => tokens?.find((candidate) => candidate.tokenId === tokenId), [tokens, tokenId]);
  const nativeToken = useMemo(() => tokens?.find(({ tokenId }) => tokenId === TONCOIN.tokenId), [tokens]);
  const nativeBalance = nativeToken?.amount ?? 0n;

  const { gas: networkFee, real: realNetworkFee } = getTonStakingFees(stakingState?.type).claim!;
  const isNativeEnough = nativeBalance > networkFee;
  const rewardAssets = useMemo((): ConfirmationAsset[] => (
    token ? [{ type: 'token', token, amount: rewardAmount }] : []
  ), [rewardAmount, token]);
  const isUnlock = stakingState?.type === 'ethena';
  const confirmTitle = lang(isUnlock ? 'Confirm Unstaking' : 'Confirm Rewards Claim');

  const getSuccessToast = useLastCallback(() => (
    buildStakingSuccessToast(lang, isUnlock ? 'unstake' : 'claim', token!, rewardAmount, isSensitiveDataHidden)
  ));
  const shownState = useSuccessToastCompletion(
    state, state === StakingState.ClaimComplete, getSuccessToast, cancelStakingClaim,
  );
  const { renderingKey, nextKey, updateNextKey } = useModalTransitionKeys(shownState, Boolean(isOpen));

  useInterval(() => {
    if (state === StakingState.ClaimConfirmMfa && mfaRequestHash) {
      updateStakingMfaRequestStatus();
    }
  }, state === StakingState.ClaimConfirmMfa ? 1000 : undefined);

  const handleAuthorize = useLastCallback((enclaveToken: string) => {
    if (!isNativeEnough) return false;
    submitStakingClaim({ enclaveToken });
    return undefined;
  });

  const handleHardwareSubmit = useLastCallback(() => {
    if (!isNativeEnough) return;
    submitStakingClaim();
  });

  const handleOpenAccountSelector = useLastCallback(() => {
    setStakingScreen({ state: StakingState.ClaimSelectAccount });
  });

  const handleSelectAccount = useLastCallback((nextAccountId: string) => {
    switchStakingAccount({ accountId: nextAccountId, mode: 'claim' });
  });

  const handleSelectAccountBack = useLastCallback(() => {
    startStakingClaim();
  });

  function renderInfo() {
    const feeClassName = buildClassName(
      styles.operationInfoFee,
      !getDoesUsePinPad() && styles.operationInfoFeeWithGap,
    );

    return (
      <>
        <ConfirmationHeader
          assets={rewardAssets}
          amountSign="plus"
          subtitle={lang(isUnlock ? 'Request for unstaking' : 'Accumulated Rewards')}
        />
        <div className={feeClassName}>
          {token && renderText(lang('$fee_value_bold', {
            fee: (
              <Fee
                terms={{ native: isNativeEnough ? realNetworkFee : networkFee }}
                precision={isNativeEnough ? 'approximate' : 'lessThan'}
                token={token}
              />
            ),
          }))}
        </div>
      </>
    );
  }

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: StakingState) {
    switch (currentKey) {
      case StakingState.ClaimConnectHardware:
        return (
          <LedgerConnect
            isActive={isActive}
            onConnected={handleHardwareSubmit}
            onClose={cancelStakingClaim}
          />
        );

      case StakingState.ClaimConfirmHardware:
        return (
          <LedgerConfirmOperation
            text={lang('Please confirm action on your Ledger')}
            error={error}
            onClose={cancelStakingClaim}
            onTryAgain={handleHardwareSubmit}
          />
        );

      case StakingState.ClaimPassword:
        return (
          <>
            {!getDoesUsePinPad() && (
              <div
                className={buildClassName(
                  stakingStyles.initialHeader,
                  hasMultipleAccounts && stakingStyles.initialHeaderWithSwitcher,
                )}
              >
                <ModalHeader title={confirmTitle} onClose={cancelStakingClaim} />
                {hasMultipleAccounts && accountId && (
                  <AccountSwitcherPill
                    accountId={accountId}
                    title={accountTitle}
                    className={stakingStyles.accountPill}
                    onClick={!isLoading ? handleOpenAccountSelector : undefined}
                  />
                )}
              </div>
            )}
            <PasswordForm
              isActive={Boolean(isOpen)}
              isLoading={isLoading}
              withCloseButton
              operationType="claim"
              error={!isNativeEnough ? lang('Insufficient Balance for Fee') : error}
              submitLabel={lang('Confirm')}
              onAuthorize={handleAuthorize}
              onCancel={cancelStakingClaim}
              onUpdate={clearStakingError}
            >
              {renderInfo()}
            </PasswordForm>
          </>
        );

      case StakingState.ClaimSelectAccount:
        return (
          <AccountSwitcherSlide
            isActive={isActive}
            getIsAccountDisabled={getIsViewAccountDisabled}
            onAccountSelect={handleSelectAccount}
            onBack={handleSelectAccountBack}
            onClose={cancelStakingClaim}
          />
        );

      case StakingState.ClaimConfirmMfa:
        return (
          <>
            {!isHardwareAccount && !getDoesUsePinPad() && (
              <ModalHeader title={confirmTitle} onClose={cancelStakingClaim} />
            )}
            <MfaConfirm
              onClose={cancelStakingClaim}
              mfaRequestHash={mfaRequestHash}
            />
          </>
        );
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      contentClassName={styles.passwordModalDialog}
      onClose={cancelStakingClaim}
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
  const accountId = selectCurrentAccountId(global);
  const { title: accountTitle } = selectAccount(global, accountId!) || {};
  const isHardwareAccount = selectIsHardwareAccount(global);

  const {
    state,
    isLoading,
    error,
  } = global?.currentStaking || {};
  const { mfaRequestHash } = global.currentStaking;

  const stakingState = accountId ? selectAccountStakingState(global, accountId) : undefined;
  const tokens = selectCurrentAccountTokens(global);
  const canBeClaimed = stakingState?.type === 'jetton' || stakingState?.type === 'ethena';

  return {
    stakingState: canBeClaimed ? stakingState : undefined,
    isOpen: IS_OPEN_STATES.has(state),
    state,
    mfaRequestHash,
    tokens,
    isLoading,
    error,
    isHardwareAccount,
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
    accountId,
    accountTitle,
    hasMultipleAccounts: selectHasMultipleAccounts(global),
  };
})(StakingClaimModal));
