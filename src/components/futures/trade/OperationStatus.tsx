import React, { memo, useMemo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation } from '../../../api/types';
import type { PerpsCurrency, PerpsTradeState } from '../../../global/types';

import { findPerpsOperationFill, isPerpsWithdrawalRejected } from '../../../global/helpers/perps';
import {
  isPerpsOperationBlocking,
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsOperation,
  selectPerpsCurrency,
} from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { formatShortDay } from '../../../util/dateFormat';
import {
  formatPerpsMoney,
  formatPerpsQuantity,
  formatPerpsUsdc,
  getOperationBannerTitle,
  getOperationMessage,
} from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import usePerpsOperationRefresh from '../hooks/usePerpsOperationRefresh';

import Button from '../../ui/Button';
import ModalFooter from '../../ui/ModalFooter';
import ModalHeader from '../../ui/ModalHeader';
import WarningMessage from '../../ui/WarningMessage';
import DetailRow from '../DetailRow';
import ErrorText from './ErrorText';
import StatusHeader from './StatusHeader';
import TransferId from './TransferId';
import WithdrawalDetails from './WithdrawalDetails';

import modalStyles from '../../ui/Modal.module.scss';
import styles from './TradeModal.module.scss';

interface OwnProps {
  trade: PerpsTradeState;
  asset?: ApiPerpsMarketAsset;
}

interface StateProps {
  operation?: ApiPerpsOperation;
  fills?: ApiPerpsFill[];
  currency: PerpsCurrency;
}

function OperationStatus({
  trade, asset, operation, fills, currency,
}: OwnProps & StateProps) {
  const {
    cancelPerpsTrade, preparePerpsWithdrawal, hidePerpsOperationBanner, openPerpsActivity, startPerpsBalanceWithdrawal,
  } = getActions();
  const lang = useLang();

  const symbol = asset?.symbol ?? '';

  const operationFill = useMemo(() => operation && findPerpsOperationFill(operation, fills), [fills, operation]);
  // The trade of the operation in the history, whose receipt the Details button opens. Like the history list, it needs
  // the market in the loaded catalogue.
  const fill = operationFill?.eventKind && operationFill.coin === asset?.name ? operationFill : undefined;

  const { refresh: handleRefresh, canRefresh } = usePerpsOperationRefresh(operation, Boolean(operationFill));

  const handleClose = useLastCallback(() => {
    if (operation && operation.kind !== 'withdraw' && operation.state !== 'running' && operation.state !== 'unknown') {
      hidePerpsOperationBanner({ operationId: operation.id });
    }
    cancelPerpsTrade();
  });

  const handleDetailsClick = useLastCallback(() => {
    cancelPerpsTrade();
    openPerpsActivity({ fill: fill! });
  });

  const handleWithdraw = useLastCallback(() => {
    preparePerpsWithdrawal({ operationId: operation!.id });
  });

  if (!operation) return undefined;

  const { state } = operation;
  const isBalanceWithdrawal = operation.kind === 'withdraw';
  const isAttentionNeeded = operation.error === 'PerpsPartialFill' || isPerpsWithdrawalRejected(operation);
  const isDone = state === 'completed' && !isAttentionNeeded;

  function renderWithdrawalDetails(current: ApiPerpsOperation) {
    const { balanceWithdrawal } = current;
    const status = state === 'running' ? 'In Progress'
      : state === 'failed' ? 'Failed'
        : state === 'completed' ? 'PerpsWithdrawalCompleted' : 'PerpsWithdrawalNotConfirmedTitle';

    return (
      <>
        <div className={styles.card}>
          {/* A failed withdrawal moved nothing */}
          {balanceWithdrawal && state !== 'failed' && (
            <DetailRow label={lang('You Receive')} value={formatPerpsUsdc(balanceWithdrawal.receiveAmount)} />
          )}
          <DetailRow label={lang('Status')} value={lang(status)} />
          <DetailRow label={lang('Date')} value={formatShortDay(lang.code!, current.createdAt, true)} />
        </div>
        {state === 'failed' && <WarningMessage>{lang('PerpsWithdrawalFailedNotice')}</WarningMessage>}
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

  // A done trade with its receipt needs no message
  function renderStatus(current: ApiPerpsOperation) {
    const message = isDone && fill ? undefined : getOperationMessage(lang, current);

    return (
      <StatusHeader
        state={isDone ? 'done' : state === 'running' || state === 'failed' ? state : 'attention'}
        title={isDone
          ? lang(isBalanceWithdrawal ? 'PerpsWithdrawalCompleted' : 'PerpsCompleted')
          : lang(isBalanceWithdrawal ? 'PerpsWithdrawalStatus' : 'PerpsOperationStatus')}
        message={message}
      />
    );
  }

  return (
    <>
      <ModalHeader
        title={lang(isBalanceWithdrawal ? 'PerpsWithdrawalStatus' : 'PerpsOperationStatus')}
        onClose={handleClose}
      />
      <div className={buildClassName(modalStyles.transitionContent, styles.content)}>
        {renderStatus(operation)}

        {isBalanceWithdrawal ? renderWithdrawalDetails(operation) : renderTradeDetails(operation)}

        {trade.error && <ErrorText error={trade.error} />}

        <ModalFooter>
          <div className={styles.statusFooter}>
            {canRefresh && (
              <Button isText className={modalStyles.buttonFullWidth} onClick={handleRefresh}>{lang('Refresh')}</Button>
            )}
            {state === 'partial' && (
              <Button
                isPrimary
                isLoading={trade.isPreparing}
                className={modalStyles.buttonFullWidth}
                onClick={handleWithdraw}
              >
                {lang('PerpsWithdrawReleased')}
              </Button>
            )}
            {isBalanceWithdrawal && state === 'failed' && (
              <Button isPrimary className={modalStyles.buttonFullWidth} onClick={startPerpsBalanceWithdrawal}>
                {lang('Retry')}
              </Button>
            )}
            {state !== 'partial' && !(isBalanceWithdrawal && state === 'failed') && (
              fill ? (
                <Button isPrimary className={modalStyles.buttonFullWidth} onClick={handleDetailsClick}>
                  {lang('Details')}
                </Button>
              ) : (
                <Button isPrimary className={modalStyles.buttonFullWidth} onClick={handleClose}>
                  {lang(isPerpsOperationBlocking(operation) ? 'Hide' : 'Close')}
                </Button>
              )
            )}
          </div>
        </ModalFooter>
      </div>
    </>
  );
}

export default memo(withGlobal<OwnProps>((global, { trade }): StateProps => {
  return {
    operation: trade.operationId ? selectCurrentAccountPerpsOperation(global, trade.operationId) : undefined,
    fills: selectCurrentAccountPerps(global)?.history?.fills,
    currency: selectPerpsCurrency(global),
  };
})(OperationStatus));
