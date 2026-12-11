import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { ApiPerpsOperation, ApiPerpsQuote } from '../../api/types';
import type { PerpsUncertainStep } from '../../global/helpers/perps';
import type { PerpsCurrency } from '../../global/types';

import {
  getPerpsChargedAmount, getPerpsUncertainHintKey, isPerpsOperationStopped, isPerpsTradeFilled,
  isPerpsWithdrawalRejected,
} from '../../global/helpers/perps';
import { MINUTE } from '../../util/dateFormat';
import {
  formatOrderInProgressTitle,
  formatPerpsFeedbackMoney,
  formatPerpsUsdc,
  getOperationBannerTitle,
  getOperationMessage,
  getUncertainOperationTitle,
  getWithdrawalFailedTitle,
} from './helpers/formatPerps';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useForceUpdate from '../../hooks/useForceUpdate';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useTimeout from '../../hooks/useTimeout';
import { useTransitionActiveKey } from '../../hooks/useTransitionActiveKey';

import Transition from '../ui/Transition';
import StatusCard from './StatusCard';

import styles from './StatusCard.module.scss';

interface OwnProps {
  operation?: ApiPerpsOperation;
  quote?: ApiPerpsQuote;
  symbol?: string;
  /** The step whose outcome the app could not confirm, which the positions or the wallet activity tell */
  uncertainStep?: PerpsUncertainStep;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  isMotionDisabled?: boolean;
}

const WITHDRAWAL_USUAL_DURATION = 10 * MINUTE;
// A running step counts as half done
const ONE_STEP_PROGRESS = 0.5;
const FIRST_STEP_PROGRESS = 0.25;
const SECOND_STEP_PROGRESS = 0.75;

const FAILED_TITLES = {
  open: 'PerpsToastOpenFailed',
  close: 'PerpsToastCloseFailed',
  increase: 'PerpsToastIncreaseFailed',
  reduce: 'PerpsToastReduceFailed',
};

function OperationBanner({ operation, isMotionDisabled, ...props }: OwnProps) {
  const renderedOperation = useCurrentOrPrev(operation, true);
  // A new status crossfades with the one it replaces, so the banner does not flicker as its content changes
  const activeKey = useTransitionActiveKey([
    renderedOperation?.id, renderedOperation?.state, renderedOperation?.stage, renderedOperation?.error,
    props.uncertainStep,
  ]);
  if (!renderedOperation) return undefined;

  return (
    <Transition
      // Changing the `key` removes the outgoing card so it cannot show a hidden amount
      key={props.isSensitiveDataHidden ? 'hidden' : 'visible'}
      activeKey={activeKey}
      name={isMotionDisabled ? 'none' : 'semiFade'}
      className={styles.bannerContent}
      slideClassName={styles.bannerSlide}
      shouldCleanup
    >
      <OperationBannerContent operation={renderedOperation} {...props} />
    </Transition>
  );
}

