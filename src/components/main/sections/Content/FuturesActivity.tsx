import type { Ref, RefObject } from 'react';
import React, { memo, useMemo } from '../../../../lib/teact/teact';

import type { ApiFuturesActivity, ApiPerpsMarketAsset, ApiTokenWithPrice } from '../../../../api/types';
import type { AppTheme, PerpsCurrency } from '../../../../global/types';
import type { LangFn } from '../../../../util/langProvider';
import type { Color as PendingIndicatorColor } from './ActivityStatusIcon';

import { UNKNOWN_TOKEN, WHOLE_PART_DELIMITER } from '../../../../config';
import { getPerpsAssetIdSymbol } from '../../../../global/helpers/perps';
import { getHasFuturesWalletLeg, getIsActivityPendingForUser } from '../../../../util/activities';
import { getAssetAmountFractionDigits } from '../../../../util/assetPrecision';
import buildClassName from '../../../../util/buildClassName';
import { formatTime } from '../../../../util/dateFormat';
import { formatCurrencyExtended } from '../../../../util/formatNumber';
import { buildPerpsToken } from '../../../futures/helpers/buildPerpsSections';
import {
  formatPerpsMoney, formatPositionLabel, getPerpsPnlCaptionKey, getPerpsValueTone, getSideLabel,
} from '../../../futures/helpers/formatPerps';

import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import TokenIcon from '../../../common/TokenIcon';
import Button from '../../../ui/Button';
import SensitiveData from '../../../ui/SensitiveData';
import ActivityStatusIcon from './ActivityStatusIcon';

import styles from './Activity.module.scss';

type OwnProps = {
  ref?: Ref<HTMLElement>;
  activity: ApiFuturesActivity;
  tokensByTokenId: Record<string, ApiTokenWithPrice> | undefined;
  /** The perps catalogue, which names the market of the trade. It may not be loaded on the wallet screen. */
  perpsAssetsById?: Record<string, ApiPerpsMarketAsset>;
  /** The currency the P&L shows in, the base currency of the user as on the Futures screens (`selectPerpsCurrency`) */
  perpsCurrency?: PerpsCurrency;
  isLast?: boolean;
  isActive?: boolean;
  className?: string;
  appTheme: AppTheme;
  isSensitiveDataHidden?: boolean;
  isFuture?: boolean;
  onClick?: (id: string) => void;
};

const FUTURES_ACTIVITY_HEIGHT = 4; // rem
const DETAILS_DELIMITER = `${WHOLE_PART_DELIMITER}∙${WHOLE_PART_DELIMITER}`;

/**
 * What the row is called: the trade the wallet asked for, or the bare transfer when it funds or settles no trade.
 * The keys name the operation, where `Open Position` and its siblings are the captions of the buttons that start it.
 */
const OPERATION_TITLE_KEYS: Record<NonNullable<ApiFuturesActivity['operation']>['kind'], string> = {
  open: '$futures_operation_open',
  increase: '$futures_operation_increase',
  reduce: '$futures_operation_reduce',
  close: '$futures_operation_close',
  leverage: '$futures_operation_leverage',
  liquidate: 'Position Liquidated',
};

/**
 * A perps operation that moves the wallet's money. It reads as the operation the user asked for from the first
 * moment, and shows the amount the wallet sends or receives while there is, or may still be, such a transfer.
 * Under it stand the market of the trade, and what a reduce or a close realized.
 */
