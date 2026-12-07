import React, { memo } from '../../lib/teact/teact';
import { withGlobal } from '../../global';

import type { ApiPerpsOperation, ApiPerpsOperationKind, ApiPerpsQuote } from '../../api/types';
import type { PerpsCurrency, PerpsState } from '../../global/types';

import { findPerpsOperationFill, isPerpsNumber } from '../../global/helpers/perps';
import {
  selectCurrentAccountState,
  selectPerpsBannerOperation,
  selectPerpsCurrency,
  selectPerpsMarketAsset,
  selectPerpsToastFeedback,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { formatLeverage, formatPerpsFeedbackMoney, getSideLabel } from './helpers/formatPerps';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';

import Spinner from '../ui/Spinner';
import Toast from '../ui/Toast';

import styles from './StatusCard.module.scss';

interface StateProps {
  feedback?: PerpsState['feedback'];
  operation?: ApiPerpsOperation;
  quote?: ApiPerpsQuote;
  assetName?: string;
  profitLoss?: string;
  currency: PerpsCurrency;
  shouldHideImmediately: boolean;
}

const TITLES = {
  open: ['$perps_toast_opening', '$perps_toast_opened', 'PerpsToastOpenFailed'],
  close: ['$perps_toast_closing', 'Position Closed', 'PerpsToastCloseFailed'],
  increase: ['$perps_toast_increasing', '$perps_toast_increased', 'PerpsToastIncreaseFailed'],
  reduce: ['$perps_toast_reducing', '$perps_toast_reduced', 'PerpsToastReduceFailed'],
} satisfies Record<Exclude<ApiPerpsOperationKind, 'leverage'>, string[]>;
const SETTLED_ICONS = {
  done: buildClassName('icon-check-circle', styles.done),
  failed: buildClassName('icon-exclamation', styles.warning),
};

function OperationToast({
  feedback, operation, quote, assetName, profitLoss, currency, shouldHideImmediately,
}: StateProps) {
  const lang = useLang();
  const isOpen = Boolean(feedback && operation && quote);
  const rendered = useCurrentOrPrev(isOpen ? { feedback, operation, quote, assetName, profitLoss } : undefined, true);
  if (shouldHideImmediately || !rendered?.feedback || !rendered.operation || !rendered.quote
    || rendered.operation.kind === 'withdraw' || rendered.operation.kind === 'leverage') {
    return undefined;
  }

  const { operation: shownOperation, quote: shownQuote, feedback: { phase } } = rendered;
  const isRunning = phase === 'running';
  const titles = TITLES[rendered.operation.kind];
  const position = lang('$perps_feedback_position', {
    asset: rendered.assetName ?? shownOperation.assetId,
    direction: getSideLabel(lang, shownQuote.side),
    leverage: formatLeverage(shownQuote.leverage),
  });
  let message;
  if (isRunning) {
    message = lang(titles[0], { position });
  } else if (phase === 'failed') {
    message = lang(titles[2]);
  } else if (shownOperation.kind === 'close' && isPerpsNumber(rendered.profitLoss)) {
    message = lang('$perps_toast_closed_pnl', { pnl: formatPerpsFeedbackMoney(rendered.profitLoss, currency, true) });
  } else {
    message = lang(titles[1], { position });
  }

  return (
    <Toast
      isOpen={isOpen}
      isPersistent
      icon={isRunning ? undefined : SETTLED_ICONS[phase]}
      iconContent={isRunning ? <Spinner className={styles.toastSpinner} /> : undefined}
      message={message}
    />
  );
}

export default memo(withGlobal((global): StateProps => {
  const feedback = selectPerpsToastFeedback(global);
  const account = selectCurrentAccountState(global);
  const operation = feedback && account?.perpsOperations?.[feedback.operationId];
  const asset = operation && selectPerpsMarketAsset(global, operation.assetId);
  const fill = operation?.kind === 'close' && feedback?.phase === 'done'
    ? findPerpsOperationFill(operation, account?.perps?.history?.fills) : undefined;
  // Feedback the toast may not show here: another wallet's, or a failure that Futures shows on its banner
  const isFeedbackHidden = Boolean(global.perps.feedback && !feedback);

  return {
    feedback,
    profitLoss: global.settings.isSensitiveDataHidden ? undefined : fill?.netPnl ?? fill?.closedPnl,
    operation,
    quote: feedback && account?.perpsReceipts?.[feedback.operationId]?.quote,
    assetName: asset?.displayName || asset?.symbol,
    currency: selectPerpsCurrency(global),
    shouldHideImmediately: Boolean(selectPerpsBannerOperation(global)) || isFeedbackHidden,
  };
})(OperationToast));