function OperationBannerContent({
  operation, quote, symbol, uncertainStep, currency, isSensitiveDataHidden,
}: Omit<OwnProps, 'operation' | 'isMotionDisabled'> & { operation: ApiPerpsOperation }) {
  const {
    openPerpsOperation, hidePerpsOperationBanner, reconcilePerpsOperations, loadPerpsSnapshot, loadPerpsHistory,
    retryPerpsOrder, startPerpsBalanceWithdrawal, preparePerpsWithdrawal,
  } = getActions();

  const lang = useLang();
  const forceUpdate = useForceUpdate();

  const handleClick = useLastCallback(() => {
    openPerpsOperation({ operationId: operation.id });
  });
  const handleClose = useLastCallback(() => {
    hidePerpsOperationBanner({ operationId: operation.id });
  });
  const refresh = useLastCallback(() => {
    reconcilePerpsOperations();
    loadPerpsSnapshot();
    loadPerpsHistory();
  });

  // A filled close or reduce is a payout once its withdrawal starts. Until then it is still the trade.
  const isPayout = Boolean((operation.kind === 'close' || operation.kind === 'reduce')
    && isPerpsTradeFilled(operation)
    && !(operation.state === 'running' && operation.stage !== 'withdrawal')
    && (operation.withdrawalAmount !== undefined || operation.state !== 'completed' || operation.error));
  const isWithdraw = operation.kind === 'withdraw' || isPayout;

  const retry = useLastCallback(() => {
    hidePerpsOperationBanner({ operationId: operation.id });
    if (isWithdraw) {
      startPerpsBalanceWithdrawal();
    } else {
      retryPerpsOrder({ operationId: operation.id });
    }
  });

  // `preparePerpsWithdrawal` works only on the operation status, so the status opens first
  const finishWithdrawal = useLastCallback(() => {
    openPerpsOperation({ operationId: operation.id });
    preparePerpsWithdrawal({ operationId: operation.id });
  });

  const isWithdrawing = isWithdraw && operation.state === 'running';
  const remainingTime = isWithdrawing ? operation.createdAt + WITHDRAWAL_USUAL_DURATION - Date.now() : undefined;
  useTimeout(forceUpdate, remainingTime && remainingTime > 0 ? remainingTime : undefined);
  const { kind, state, stage } = operation;
  const isStopped = isPerpsOperationStopped(operation);
  const retryAction = isStopped ? { label: lang('Retry'), onClick: retry } : undefined;
  const title = getOperationBannerTitle(lang, operation, symbol);
  const amount = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(
    operation.balanceWithdrawal?.receiveAmount ?? operation.withdrawalAmount,
  );
  // A failed withdrawal paid no bridge fee, so all of it stayed in the balance
  const grossAmount = operation.balanceWithdrawal?.amount ?? operation.withdrawalAmount;
  const returnedAmount = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(grossAmount);
  const isTakingLonger = remainingTime !== undefined && remainingTime <= 0;
  const orderTitle = symbol && quote && kind !== 'leverage' && kind !== 'withdraw'
    ? formatOrderInProgressTitle(lang, kind, symbol, quote.leverage, quote.side) : undefined;
  const refreshAction = { label: lang('Refresh'), onClick: refresh };
  const progress = getOperationProgress(operation, quote, isPayout);

  // An order or a withdrawal that may have gone through is neither failed nor sent again: it reads as it did while that
  // step ran, beside where its outcome shows, and is only hidden
  if (uncertainStep && isStopped) {
    return (
      <StatusCard
        title={getUncertainOperationTitle(lang, operation, uncertainStep, { quote, symbol, isSensitiveDataHidden })}
        description={lang(getPerpsUncertainHintKey(uncertainStep))}
        phase="needsAction"
        onDetails={handleClick}
        onClose={handleClose}
      />
    );
  }

  if (isWithdraw) {
    if (isStopped && (state === 'failed' || isPerpsWithdrawalRejected(operation))) {
      return (
        <StatusCard
          title={getWithdrawalFailedTitle(lang, isSensitiveDataHidden ? undefined : grossAmount)}
          description={lang('$perps_withdrawal_failed_status', { amount: returnedAmount })}
          phase="failed"
          action={retryAction}
          onDetails={handleClick}
          onClose={handleClose}
        />
      );
    }
    if (state === 'partial' && isPayout) {
      return (
        <StatusCard
          title={orderTitle ?? title}
          description={lang('$operation_step_authorize')}
          phase="needsAction"
          action={{ label: lang('$perps_operation_finish'), onClick: finishWithdrawal }}
          onDetails={handleClick}
        />
      );
    }
    if (!isWithdrawing) {
      return (
        <StatusCard
          title={lang('PerpsWithdrawalNotConfirmedTitle')}
          description={lang('PerpsWithdrawalNotConfirmedDescription')}
          phase="inProgress"
          progress={progress}
          action={refreshAction}
          onDetails={handleClick}
          onClose={isStopped ? handleClose : undefined}
        />
      );
    }
    return (
      <StatusCard
        title={isTakingLonger ? lang('PerpsWithdrawalTakingLonger') : lang('$perps_withdrawing', { amount })}
        description={isTakingLonger
          ? lang('$perps_withdrawal_still_on_way', { amount }) : lang('PerpsWithdrawalUsuallyArrives')}
        phase="inProgress"
        progress={progress}
        onDetails={handleClick}
      />
    );
  }

  if (state === 'unknown') {
    return (
      <StatusCard
        title={lang('PerpsPositionNotConfirmedTitle')}
        description={lang('PerpsPositionNotConfirmedDescription')}
        phase="inProgress"
        progress={progress}
        action={refreshAction}
        onDetails={handleClick}
      />
    );
  }

  const isFailed = state === 'failed';
  const isDepositing = state === 'running' && (kind === 'open' || kind === 'increase')
    && (stage === 'preparing' || stage === 'deposit') && quote && quote.funding !== 'balance';
  const isAdding = isDepositing && !operation.depositTxHash;
  const isAwaitingDeposit = isDepositing && Boolean(operation.depositTxHash);
  let cardTitle: TeactNode = title;
  let description: TeactNode = getOperationMessage(lang, operation);
  if (isAdding) {
    const addingAmount = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(quote.paymentAmount);
    cardTitle = lang('$perps_adding', { amount: addingAmount });
    description = lang('PerpsAddingDescription');
  } else if (state === 'running' && orderTitle && quote) {
    cardTitle = orderTitle;
    if (isAwaitingDeposit) {
      description = lang('$operation_step_arrival');
    } else if (kind === 'open' || kind === 'increase') {
      const openingAmount = isSensitiveDataHidden
        ? '••••'
        : formatPerpsFeedbackMoney(getPerpsChargedAmount(quote), currency);
      description = `${openingAmount} · ${lang('In Progress')}`;
    } else {
      description = lang('In Progress');
    }
  } else if (isFailed && kind !== 'leverage' && kind !== 'withdraw') {
    cardTitle = lang(FAILED_TITLES[kind]);
    if ((kind === 'open' || kind === 'increase') && isStopped) {
      if (quote?.funding === 'balance') {
        const remaining = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(quote.paymentAmount);
        description = lang('$perps_open_failed_balance', { amount: remaining });
      } else if (operation.depositTxHash) {
        description = lang('$perps_operation_in_balance');
      }
    }
  }

  return (
    <StatusCard
      title={cardTitle}
      description={description}
      phase={isStopped ? 'failed' : 'inProgress'}
      progress={progress}
      action={retryAction}
      onDetails={handleClick}
      onClose={isStopped ? handleClose : undefined}
    />
  );
}

function getOperationProgress(operation: ApiPerpsOperation, quote: ApiPerpsQuote | undefined, isPayout: boolean) {
  const { kind, stage } = operation;
  if (kind === 'withdraw') return ONE_STEP_PROGRESS;
  if (kind === 'close' || kind === 'reduce') {
    return isPayout || stage === 'withdrawal' ? SECOND_STEP_PROGRESS : FIRST_STEP_PROGRESS;
  }
  if ((kind === 'open' || kind === 'increase') && quote && quote.funding !== 'balance') {
    return stage === 'trade' ? SECOND_STEP_PROGRESS : FIRST_STEP_PROGRESS;
  }

  return ONE_STEP_PROGRESS;
}

export default memo(OperationBanner);