function FuturesActivity({
  ref,
  activity,
  tokensByTokenId,
  perpsAssetsById,
  perpsCurrency,
  isLast,
  isActive,
  className,
  appTheme,
  isSensitiveDataHidden,
  isFuture,
  onClick,
}: OwnProps) {
  const lang = useLang();

  const {
    id, timestamp, status, direction, tokenId, operation,
  } = activity;
  const token = tokensByTokenId?.[tokenId];
  const amount = Number(activity.amount);
  const isIncoming = direction === 'withdraw';
  const isPending = getIsActivityPendingForUser(activity);
  const isError = status === 'failed' || status === 'expired';
  const hasWalletLeg = getHasFuturesWalletLeg(activity);

  const futuresAsset = operation && perpsAssetsById?.[operation.assetId];
  const futuresSymbol = operation && (futuresAsset?.symbol ?? getPerpsAssetIdSymbol(operation.assetId));
  // The icon of the market comes with the perps catalogue. Until that loads, the icon shows the ticker's letter.
  const futuresToken = useMemo(() => {
    if (!operation || !futuresSymbol) return undefined;

    return buildPerpsToken(futuresAsset ?? { id: operation.assetId, symbol: futuresSymbol, chain: 'hyperliquid' });
  }, [operation, futuresAsset, futuresSymbol]);

  const handleClick = useLastCallback(() => onClick!(id));

  function renderIcon() {
    let colorClass = isIncoming ? styles.colorIn : styles.colorOut;
    let pendingIndicatorColor: PendingIndicatorColor = isIncoming ? 'Green' : 'Gray';

    if (isError) {
      colorClass = styles.colorNegative;
      pendingIndicatorColor = 'Red';
    }

    return (
      <i
        className={buildClassName(styles.icon, isIncoming ? 'icon-can-out' : 'icon-can-in', colorClass)}
        aria-hidden
      >
        <ActivityStatusIcon
          isPending={isPending}
          isError={isError}
          color={pendingIndicatorColor}
          appTheme={appTheme}
        />
      </i>
    );
  }

  function renderAmount() {
    if (!hasWalletLeg || !Number.isFinite(amount)) return undefined;

    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        min={5}
        max={13}
        seed={timestamp.toString()}
        rows={2}
        cellSize={8}
        align="right"
        contentClassName={buildClassName(styles.amount, isIncoming && !isError && styles.colorIn)}
      >
        {formatCurrencyExtended(
          isIncoming ? Math.abs(amount) : -Math.abs(amount),
          token?.symbol || UNKNOWN_TOKEN.symbol,
          false,
          getAssetAmountFractionDigits(token ?? {}, Math.abs(amount)),
        )}
        {token && <TokenIcon token={token} size="x-small" className={styles.amountTokenIcon} />}
      </SensitiveData>
    );
  }

  // The market of the trade, then how far the operation is and when it was made, as a transfer names its address
  function renderMarketAndDate() {
    const state = isError ? lang('Failed') : '';
    const details = [state, isFuture ? '' : formatTime(timestamp)].filter(Boolean).join(DETAILS_DELIMITER);

    return (
      <div className={styles.futuresMarket}>
        {futuresToken && <TokenIcon token={futuresToken} size="x-small" className={styles.futuresAssetIcon} />}
        <div className={styles.date}>
          {operation && futuresSymbol && (
            <span className={styles.subheaderHighlight}>
              {operation.leverage !== undefined
                ? formatPositionLabel(lang, futuresSymbol, operation.leverage, operation.side)
                : `${futuresSymbol} ${getSideLabel(lang, operation.side)}`}
            </span>
          )}
          {operation && details && DETAILS_DELIMITER}
          {details}
        </div>
      </div>
    );
  }

  // What a reduce or a close realized, named as a profit or a loss: a bare signed amount under the transfer would
  // read as its value in the base currency
  function renderRealizedPnl() {
    const realizedPnl = operation?.realizedPnl;
    const tone = getPerpsValueTone(realizedPnl);
    if (!realizedPnl || !tone || !perpsCurrency) return undefined;

    const unsignedPnl = realizedPnl.replace(/^-/, '');

    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        min={3}
        max={5}
        seed={`${timestamp}-pnl`}
        rows={2}
        cellSize={8}
        align="right"
        contentClassName={buildClassName(
          styles.baseCurrencyAmount,
          tone === 'positive' ? styles.futuresProfit : styles.futuresLoss,
        )}
      >
        {`${lang(getPerpsPnlCaptionKey(realizedPnl))} ${formatPerpsMoney(unsignedPnl, perpsCurrency)}`}
      </SensitiveData>
    );
  }

  return (
    <Button
      ref={ref as RefObject<HTMLButtonElement>}
      className={buildClassName(
        styles.item,
        isLast && styles.itemLast,
        isActive && styles.active,
        onClick && styles.interactive,
        className,
      )}
      onClick={onClick ? handleClick : undefined}
      isSimple
    >
      {renderIcon()}
      <div className={styles.header}>
        <div className={buildClassName(styles.operationName, isFuture && styles.atMiddle)}>
          {getFuturesActivityTitle(lang, activity)}
        </div>
        {renderAmount()}
      </div>
      <div className={styles.subheader}>
        {renderMarketAndDate()}
        {renderRealizedPnl()}
      </div>
    </Button>
  );
}

export default memo(FuturesActivity);

export function getFuturesActivityHeight() {
  return FUTURES_ACTIVITY_HEIGHT;
}

function getFuturesActivityTitle(lang: LangFn, { operation, direction }: ApiFuturesActivity) {
  if (operation) return lang(OPERATION_TITLE_KEYS[operation.kind]);

  return lang(direction === 'deposit' ? 'Futures Deposit' : 'Futures Withdrawal');
}
