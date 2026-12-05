import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsOperation, ApiPerpsQuote } from '../../api/types';
import type { PerpsCurrency, PerpsNavigation } from '../../global/types';

import { getPerpsChargedAmount, isPerpsTradeFilled, isPerpsWithdrawalRejected } from '../../global/helpers/perps';
import {
  selectCurrentAccountState, selectPerpsBannerOperation, selectPerpsCurrency, selectPerpsMarketAsset,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { MINUTE } from '../../util/dateFormat';
import {
  formatPerpsFeedbackMoney, formatPerpsUsdc, getOperationBannerTitle, getOperationMessage, getSideLabel,
} from './helpers/formatPerps';

import useForceUpdate from '../../hooks/useForceUpdate';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';
import useTimeout from '../../hooks/useTimeout';

import StatusCard from './StatusCard';

import styles from './StatusCard.module.scss';

interface OwnProps {
  assetId?: string;
  screen?: PerpsNavigation['screen'];
  className?: string;
}

interface StateProps {
  operation?: ApiPerpsOperation;
  quote?: ApiPerpsQuote;
  symbol?: string;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  isAwaitingPosition?: boolean;
}

const PENDING_TITLES = {
  open: '$perps_toast_opening',
  close: '$perps_toast_closing',
  increase: '$perps_toast_increasing',
  reduce: '$perps_toast_reducing',
};
const FAILED_TITLES = {
  close: 'PerpsToastCloseFailed',
  increase: 'PerpsToastIncreaseFailed',
  reduce: 'PerpsToastReduceFailed',
};

function OperationBanner(props: OwnProps & StateProps) {
  const { ref } = useShowTransition({ isOpen: Boolean(props.operation), noCloseTransition: true, className: false });
  if (!props.operation) return undefined;

  return (
    <div ref={ref} role="status" className={buildClassName(styles.banner, props.className)}>
      <OperationBannerContent {...props} operation={props.operation} className={undefined} />
    </div>
  );
}

function OperationBannerContent({
  className, operation, quote, symbol, currency, isSensitiveDataHidden, isAwaitingPosition,
}: OwnProps & Omit<StateProps, 'operation'> & { operation: ApiPerpsOperation }) {
  const { openPerpsOperation, hidePerpsOperationBanner, reconcilePerpsOperations, loadPerpsSnapshot, loadPerpsHistory }
    = getActions();

  const lang = useLang();
  const forceUpdate = useForceUpdate();

  const handleClick = useLastCallback(() => {
    if (operation) openPerpsOperation({ operationId: operation.id });
  });
  const handleClose = useLastCallback(() => {
    if (operation) hidePerpsOperationBanner({ operationId: operation.id });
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
  const isWithdrawing = isWithdraw && operation.state === 'running';
  const remainingTime = isWithdrawing ? operation.createdAt + 10 * MINUTE - Date.now() : undefined;
  useTimeout(forceUpdate, remainingTime && remainingTime > 0 ? remainingTime : undefined);
  const { kind, state, stage } = operation;
  const title = getOperationBannerTitle(lang, operation, symbol);
  const amount = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(
    operation.balanceWithdrawal?.receiveAmount ?? operation.withdrawalAmount,
  );
  // A failed withdrawal paid no bridge fee, so all of it stayed in the balance
  const returnedAmount = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(
    operation.balanceWithdrawal?.amount ?? operation.withdrawalAmount,
  );
  const isTakingLonger = remainingTime !== undefined && remainingTime <= 0;
  const position = symbol && quote ? `${symbol} ${getSideLabel(lang, quote.side)}` : symbol;
  const refreshAction = { label: lang('Refresh'), onClick: refresh };

  if (isWithdraw) {
    if (state === 'failed' || isPerpsWithdrawalRejected(operation)) {
      return (
        <StatusCard
          title={lang('PerpsWithdrawalFailedTitle')}
          description={lang('$perps_withdrawal_failed_status', { amount: returnedAmount })}
          icon="icon-exclamation"
          tone="warning"
          className={className}
          onDetails={handleClick}
          onClose={handleClose}
        />
      );
    }
    // Hyperliquid accepting a withdrawal does not tell whether the bridge delivered it, so the card says that the USDC
    // was sent, as on iOS, and not that it arrived
    if (state === 'completed' && !operation.error) {
      return (
        <StatusCard
          title={lang('PerpsWithdrawalCompleted')}
          description={lang('PerpsWithdrawalOnItsWay')}
          icon={buildClassName(styles.receiveIcon, 'icon-menu-receive')}
          tone="done"
          className={className}
          onDetails={handleClick}
          onClose={handleClose}
        />
      );
    }
    if (!isWithdrawing) {
      return (
        <StatusCard
          title={lang('PerpsWithdrawalNotConfirmedTitle')}
          description={lang('PerpsWithdrawalNotConfirmedDescription')}
          icon="clock"
          tone="warning"
          className={className}
          action={refreshAction}
          onDetails={handleClick}
        />
      );
    }
    return (
      <StatusCard
        title={isTakingLonger ? lang('PerpsWithdrawalTakingLonger') : lang('$perps_withdrawing', { amount })}
        description={isTakingLonger
          ? lang('$perps_withdrawal_still_on_way', { amount }) : lang('PerpsWithdrawalUsuallyArrives')}
        icon="clock"
        tone={isTakingLonger ? 'warning' : 'pending'}
        className={className}
        onDetails={handleClick}
      />
    );
  }

  if (state === 'unknown') {
    return (
      <StatusCard
        title={lang('PerpsPositionNotConfirmedTitle')}
        description={lang('PerpsPositionNotConfirmedDescription')}
        icon="clock"
        tone="warning"
        className={className}
        action={refreshAction}
        onDetails={handleClick}
      />
    );
  }

  const isFailed = state === 'failed';
  const needsAttention = isFailed || state === 'partial' || Boolean(operation.error);
  const isPendingTrade = state === 'running' || isAwaitingPosition;
  const isAdding = state === 'running' && (kind === 'open' || kind === 'increase')
    && (stage === 'preparing' || stage === 'deposit') && quote && quote.funding !== 'balance';
  let cardTitle: TeactNode = title;
  let description: TeactNode = getOperationMessage(lang, operation);
  if (isAdding) {
    const addingAmount = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(quote.paymentAmount);
    cardTitle = lang('$perps_adding', { amount: addingAmount });
    description = lang('PerpsAddingDescription');
  } else if (isPendingTrade && kind !== 'leverage' && kind !== 'withdraw' && position && quote) {
    cardTitle = lang(PENDING_TITLES[kind], { position });
    if (kind === 'open' || kind === 'increase') {
      const openingAmount = isSensitiveDataHidden
        ? '••••'
        : formatPerpsFeedbackMoney(getPerpsChargedAmount(quote), currency);
      description = lang('$perps_opening_description', { amount: openingAmount });
    } else {
      description = lang('PerpsTradeTakingLonger');
    }
  } else if (kind === 'open' && isFailed && position) {
    cardTitle = lang('$perps_open_failed_status', { position });
    if (quote?.funding === 'balance') {
      const remaining = isSensitiveDataHidden ? '••••' : formatPerpsUsdc(quote.paymentAmount);
      description = lang('$perps_open_failed_balance', { amount: remaining });
    }
  } else if (isFailed && kind !== 'leverage' && kind !== 'withdraw' && kind !== 'open') {
    cardTitle = lang(FAILED_TITLES[kind]);
  }

  return (
    <StatusCard
      title={cardTitle}
      description={description}
      icon={isFailed ? 'icon-exclamation' : 'clock'}
      tone={needsAttention ? 'warning' : 'pending'}
      className={className}
      onDetails={handleClick}
      onClose={isFailed || (state === 'completed' && needsAttention) ? handleClose : undefined}
    />
  );
}

export default memo(withGlobal<OwnProps>((global, { assetId, screen }): StateProps => {
  const navigation = global.perps.navigation;
  const isActive = navigation.screen === (screen ?? 'home') && (!assetId || navigation.assetId === assetId);
  const operation = isActive ? selectPerpsBannerOperation(global) : undefined;
  const asset = operation && selectPerpsMarketAsset(global, operation.assetId);

  return {
    operation,
    quote: operation && selectCurrentAccountState(global)?.perpsReceipts?.[operation.id]?.quote,
    symbol: asset?.displayName || asset?.symbol,
    currency: selectPerpsCurrency(global),
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
    isAwaitingPosition: operation && global.perps.awaitingPositionId === operation.id,
  };
})(OperationBanner));
