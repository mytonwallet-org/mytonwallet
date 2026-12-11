import React, { memo } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation, ApiPerpsQuote } from '../../../api/types';
import type { PerpsUncertainStep } from '../../../global/helpers/perps';
import type { AppTheme, PerpsCurrency } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { getPerpsFillKey, getPerpsUncertainHintKey } from '../../../global/helpers/perps';
import buildClassName from '../../../util/buildClassName';
import { formatDayAndTime } from '../../../util/dateFormat';
import {
  formatLeverageDirection,
  formatPerpsMoneyRounded,
  formatPerpsSignedMoneyRounded,
  formatPerpsUsdc,
  getFillActivityTitle,
  getOperationActivityTitle,
  getPerpsPnlCaptionKey,
  getPerpsValueTone,
  getSideLabel,
} from '../helpers/formatPerps';
import { getPerpsFillInvested, getPerpsQuoteInvested } from '../helpers/perpsActivity';
import { PERPS_ROW_AMOUNT_MASK } from '../helpers/sensitiveDataMasks';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TokenLabel from '../../common/TokenLabel';
import ActivityStatusIcon from '../../main/sections/Content/ActivityStatusIcon';
import PlotMarkerDetails from '../../tokenInfo/sections/PlotMarkerDetails';
import SensitiveData from '../../ui/SensitiveData';

import styles from './ActivityRow.module.scss';

interface OwnProps {
  fill: ApiPerpsFill;
  asset?: ApiPerpsMarketAsset;
  /** Leverage of the row. The fill carries the journal value; the list adds the reviewed quote when that is missing. */
  leverage?: number;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  appTheme: AppTheme;
  onClick: (fill: ApiPerpsFill) => void;
}

interface FillAmountText {
  text: string;
  tone?: 'positive' | 'negative';
}

const FillAmount = memo(function FillAmount({
  fill, currency, isSensitiveDataHidden, className,
}: Pick<OwnProps, 'fill' | 'currency' | 'isSensitiveDataHidden'> & { className: string }) {
  return (
    <SensitiveData
      isActive={isSensitiveDataHidden}
      {...PERPS_ROW_AMOUNT_MASK}
      seed={String(fill.time)}
      align="right"
      className={className}
    >
      {renderFillAmount(fill, currency)}
    </SensitiveData>
  );
});

function ActivityRow({
  fill, asset, leverage, currency, isSensitiveDataHidden, appTheme, onClick,
}: OwnProps) {
  const lang = useLang();

  const handleClick = useLastCallback(() => {
    onClick(fill);
  });

  const symbol = asset?.symbol ?? fill.coin;
  const badge = getFillBadge(lang, fill, leverage ?? fill.leverage);
  const isFailed = fill.status === 'failed';

  return (
    <button type="button" className={styles.row} onClick={handleClick}>
      <span
        className={buildClassName(
          styles.icon,
          (fill.eventKind === 'liquidated' || fill.isPartialLiquidation || isFailed) && styles.iconRed,
        )}
        aria-hidden
      >
        <i className={getIconGlyph(fill)} />
        {isFailed && <ActivityStatusIcon isError appTheme={appTheme} />}
      </span>
      <span className={styles.text}>
        <span className={styles.titleRow}>
          <span className={styles.title}>{getFillActivityTitle(lang, fill, symbol)}</span>
          {badge && <TokenLabel label={badge} />}
        </span>
        {renderStateAndDate(lang, fill.time, isFailed ? lang('Failed') : undefined)}
      </span>
      <span className={styles.amountColumn}>
        <FillAmount
          fill={fill}
          currency={currency}
          isSensitiveDataHidden={isSensitiveDataHidden}
          className={styles.amount}
        />
        {/* The caption tells a profit from a loss, so it hides with the amount */}
        {fill.status !== 'failed' && !(isSensitiveDataHidden && isRealizingPnl(fill)) && (
          <span className={styles.amountDetail}>
            {lang(getFillCaptionKey(fill))}
          </span>
        )}
      </span>
    </button>
  );
}

export function CompactActivityList({
  fills, asset, currency, isSensitiveDataHidden,
}: Pick<OwnProps, 'asset' | 'currency' | 'isSensitiveDataHidden'> & { fills: ApiPerpsFill[] }) {
  const lang = useLang();
  const symbol = asset?.symbol ?? fills[0].coin;

  return (
    <PlotMarkerDetails
      rows={fills.map((fill) => {
        const { text, tone } = getFillAmount(fill, currency, lang);

        return {
          key: getPerpsFillKey(fill),
          time: fill.time,
          title: getFillActivityTitle(lang, fill, symbol),
          amount: text,
          amountTone: tone,
        };
      })}
      isSensitiveDataHidden={isSensitiveDataHidden}
    />
  );
}

