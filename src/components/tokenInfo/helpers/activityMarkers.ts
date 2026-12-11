import type { UiAddonTransferContext } from '../../../addons';
import type { ApiActivity, ApiFuturesActivity, ApiHistoryList } from '../../../api/types';
import type { UserToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { PlotMarker } from '../sections/Plot';
import type { PlotMarkerDetailsRow } from '../sections/PlotMarkerDetails';

import {
  getIsSwapFailed,
  getSwapTitle,
  getTransactionAmountDisplayMode,
  getTransactionTitle,
  STAKING_TRANSACTION_TYPES,
} from '../../../util/activities';
import { getAssetAmountFractionDigits } from '../../../util/assetPrecision';
import { bigintAbs } from '../../../util/bigint';
import { SECOND } from '../../../util/dateFormat';
import { toDecimal } from '../../../util/decimals';
import { formatCurrencyExtended } from '../../../util/formatNumber';
import { lerp } from '../../../util/math';
import { getUiAddon } from '../../../addons';

/** The activities the chart marks. A perps operation is no trade of the token: the Futures screens show it. */
type MarkedActivity = Exclude<ApiActivity, ApiFuturesActivity>;

export function buildActivityMarkers(
  history: ApiHistoryList,
  activityIds: readonly string[],
  byId: Record<string, ApiActivity>,
  tokenId: string,
): PlotMarker[] {
  const firstTime = history[0][0];
  const markers: PlotMarker[] = [];

  for (const id of activityIds) {
    const activity = byId[id];
    if (!activity) continue;

    const time = activity.timestamp / SECOND;
    if (time < firstTime || !getIsMarked(activity, tokenId)) continue;

    const tone = getIsIncoming(activity, tokenId) ? 'positive' : 'negative';
    markers.push({ key: id, time, price: findPriceAt(history, time), icon: getMarkerIcon(activity, tone), tone });
  }

  return markers;
}

export function buildActivityMarkerRows(
  lang: LangFn,
  activities: ApiActivity[],
  token: UserToken,
  addonTransferData: unknown,
  addonTransferContext: UiAddonTransferContext,
): PlotMarkerDetailsRow[] {
  return activities.flatMap((activity) => (activity.kind === 'perps' ? [] : [{
    key: activity.id,
    time: activity.timestamp,
    title: activity.kind === 'swap'
      ? getSwapTitle(activity, lang)
      : getTransactionTitle(
        activity,
        'past',
        lang,
        false,
        addonTransferData === undefined
          ? undefined
          : getUiAddon()?.activity?.getTransferLabel(activity, addonTransferData, addonTransferContext),
      ),
    amount: formatAmount(activity, token),
    amountTone: getIsIncoming(activity, token.tokenId) ? 'positive' as const : undefined,
  }]));
}

function getIsMarked(activity: ApiActivity, tokenId: string): activity is MarkedActivity {
  if (activity.kind === 'perps') return false;

  if (activity.kind === 'swap') {
    return !getIsSwapFailed(activity)
      && !activity.isCanceled
      && activity.from !== activity.to
      && (activity.from === tokenId || activity.to === tokenId);
  }

  const { type, amount, nft, status } = activity;

  return status !== 'failed'
    && !nft
    && Boolean(amount)
    && activity.tokenId === tokenId
    && (type === undefined || STAKING_TRANSACTION_TYPES.has(type));
}

function getIsIncoming(activity: MarkedActivity, tokenId: string) {
  return activity.kind === 'swap' ? activity.to === tokenId : activity.isIncoming;
}

function getMarkerIcon(activity: MarkedActivity, tone: PlotMarker['tone']) {
  const isIncoming = tone === 'positive';
  if (activity.kind === 'swap') return isIncoming ? 'icon-trend-up' : 'icon-trend-down';
  if (activity.type !== undefined) return 'icon-earn';

  return isIncoming ? 'icon-receive-alt' : 'icon-send-alt';
}

function formatAmount(activity: MarkedActivity, token: UserToken) {
  if (activity.kind === 'swap') {
    const amount = activity.to === token.tokenId
      ? activity.toAmount.replace(/^-/, '')
      : `-${activity.fromAmount.replace(/^-/, '')}`;

    return formatCurrencyExtended(amount, token.symbol, false, getAssetAmountFractionDigits(token, amount));
  }

  const shouldHideSign = getTransactionAmountDisplayMode(activity) === 'noSign';
  const amount = toDecimal(shouldHideSign ? bigintAbs(activity.amount) : activity.amount, token.decimals);

  return formatCurrencyExtended(amount, token.symbol, shouldHideSign, getAssetAmountFractionDigits(token, amount));
}

function findPriceAt(history: ApiHistoryList, time: number) {
  let low = 0;
  let high = history.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (history[middle][0] < time) low = middle + 1;
    else high = middle;
  }

  if (low === history.length) return history[low - 1][1];
  if (low === 0) return history[0][1];

  const [previousTime, previousPrice] = history[low - 1];
  const [nextTime, nextPrice] = history[low];

  return lerp(previousPrice, nextPrice, (time - previousTime) / (nextTime - previousTime));
}
