import React, { memo, useMemo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type {
  ApiOperation, ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation, ApiPerpsQuote,
} from '../../../api/types';
import type { PerpsCurrency, PerpsTradeState } from '../../../global/types';

import {
  findPerpsOperationFill, getPerpsUncertainHintKey, getPerpsUncertainStep, isPerpsOperationStopped, isPerpsTradeFilled,
  isPerpsWithdrawalRejected,
} from '../../../global/helpers/perps';
import {
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsOperation,
  selectCurrentAccountState,
  selectPerpsCurrency,
} from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { formatShortDay } from '../../../util/dateFormat';
import {
  formatPerpsMoney,
  formatPerpsQuantity,
  formatPerpsUsdc,
  getOperationActivityTitle,
  getOperationBannerTitle,
  getOperationMessage,
  getWithdrawalFailedTitle,
} from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import usePerpsOperationRefresh from '../hooks/usePerpsOperationRefresh';

import Button from '../../ui/Button';
import ModalHeader from '../../ui/ModalHeader';
import WarningMessage from '../../ui/WarningMessage';
import DetailRow from '../DetailRow';
import BalanceWithdrawalSummary from './BalanceWithdrawalSummary';
import ErrorText from './ErrorText';
import PositionSummary from './PositionSummary';
import TransferId from './TransferId';
import WithdrawalDetails from './WithdrawalDetails';

import modalStyles from '../../ui/Modal.module.scss';
import styles from './TradeModal.module.scss';

const FAILED_TITLES = {
  open: 'Position Didn\'t Open',
  close: 'Position Didn\'t Close',
  reduce: 'Position Didn\'t Reduce',
  increase: 'Position Didn\'t Increase',
};

interface OwnProps {
  trade: PerpsTradeState;
  asset?: ApiPerpsMarketAsset;
}

interface StateProps {
  operation?: ApiPerpsOperation;
  quote?: ApiPerpsQuote;
  fills?: ApiPerpsFill[];
  longOperations?: ApiOperation[];
  currency: PerpsCurrency;
}

function OperationStatus({
  trade, asset, operation, quote, fills, longOperations, currency,
}: OwnProps & StateProps) {
  const {
    cancelPerpsTrade, preparePerpsWithdrawal, hidePerpsOperationBanner, startPerpsBalanceWithdrawal,
  } = getActions();
  const lang = useLang();

  const symbol = asset?.symbol ?? '';

  const operationFill = useMemo(
    () => operation && findPerpsOperationFill(operation, fills, longOperations), [fills, longOperations, operation],
  );
  // The trade of the operation in the history, once a done operation needs no message. Like the history list, it needs
  // the market in the loaded catalogue.
  const fill = operationFill?.eventKind && operationFill.coin === asset?.name ? operationFill : undefined;

  usePerpsOperationRefresh(operation, Boolean(operationFill), longOperations);

  const handleClose = useLastCallback(() => {
    if (operation && operation.kind !== 'withdraw' && operation.state !== 'running' && operation.state !== 'unknown') {
      hidePerpsOperationBanner({ operationId: operation.id });
    }
    cancelPerpsTrade();
  });

  const handleWithdraw = useLastCallback(() => {
    preparePerpsWithdrawal({ operationId: operation!.id });
  });

  if (!operation) return undefined;

  const { state } = operation;
  const isBalanceWithdrawal = operation.kind === 'withdraw';
  // What stopped where it may have gone through reads as neither done nor failed and is not sent again: the summary
  // tells where to look
  const uncertainStep = getPerpsUncertainStep(operation, longOperations);
  const isAttentionNeeded = operation.error === 'PerpsPartialFill' || isPerpsWithdrawalRejected(operation);
  const isDone = state === 'completed' && !isAttentionNeeded && !uncertainStep;
  const isFailed = state === 'failed' && !uncertainStep;

  function renderWithdrawalDetails(current: ApiPerpsOperation) {
    const { balanceWithdrawal } = current;
    const status = state === 'running' ? 'In Progress'
      : isFailed ? 'Failed'
        : state === 'completed' ? 'PerpsWithdrawalCompleted' : 'PerpsWithdrawalNotConfirmedTitle';

    return (
      <>
        <div className={styles.card}>
          {/* A failed withdrawal moved nothing */}
          {balanceWithdrawal && !isFailed && (
            <DetailRow label={lang('You Receive')} value={formatPerpsUsdc(balanceWithdrawal.receiveAmount)} />
          )}
          <DetailRow label={lang('Status')} value={lang(status)} />
          <DetailRow label={lang('Date')} value={formatShortDay(lang.code!, current.createdAt, true)} />
        </div>
        {isFailed && <WarningMessage>{lang('PerpsWithdrawalFailedNotice')}</WarningMessage>}
        {balanceWithdrawal && <WithdrawalDetails withdrawal={balanceWithdrawal} />}
      </>
    );
  }

  function renderTradeDetails(current: ApiPerpsOperation) {
    return (
      <>
        <div className={styles.card}>
          <DetailRow label={lang('Order')} value={getOperationBannerTitle(lang, current, symbol)} />
          <DetailRow label={lang('Date')} value={formatShortDay(lang.code!, current.createdAt, true)} />
          {current.orderId !== undefined && (
            <DetailRow label={lang('Order ID')} value={String(current.orderId)} />
          )}
        </div>
        {/* The average price shows only together with the filled size */}
        {current.filledSize !== undefined && (
          <div className={styles.card}>
            <DetailRow label={lang('Position Size')} value={formatPerpsQuantity(symbol, current.filledSize)} />
            {current.averagePrice !== undefined && (
              <DetailRow label={lang('Price')} value={formatPerpsMoney(current.averagePrice, currency)} />
            )}
          </div>
        )}
        {current.depositTxHash && (
          <div className={styles.card}>
            <TransferId hash={current.depositTxHash} chain={current.depositChain} />
          </div>
        )}
      </>
    );
  }

  function renderTitle(current: ApiPerpsOperation) {
    const isStopped = !uncertainStep && (state === 'failed' || isPerpsOperationStopped(current));
    // As the order's row in Activity titles it, as on iOS and Android
    const title = isDone
      ? lang(isBalanceWithdrawal ? 'PerpsWithdrawalCompleted' : 'PerpsCompleted')
      : getOperationActivityTitle(
        lang, current, symbol || undefined, isStopped ? 'failed' : 'underWay', Boolean(uncertainStep),
      );

    return (
      <div className={styles.receiptTitle}>
        <span className={buildClassName(styles.receiptTitleText, styles.statusTitleRow)}>
          {title}
          {!isDone && !uncertainStep && (
            <span className={buildClassName(styles.statusBadge, isStopped && styles.statusBadge_failed)}>
              {lang(isStopped ? 'Failed' : 'In Progress')}
            </span>
          )}
        </span>
        <span className={styles.receiptDate}>{formatShortDay(lang.code!, current.createdAt, true)}</span>
      </div>
    );
  }

  function renderSummary(current: ApiPerpsOperation) {
    const message = isDone && fill
      ? undefined
      : uncertainStep ? lang(getPerpsUncertainHintKey(uncertainStep)) : getOperationMessage(lang, current);
    // A close or reduce that filled stopped at sending its proceeds to the wallet, so the withdrawal is what failed
    const failedTitleKey = FAILED_TITLES[current.kind as keyof typeof FAILED_TITLES];
    const failedTitle = isBalanceWithdrawal || isPerpsTradeFilled(current)
      ? getWithdrawalFailedTitle(lang, current.balanceWithdrawal?.amount ?? current.withdrawalAmount)
      : failedTitleKey && lang(failedTitleKey);

    return (
      <>
        {quote && quote.kind !== 'unchanged' && (
          <PositionSummary quote={quote} asset={asset} currency={currency} hasIcon />
        )}
        {current.balanceWithdrawal && (
          <BalanceWithdrawalSummary withdrawal={current.balanceWithdrawal} currency={currency} />
        )}
        {(isFailed && failedTitle) || message ? (
          <div className={styles.status}>
            {isFailed && failedTitle && <h3 className={styles.statusTitle}>{failedTitle}</h3>}
            {message && <p className={styles.statusText}>{message}</p>}
          </div>
        ) : undefined}
      </>
    );
  }

  return (
    <>
      <ModalHeader title={renderTitle(operation)} onClose={handleClose} />
      <div className={styles.receiptContent}>
        {renderSummary(operation)}

        <div className={styles.receiptDetails}>
          {isBalanceWithdrawal ? renderWithdrawalDetails(operation) : renderTradeDetails(operation)}
        </div>

        {trade.error && <ErrorText error={trade.error} />}

        {/* Only what the operation waits on the user for, as on iOS and Android: the header closes it */}
        {state === 'partial' && (
          <div className={styles.statusFooter}>
            <Button
              isPrimary
              isLoading={trade.isPreparing}
              className={modalStyles.buttonFullWidth}
              onClick={handleWithdraw}
            >
              {lang('$perps_operation_finish')}
            </Button>
          </div>
        )}
        {isBalanceWithdrawal && isFailed && (
          <div className={styles.statusFooter}>
            <Button isPrimary className={modalStyles.buttonFullWidth} onClick={startPerpsBalanceWithdrawal}>
              {lang('Retry')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

export default memo(withGlobal<OwnProps>((global, { trade }): StateProps => {
  return {
    operation: trade.operationId ? selectCurrentAccountPerpsOperation(global, trade.operationId) : undefined,
    quote: trade.operationId ? selectCurrentAccountState(global)?.perpsReceipts?.[trade.operationId]?.quote : undefined,
    fills: selectCurrentAccountPerps(global)?.history?.fills,
    longOperations: selectCurrentAccountState(global)?.operations,
    currency: selectPerpsCurrency(global),
  };
})(OperationStatus));