export const OperationActivityRow = memo(function OperationActivityRow({
  operation, quote, symbol, currency, isSensitiveDataHidden, uncertainStep, appTheme,
}: {
  operation: ApiPerpsOperation;
  quote?: ApiPerpsQuote;
  symbol?: string;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  /** The step that stopped where what it did may have gone through, so the row tells where to look, not that it failed */
  uncertainStep?: PerpsUncertainStep;
  appTheme: AppTheme;
}) {
  const { openPerpsOperation } = getActions();
  const lang = useLang();
  const handleClick = useLastCallback(() => openPerpsOperation({ operationId: operation.id }));
  const isWithdrawal = operation.kind === 'withdraw';
  const isFailed = operation.state === 'failed' && !uncertainStep;
  const isPending = !isFailed && !uncertainStep && operation.state !== 'completed';
  const phase = isFailed ? 'failed' : isPending ? 'underWay' : 'done';
  const state = uncertainStep ? lang(getPerpsUncertainHintKey(uncertainStep))
    : isFailed ? lang('Failed') : isPending ? lang('In Progress') : undefined;
  // A reduce or a close shows what its review expects to reach the wallet, as on iOS and Android, until its trade
  // tells the profit or the loss
  const isClosing = isReceiving(operation);
  const invested = !isWithdrawal && quote ? getPerpsQuoteInvested(quote) : undefined;
  const amount = isWithdrawal
    ? (operation.balanceWithdrawal?.receiveAmount ?? operation.withdrawalAmount)
    : isClosing ? quote?.estimatedReceiveAmount : invested ?? quote?.notional;
  const badge = quote && !isWithdrawal
    ? formatLeverageDirection(lang, quote.leverage, quote.side)
    : undefined;

  return (
    <button type="button" className={styles.row} onClick={handleClick}>
      <span className={buildClassName(styles.icon, isFailed && styles.iconRed)} aria-hidden>
        <i className={isReceiving(operation) ? 'icon-receive-alt' : 'icon-send-alt'} />
        <ActivityStatusIcon isPending={isPending} isError={isFailed} appTheme={appTheme} />
      </span>
      <span className={styles.text}>
        <span className={styles.titleRow}>
          <span className={styles.title}>
            {getOperationActivityTitle(lang, operation, symbol, phase, Boolean(uncertainStep))}
          </span>
          {badge && <TokenLabel label={badge} />}
        </span>
        {renderStateAndDate(lang, operation.createdAt, state)}
      </span>
      {amount !== undefined && (
        <span className={styles.amountColumn}>
          <SensitiveData
            isActive={isSensitiveDataHidden}
            {...PERPS_ROW_AMOUNT_MASK}
            seed={operation.id}
            align="right"
            className={styles.amount}
          >
            {isWithdrawal ? formatPerpsUsdc(amount) : formatPerpsMoneyRounded(amount, currency)}
          </SensitiveData>
          {!isWithdrawal && !isClosing && (
            <span className={styles.amountDetail}>{lang(invested !== undefined ? 'Invested' : 'Trade Size')}</span>
          )}
        </span>
      )}
    </button>
  );
});

function renderStateAndDate(lang: LangFn, time: number, state?: string) {
  return (
    <span className={styles.date}>
      {state && <span className={styles.state}>{state}</span>}
      {state && ' ∙ '}
      {formatDayAndTime(lang, time)}
    </span>
  );
}

function isReceiving({ kind }: ApiPerpsOperation) {
  return kind === 'reduce' || kind === 'close';
}

export default memo(ActivityRow);

function renderFillAmount(fill: ApiPerpsFill, currency: PerpsCurrency) {
  if (fill.status === 'failed') return formatPerpsMoneyRounded(fill.notional, currency);

  const { text, tone } = getTradeAmount(fill, currency);

  return tone ? <span className={styles[tone]}>{text}</span> : text;
}

function getFillAmount(fill: ApiPerpsFill, currency: PerpsCurrency, lang: LangFn): FillAmountText {
  if (fill.status === 'failed') return { text: lang('Failed'), tone: 'negative' };

  return getTradeAmount(fill, currency);
}

// A reduce, a close or a liquidation shows the profit or the loss it realized, and other trades show what they put in,
// as on iOS. The collateral before and after a trade shows in its receipt.
function getTradeAmount(fill: ApiPerpsFill, currency: PerpsCurrency): FillAmountText {
  if (!isRealizingPnl(fill)) {
    return { text: formatPerpsMoneyRounded(getPerpsFillInvested(fill) ?? fill.notional, currency) };
  }

  return { text: formatPerpsSignedMoneyRounded(fill.netPnl, currency), tone: getPerpsValueTone(fill.netPnl) };
}

function getFillCaptionKey(fill: ApiPerpsFill) {
  if (isRealizingPnl(fill)) return getPerpsPnlCaptionKey(fill.netPnl);

  return getPerpsFillInvested(fill) !== undefined ? 'Invested' : 'Trade Size';
}

function isRealizingPnl({ eventKind }: ApiPerpsFill) {
  return eventKind === 'reduced' || eventKind === 'closed' || eventKind === 'liquidated';
}

/** The leverage and the side of the position, as in "5x Long". A trade without the leverage shows only the side. */
function getFillBadge(lang: LangFn, { positionSide }: ApiPerpsFill, leverage?: number) {
  if (!positionSide) return undefined;

  return leverage ? formatLeverageDirection(lang, leverage, positionSide) : getSideLabel(lang, positionSide);
}

function getIconGlyph({ eventKind, isPartialLiquidation }: ApiPerpsFill) {
  // A reduction a liquidation forced shows as a liquidation, as the whole one does
  if (isPartialLiquidation) return 'icon-exclamation-mark';
  switch (eventKind) {
    case 'liquidated':
      return 'icon-exclamation-mark';
    case 'reduced':
    case 'closed':
      return 'icon-receive-alt';
    default:
      return 'icon-send-alt';
  }
}
