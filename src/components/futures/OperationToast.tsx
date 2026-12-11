import React, { memo } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsOperation, ApiPerpsOperationKind, ApiPerpsQuote } from '../../api/types';
import type { PerpsUncertainStep } from '../../global/helpers/perps';
import type { PerpsCurrency, PerpsState } from '../../global/types';
import type { LangFn } from '../../util/langProvider';

import {
  findPerpsOperationFill, getPerpsUncertainHintKey, getPerpsUncertainStep, isPerpsNumber, isPerpsTradeFilled,
} from '../../global/helpers/perps';
import {
  selectCurrentAccountState,
  selectPerpsCurrency,
  selectPerpsMarketAsset,
  selectPerpsToastFeedback,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import {
  formatLeverage,
  formatOrderInProgressTitle,
  formatPerpsFeedbackMoney,
  getOperationBannerTitle,
  getPerpsCoinSymbol,
  getSideLabel,
  getUncertainOperationTitle,
  getWithdrawalFailedTitle,
} from './helpers/formatPerps';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Toast from '../ui/Toast';

import styles from './StatusCard.module.scss';

interface StateProps {
  feedback?: PerpsState['feedback'];
  operation?: ApiPerpsOperation;
  quote?: ApiPerpsQuote;
  symbol?: string;
  profitLoss?: string;
  withdrawalAmount?: string;
  /** The step whose outcome is unknown, which the toast tells of as its banner does */
  uncertainStep?: PerpsUncertainStep;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: boolean;
  isHiddenByOthers: boolean;
}

const TITLES = {
  open: ['$perps_toast_opened', 'PerpsToastOpenFailed'],
  close: ['Position Closed', 'PerpsToastCloseFailed'],
  increase: ['$perps_toast_increased', 'PerpsToastIncreaseFailed'],
  reduce: ['$perps_toast_reduced', 'PerpsToastReduceFailed'],
} satisfies Record<Exclude<ApiPerpsOperationKind, 'leverage'>, string[]>;
const ICONS = {
  done: buildClassName('icon-check-circle', styles.done),
  failed: buildClassName('icon-close-filled', styles.failed),
  needsAction: buildClassName('icon-exclamation', styles.needsAction),
};

type ShownToast = Pick<
  StateProps, 'quote' | 'symbol' | 'profitLoss' | 'withdrawalAmount' | 'uncertainStep' | 'isSensitiveDataHidden'
> & {
  feedback: NonNullable<StateProps['feedback']>;
  operation: ApiPerpsOperation;
};

function OperationToast({
  feedback, operation, quote, symbol, profitLoss, withdrawalAmount, uncertainStep, currency, isSensitiveDataHidden,
  isHiddenByOthers,
}: StateProps) {
  const { openPerpsOperation, preparePerpsWithdrawal } = getActions();
  const lang = useLang();
  const isOpen = Boolean(feedback && operation && operation.kind !== 'leverage'
    && (quote || operation.kind === 'withdraw'));
  const rendered = useCurrentOrPrev(
    isOpen ? {
      feedback: feedback!,
      operation: operation!,
      quote,
      symbol,
      profitLoss,
      withdrawalAmount,
      uncertainStep: feedback!.phase === 'failed' ? uncertainStep : undefined,
      isSensitiveDataHidden,
    } : undefined,
    true,
  );

  const handleClick = useLastCallback(() => {
    if (!rendered) return;

    const operationId = rendered.operation.id;
    openPerpsOperation({ operationId });
    // A step waiting for the user opens its confirmation, as the banner's action does
    if (rendered.feedback.phase === 'authorize') preparePerpsWithdrawal({ operationId });
  });

  if (!rendered) return undefined;

  const message = getMessage(lang, rendered, currency);
  if (!message) return undefined;

  const { uncertainStep: shownUncertainStep, feedback: { phase } } = rendered;
  const isAuthorize = phase === 'authorize';

  return (
    <Toast
      isOpen={isOpen && !isHiddenByOthers}
      canOpenDetails
      isPersistent
      icon={ICONS[shownUncertainStep || isAuthorize ? 'needsAction' : phase]}
      message={message}
      description={isAuthorize
        ? lang('$operation_step_authorize')
        : shownUncertainStep && lang(getPerpsUncertainHintKey(shownUncertainStep))}
      onClick={handleClick}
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
  const isFeedbackHidden = Boolean(global.perps.feedback && !feedback);
  const { isSensitiveDataHidden } = global.settings;

  return {
    feedback,
    profitLoss: isSensitiveDataHidden ? undefined : fill?.netPnl ?? fill?.closedPnl,
    withdrawalAmount: isSensitiveDataHidden
      ? undefined : operation?.balanceWithdrawal?.amount ?? operation?.withdrawalAmount,
    uncertainStep: operation && getPerpsUncertainStep(operation, account?.operations),
    operation,
    quote: feedback && account?.perpsReceipts?.[feedback.operationId]?.quote,
    symbol: asset?.symbol,
    currency: selectPerpsCurrency(global),
    isSensitiveDataHidden,
    isHiddenByOthers: isFeedbackHidden || Boolean(global.successToast),
  };
})(OperationToast));

// When a filled close or reduce fails, it is the withdrawal of the USDC to the wallet that failed
function getMessage(
  lang: LangFn,
  {
    feedback: { phase }, operation, quote, symbol, profitLoss, withdrawalAmount, uncertainStep, isSensitiveDataHidden,
  }: ShownToast,
  currency: PerpsCurrency,
) {
  if (operation.kind === 'leverage') return undefined;
  // A step waiting for the user names the order as its banner does
  if (phase === 'authorize') {
    return operation.kind !== 'withdraw' && symbol && quote
      ? formatOrderInProgressTitle(lang, operation.kind, symbol, quote.leverage, quote.side)
      : getOperationBannerTitle(lang, operation, symbol);
  }
  // What may have gone through reads as it did while it ran, as its banner does
  if (uncertainStep) {
    return getUncertainOperationTitle(lang, operation, uncertainStep, { quote, symbol, isSensitiveDataHidden });
  }
  if (operation.kind === 'withdraw' || (phase === 'failed' && isPerpsTradeFilled(operation))) {
    return phase === 'failed' ? getWithdrawalFailedTitle(lang, withdrawalAmount) : lang('PerpsWithdrawalCompleted');
  }
  if (!quote) return undefined;

  const [doneTitle, failedTitle] = TITLES[operation.kind];
  if (phase === 'failed') return lang(failedTitle);
  if (operation.kind === 'close' && isPerpsNumber(profitLoss)) {
    return lang('$perps_toast_closed_pnl', { pnl: formatPerpsFeedbackMoney(profitLoss, currency, true) });
  }

  return lang(doneTitle, {
    position: lang('$perps_feedback_position', {
      asset: symbol ?? getPerpsCoinSymbol(operation.assetId),
      direction: getSideLabel(lang, quote.side),
      leverage: formatLeverage(quote.leverage),
    }),
  });
}
