import type { Ref, RefObject } from 'react';
import type { TeactNode } from '../../../../lib/teact/teact';
import React, { memo, useMemo } from '../../../../lib/teact/teact';

import type { ApiSwapActivity, ApiSwapAsset, ApiTokenWithPrice } from '../../../../api/types';
import type { Account, AppTheme } from '../../../../global/types';
import type { Color as PendingIndicatorColor } from './ActivityStatusIcon';

import { UNKNOWN_TOKEN, WHOLE_PART_DELIMITER } from '../../../../config';
import { resolveSwapAsset } from '../../../../global/helpers';
import { getIsActivityPendingForUser, getShouldSkipSwapWaitingStatus } from '../../../../util/activities';
import { getAssetAmountFractionDigits } from '../../../../util/assetPrecision';
import buildClassName from '../../../../util/buildClassName';
import { formatTime } from '../../../../util/dateFormat';
import { formatCurrencyExtended } from '../../../../util/formatNumber';
import { getLifiReceivedToken } from '../../../../util/swap/lifiHistory';

import useLang from '../../../../hooks/useLang';

import TokenIcon from '../../../common/TokenIcon';
import Button from '../../../ui/Button';
import SensitiveData from '../../../ui/SensitiveData';
import ActivityStatusIcon from './ActivityStatusIcon';

import styles from './Activity.module.scss';

type OwnProps = {
  ref?: Ref<HTMLElement>;
  tokensByTokenId: Record<string, ApiTokenWithPrice> | undefined;
  swapTokensByTokenId: Record<string, ApiSwapAsset> | undefined;
  isLast?: boolean;
  activity: ApiSwapActivity;
  isActive?: boolean;
  className?: string;
  appTheme: AppTheme;
  accountChains: Account['byChain'] | undefined;
  isSensitiveDataHidden?: boolean;
  isFuture?: boolean;
  onClick?: (id: string) => void;
};

const SWAP_HEIGHT = 4; // rem
const CEX_PENDING_STATUSES = new Set(['new', 'waiting', 'confirming', 'exchanging', 'sending', 'hold']);
const CEX_EXPIRED_STATUSES = new Set(['failed', 'expired', 'refunded', 'overdue']);
const ONCHAIN_ERROR_STATUSES = new Set(['expired', 'failed']);

