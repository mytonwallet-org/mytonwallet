import React, { memo, useEffect, useMemo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiOperation, ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation } from '../../../api/types';
import type { PerpsCurrency, PerpsOperationReceipt, PerpsTradeState } from '../../../global/types';

import { findPerpsOperationFill } from '../../../global/helpers/perps';
import {
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsOperation,
  selectCurrentAccountState,
  selectPerpsCurrency,
} from '../../../global/selectors';
import { buildBalanceWithdrawalReceipt, buildOperationReceipt } from '../helpers/perpsReceipt';

import useLastCallback from '../../../hooks/useLastCallback';
import usePerpsOperationRefresh from '../hooks/usePerpsOperationRefresh';

import Receipt from './Receipt';

interface OwnProps {
  trade: PerpsTradeState;
  asset?: ApiPerpsMarketAsset;
}

interface StateProps {
  operation?: ApiPerpsOperation;
  receipt?: PerpsOperationReceipt;
  fills?: ApiPerpsFill[];
  longOperations?: ApiOperation[];
  snapshotTimestamp?: number;
  currency: PerpsCurrency;
}

function TradeReceipt({
  trade, asset, operation, receipt, fills, longOperations, snapshotTimestamp, currency,
}: OwnProps & StateProps) {
  const {
    cancelPerpsTrade, loadPerpsReceiptDetails, setPerpsTradeStep,
  } = getActions();

  const operationState = operation?.state;
  const fill = useMemo(
    () => operation && findPerpsOperationFill(operation, fills, longOperations), [operation, fills, longOperations],
  );

  usePerpsOperationRefresh(operation, Boolean(fill), longOperations);

  // The fill and the position come with the history and the snapshot, which load after the operation completes
  const operationId = operation?.id;
  const isBalanceWithdrawal = operation?.kind === 'withdraw';
  useEffect(() => {
    if (operationId && operationState !== 'running' && !isBalanceWithdrawal) loadPerpsReceiptDetails({ operationId });
  }, [operationId, operationState, isBalanceWithdrawal, fill, snapshotTimestamp]);

  // The receipt saved with the operation outlives this modal. Until it is saved, the quote of the trade fills its
  // place.
  const quote = receipt?.quote ?? trade.quote;
  const data = useMemo(() => {
    if (operation?.kind === 'withdraw') return buildBalanceWithdrawalReceipt(operation);

    return operation && quote && buildOperationReceipt(operation, quote, asset, {
      fill, position: receipt?.position, details: receipt?.details,
    });
  }, [asset, fill, operation, quote, receipt]);

  const handleStatusClick = useLastCallback(() => {
    setPerpsTradeStep({ step: 'status' });
  });

  if (!data) return undefined;

  return (
    <Receipt
      data={data}
      asset={asset}
      currency={currency}
      onStatusClick={handleStatusClick}
      onClose={cancelPerpsTrade}
    />
  );
}

export default memo(withGlobal<OwnProps>((global, { trade }): StateProps => {
  const accountState = selectCurrentAccountState(global);
  const accountPerps = selectCurrentAccountPerps(global);

  return {
    operation: trade.operationId ? selectCurrentAccountPerpsOperation(global, trade.operationId) : undefined,
    receipt: trade.operationId ? accountState?.perpsReceipts?.[trade.operationId] : undefined,
    fills: accountPerps?.history?.fills,
    longOperations: accountState?.operations,
    snapshotTimestamp: accountPerps?.snapshot?.timestamp,
    currency: selectPerpsCurrency(global),
  };
})(TradeReceipt));
