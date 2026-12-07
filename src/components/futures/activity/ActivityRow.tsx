import React, { memo } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { getPerpsFillKey } from '../../../global/helpers/perps';
import buildClassName from '../../../util/buildClassName';
import { formatChartDate, formatDayAndTime } from '../../../util/dateFormat';
import {
  formatLeverageDirection,
  formatPerpsMoneyRounded,
  formatPerpsSignedMoneyRounded,
  formatPerpsUsdc,
  getOperationBannerTitle,
  getPerpsPnlCaptionKey,
  getPerpsValueTone,
  getSideLabel,
} from '../helpers/formatPerps';
import { PERPS_ROW_AMOUNT_MASK } from '../helpers/sensitiveDataMasks';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import SensitiveData from '../../ui/SensitiveData';

import styles from './ActivityRow.module.scss';

interface OwnProps {
  fill: ApiPerpsFill;
  asset?: ApiPerpsMarketAsset;
  /** Leverage of the row. The fill carries the journal value; the list adds the reviewed quote when that is missing. */
  leverage?: number;
  currency: PerpsCurrency;
  isSensitiveDataHidden?: true;
  onClick: (fill: ApiPerpsFill) => void;
}

const FillAmount = memo(function FillAmount({
  fill, currency, isSensitiveDataHidden, className,
}: Pick<OwnProps, 'fill' | 'currency' | 'isSensitiveDataHidden'> & { className: string }) {
  const lang = useLang();

  return (
    <SensitiveData
      isActive={isSensitiveDataHidden}
      {...PERPS_ROW_AMOUNT_MASK}
      seed={String(fill.time)}
      align="right"
      className={className}
    >
      {renderFillAmount(fill, currency, lang)}
    </SensitiveData>
  );
});

function ActivityRow({
  fill, asset, leverage, currency, isSensitiveDataHidden, onClick,
}: OwnProps) {
  const lang = useLang();

  const handleClick = useLastCallback(() => {
    onClick(fill);
  });

  const symbol = asset?.symbol ?? fill.coin;
  const badge = getFillBadge(lang, fill, leverage ?? fill.leverage);

  return (
    <button type="button" className={styles.row} onClick={handleClick}>
      <span
        className={buildClassName(
          styles.icon,
          (fill.eventKind === 'liquidated' || fill.isPartialLiquidation || fill.status === 'failed')
          && styles.iconLiquidated,
        )}
        aria-hidden
      >
        <i className={getIconGlyph(fill)} />
      </span>
      <span className={styles.text}>
        <span className={styles.titleRow}>
          <span className={styles.title}>{getFillTitle(lang, fill, symbol)}</span>
          {badge && <span className={styles.badge}>{badge}</span>}
        </span>
        <span className={styles.date}>{formatDayAndTime(lang, fill.time)}</span>
      </span>
      <span className={styles.amountColumn}>
        <FillAmount
          fill={fill}
          currency={currency}
          isSensitiveDataHidden={isSensitiveDataHidden}
          className={styles.amount}
        />
        {fill.status !== 'failed' && (
          <span className={styles.amountDetail}>
            {lang(isRealizingPnl(fill) ? getPerpsPnlCaptionKey(fill.netPnl) : 'Trade Size')}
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

  const isSingle = fills.length === 1;

  return (
    <>
      {isSingle && <span className={styles.compactTime}>{formatChartDate(lang.code!, fills[0].time)}</span>}
      {fills.map((fill) => (
        <span key={getPerpsFillKey(fill)} className={styles.compactRow}>
          <span className={styles.text}>
            <span className={buildClassName(styles.title, styles.compactTitle)}>
              {getFillTitle(lang, fill, symbol)}
            </span>
            {!isSingle && <span className={styles.date}>{formatChartDate(lang.code!, fill.time)}</span>}
          </span>
          <FillAmount
            fill={fill}
            currency={currency}
            isSensitiveDataHidden={isSensitiveDataHidden}
            className={buildClassName(styles.amount, styles.compactAmount)}
          />
        </span>
      ))}
    </>
  );
}

export const OperationActivityRow = memo(function OperationActivityRow({
  operation, isSensitiveDataHidden,
}: { operation: ApiPerpsOperation; isSensitiveDataHidden?: true }) {
  const { openPerpsOperation } = getActions();
  const lang = useLang();
  const handleClick = useLastCallback(() => openPerpsOperation({ operationId: operation.id }));
  const isWithdrawal = operation.kind === 'withdraw';
  const isFailed = operation.state === 'failed';
  const amount = operation.balanceWithdrawal?.receiveAmount ?? operation.withdrawalAmount;

  return (
    <button type="button" className={styles.row} onClick={handleClick}>
      <span className={styles.icon} aria-hidden>
        <i className={isFailed ? 'icon-exclamation' : 'icon-send-alt'} />
      </span>
      <span className={styles.text}>
        <span className={styles.titleRow}>
          <span className={styles.title}>{getOperationBannerTitle(lang, operation)}</span>
          {isFailed && <span className={styles.badge}>{lang('Failed')}</span>}
        </span>
        <span className={styles.date}>{formatDayAndTime(lang, operation.createdAt)}</span>
      </span>
      {isWithdrawal && amount !== undefined && (
        <SensitiveData
          isActive={isSensitiveDataHidden}
          {...PERPS_ROW_AMOUNT_MASK}
          seed={operation.id}
          align="right"
          className={styles.amount}
        >
          {formatPerpsUsdc(amount)}
        </SensitiveData>
      )}
    </button>
  );
});

export default memo(ActivityRow);

// A reduce, a close or a liquidation shows the profit or the loss it realized, and other trades show their size, as on
// iOS. The collateral before and after a trade shows in its receipt.
function renderFillAmount(fill: ApiPerpsFill, currency: PerpsCurrency, lang: LangFn) {
  if (fill.status === 'failed') {
    return <span className={styles.negative}>{lang('Failed')}</span>;
  }
  if (!isRealizingPnl(fill)) return formatPerpsMoneyRounded(fill.notional, currency);

  const tone = getPerpsValueTone(fill.netPnl);

  return (
    <span className={tone && styles[tone]}>
      {formatPerpsSignedMoneyRounded(fill.netPnl, currency)}
    </span>
  );
}

function isRealizingPnl({ eventKind }: ApiPerpsFill) {
  return eventKind === 'reduced' || eventKind === 'closed' || eventKind === 'liquidated';
}

/** The leverage and the side of the position, as in "5x Long". A trade without the leverage shows only the side. */
function getFillBadge(lang: LangFn, { positionSide }: ApiPerpsFill, leverage?: number) {
  if (!positionSide) return undefined;

  return leverage ? formatLeverageDirection(lang, leverage, positionSide) : getSideLabel(lang, positionSide);
}

function getFillTitle(lang: LangFn, fill: ApiPerpsFill, symbol: string) {
  if (!fill.eventKind) return symbol;

  const key = fill.isPartialLiquidation
    ? '$perps_activity_partially_liquidated'
    : `$perps_activity_${fill.eventKind}`;
  return lang(key, { asset: symbol }) as string;
}

function getIconGlyph({ eventKind, isPartialLiquidation, status }: ApiPerpsFill) {
  if (status === 'failed' || isPartialLiquidation) return 'icon-exclamation';
  switch (eventKind) {
    case 'liquidated':
      return 'icon-exclamation';
    case 'reduced':
    case 'closed':
      return 'icon-receive-alt';
    default:
      return 'icon-send-alt';
  }
}