function Swap({
  ref,
  tokensByTokenId,
  swapTokensByTokenId,
  activity,
  isLast,
  isActive,
  className,
  appTheme,
  accountChains,
  isSensitiveDataHidden,
  isFuture,
  onClick,
}: OwnProps) {
  const lang = useLang();

  const {
    id,
    timestamp,
    status,
    from,
    to,
    cex,
  } = activity;

  // TODO: Mark non-swap tokens as unknown in tx list or tx  preview
  const fromToken = useMemo(() => {
    if (!from || !swapTokensByTokenId || !tokensByTokenId) return undefined;

    const prioritySwapToken = resolveSwapAsset(swapTokensByTokenId, from);
    if (!prioritySwapToken) {
      return resolveSwapAsset(tokensByTokenId, from);
    }

    return prioritySwapToken;
  }, [from, swapTokensByTokenId, tokensByTokenId]);

  const toToken = useMemo(() => {
    if (!to || !swapTokensByTokenId || !tokensByTokenId) return getLifiReceivedToken(activity);

    const prioritySwapToken = resolveSwapAsset(swapTokensByTokenId, to);
    if (!prioritySwapToken) {
      return getLifiReceivedToken(activity, resolveSwapAsset(tokensByTokenId, to));
    }

    return getLifiReceivedToken(activity, prioritySwapToken);
  }, [activity, to, swapTokensByTokenId, tokensByTokenId]);

  const fromAmount = Number(activity.fromAmount);
  const toAmount = Number(activity.toAmount);
  const isPending = getIsActivityPendingForUser(activity)
    || CEX_PENDING_STATUSES.has(cex?.status ?? '');
  const isError = ONCHAIN_ERROR_STATUSES.has(status)
    || CEX_EXPIRED_STATUSES.has(cex?.status ?? '');
  const isHold = cex?.status === 'hold';
  function renderIcon() {
    let statusClass: string | undefined = styles.colorSwap;
    let pendingIndicatorColor: PendingIndicatorColor = 'Green';

    if (isError) {
      statusClass = styles.colorNegative;
      pendingIndicatorColor = 'Red';
    } else if (isHold) {
      statusClass = undefined;
      pendingIndicatorColor = 'Gray';
    }

    if (status === 'pending') {
      pendingIndicatorColor = 'Orange';
    }

    return (
      <i className={buildClassName('icon-swap', styles.icon, statusClass)} aria-hidden>
        <ActivityStatusIcon
          isPending={isPending}
          isError={isError}
          color={pendingIndicatorColor}
          appTheme={appTheme}
        />
      </i>
    );
  }

  function renderFromAmount() {
    const statusClass = buildClassName(isError && styles.swapError, isHold && styles.swapHold);

    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        min={5}
        max={10}
        seed={`${timestamp}-from`}
        rows={2}
        cellSize={8}
        align="right"
        className={styles.swapAmountFrom}
        contentClassName={styles.amount}
      >
        <span className={buildClassName(styles.swapSell, statusClass)}>
          {formatCurrencyExtended(
            -Math.abs(fromAmount),
            fromToken?.symbol || UNKNOWN_TOKEN.symbol,
            false,
            getAssetAmountFractionDigits(fromToken ?? {}, Math.abs(fromAmount)),
          )}
        </span>
        {fromToken && (
          <TokenIcon
            token={fromToken}
            size="x-small"
            className={buildClassName(styles.amountTokenIcon, styles.swapFromIcon)}
          />
        )}
      </SensitiveData>
    );
  }

  function renderToAmount() {
    const statusClass = buildClassName(isError && styles.swapError, isHold && styles.swapHold);

    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        min={5}
        max={13}
        seed={`${timestamp}-to`}
        rows={2}
        cellSize={8}
        align="right"
        contentClassName={styles.amount}
        className={styles.swapAmountTo}
      >
        <span className={buildClassName(styles.swapBuy, statusClass)}>
          {formatCurrencyExtended(
            Math.abs(toAmount),
            toToken?.symbol || UNKNOWN_TOKEN.symbol,
            false,
            getAssetAmountFractionDigits(toToken ?? {}, Math.abs(toAmount)),
          )}
        </span>
        {toToken && (
          <TokenIcon
            token={toToken}
            size="x-small"
            className={buildClassName(styles.amountTokenIcon, styles.swapToIcon)}
          />
        )}
      </SensitiveData>
    );
  }

  function renderStatusAndDate() {
    if (isFuture) {
      return <div />;
    }

    const date: string | TeactNode[] = formatTime(timestamp);
    let state = '';
    const cexStatus = cex?.status;

    if (activity.lifi?.outcome === 'refunded') {
      state = lang('Refunded');
    } else if (activity.lifi?.outcome === 'partial') {
      state = lang('Action Partially Completed');
    } else if (cexStatus === 'expired' || cexStatus === 'overdue') {
      state = lang('Expired');
    } else if (cexStatus === 'refunded') {
      state = lang('Refunded');
    } else if (cexStatus === 'hold') {
      state = lang('On Hold');
    } else if (cexStatus === 'failed' || isError) {
      state = lang('Failed');
    } else if (cexStatus === 'waiting' && !getShouldSkipSwapWaitingStatus(activity, accountChains ?? {})) {
      state = lang('Waiting for Payment');
    } else if (isPending) {
      state = lang('In Progress');
    }

    return (
      <div className={buildClassName(styles.date, styles.swapDate)}>
        {state && <span className={styles.subheaderHighlight}>{state}</span>}
        {state && `${WHOLE_PART_DELIMITER}∙${WHOLE_PART_DELIMITER}`}
        {date}
      </div>
    );
  }

  function renderTitle() {
    if (activity.lifi?.outcome === 'partial') return lang('Action Partially Completed');
    if (isHold || isError || isFuture) {
      return lang('$swap_action');
    } else if (isPending) {
      return lang('Swapping');
    }

    return lang('Swapped');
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
      onClick={onClick && (() => onClick(id))}
      isSimple
    >
      {renderIcon()}
      <div className={styles.header}>
        <div className={buildClassName(styles.operationName, isFuture && styles.atMiddle)}>
          {renderTitle()}
        </div>
        {renderFromAmount()}
      </div>
      <div className={buildClassName(styles.subheader, styles.swapSubheader)}>
        {renderStatusAndDate()}
        {renderToAmount()}
      </div>
    </Button>
  );
}

export default memo(Swap);

export function getSwapHeight() {
  return SWAP_HEIGHT;
}
