import React, { memo, useEffect, useMemo, useState } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type {
  ApiActivity, ApiBaseCurrency, ApiPriceHistoryPeriod, ApiTokenWithPrice,
} from '../../../api/types';
import type {
  Account, PriceHistoryBackfillPeriods, PriceHistoryPeriods, TokenChartMode, UserToken,
} from '../../../global/types';
import type { TokenBalanceChange } from '../helpers/resolveBalanceChange';
import type { PlotAnnotations } from './Plot';

import { DEFAULT_PRICE_CURRENCY } from '../../../config';
import { filterActivityIds } from '../../../global/helpers';
import {
  selectAccounts,
  selectActivityHistoryIds,
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectIsFuturesDisabled,
} from '../../../global/selectors';
import { isNetWorthChartAvailable } from '../../../util/assets/netWorth';
import { SECOND } from '../../../util/dateFormat';
import { getShortCurrencySymbol } from '../../../util/formatNumber';
import getTestId from '../../../util/getTestId';
import { vibrate } from '../../../util/haptics';
import { MEMO_EMPTY_ARRAY } from '../../../util/memo';
import { DEFAULT_PRICE_HISTORY_PERIOD } from '../../../util/priceHistory';
import { IS_IOS } from '../../../util/windowEnvironment';
import { getUiAddon } from '../../../addons';
import { buildActivityMarkerRows, buildActivityMarkers } from '../helpers/activityMarkers';
import { findInitialPoint } from '../helpers/findInitialPoint';
import { resolveBalanceChange } from '../helpers/resolveBalanceChange';
import { resolveChartChange } from '../helpers/resolveChartChange';

import useInterval from '../../../hooks/useInterval';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useSyncEffect from '../../../hooks/useSyncEffect';

import ChartCard from './ChartCard';
import PlotMarkerDetails from './PlotMarkerDetails';

interface OwnProps {
  token: UserToken;
  chartMode: TokenChartMode;
  isActive?: boolean;
  className?: string;
  onChartModeChange: (mode: TokenChartMode) => void;
  onBalanceChangeUpdate: (change: TokenBalanceChange) => void;
}

interface StateProps {
  period: ApiPriceHistoryPeriod;
  baseCurrency: ApiBaseCurrency;
  backendPercentChange24h?: number;
  historyPeriods?: PriceHistoryPeriods;
  restoredHistoryPeriods?: PriceHistoryPeriods;
  backfillPeriods?: PriceHistoryBackfillPeriods;
  netWorthHistoryPeriods?: PriceHistoryPeriods;
  hasTokenChainWallet: boolean;
  apiToken?: ApiTokenWithPrice;
  activityIds?: string[];
  activitiesById?: Record<string, ApiActivity>;
  tokensByTokenId: Record<string, ApiTokenWithPrice>;
  areTinyTransfersHidden?: boolean;
  alwaysShownItemIds?: string[];
  isFuturesDisabled: boolean;
  isSensitiveDataHidden?: boolean;
  addonTransferData?: unknown;
  accounts?: Record<string, Account>;
}

// An open chart keeps polling the price, at the same cadence as the native apps
const REFRESH_INTERVAL = 15 * SECOND;

const NO_SELECTION = -1;

function Chart({
  token,
  chartMode,
  isActive,
  className,
  period,
  baseCurrency,
  backendPercentChange24h,
  historyPeriods,
  restoredHistoryPeriods,
  backfillPeriods,
  netWorthHistoryPeriods,
  hasTokenChainWallet,
  apiToken,
  activityIds,
  activitiesById,
  tokensByTokenId,
  areTinyTransfersHidden,
  alwaysShownItemIds,
  isFuturesDisabled,
  isSensitiveDataHidden,
  addonTransferData,
  accounts,
  onChartModeChange,
  onBalanceChangeUpdate,
}: OwnProps & StateProps) {
  const { loadPriceHistory, loadTokenNetWorthHistory, setCurrentTokenPeriod } = getActions();
  const lang = useLang();

  const [selectedIndex, setSelectedIndex] = useState(NO_SELECTION);

  const { tokenId, symbol } = token;
  // If the base currency equals the token, the chart would be a flat line, so it falls back to USD.
  // A currency code and a token tokenId never match directly, so the symbols are compared.
  const chartCurrency = getShortCurrencySymbol(baseCurrency) === symbol ? DEFAULT_PRICE_CURRENCY : baseCurrency;
  const currencySymbol = getShortCurrencySymbol(chartCurrency);

  // Net worth history is loaded by the wallet address, so it exists only when the account has a wallet in the
  // token's network
  const canSwitchMode = hasTokenChainWallet && isNetWorthChartAvailable(token);
  const isNetWorthMode = chartMode === 'netWorth' && canSwitchMode;
  const sessionHistory = isNetWorthMode ? netWorthHistoryPeriods?.[period] : historyPeriods?.[period];
  const restoredHistory = isNetWorthMode ? undefined : restoredHistoryPeriods?.[period];
  // A restored series ends with an old price, so the price, change and balance wait until this session loads one
  const isRestored = !sessionHistory?.length && Boolean(restoredHistory?.length);
  const history = isRestored ? restoredHistory : sessionHistory;
  const isLoading = !history;
  // The backfill arrives with the session series only
  const backfill = isNetWorthMode || isRestored ? undefined : backfillPeriods?.[period];
  const stockCount = backfill?.points.length ?? 0;
  const plotHistory = useMemo(() => (
    history && backfill ? [...backfill.points, ...history] : history
  ), [backfill, history]);

  const annotations = useMemo((): PlotAnnotations | undefined => {
    if (!history?.length || isRestored || !activityIds || !activitiesById) return undefined;

    // The chart marks what the list of the token shows: without Futures, a transfer in place of its perps row
    const listedIds = filterActivityIds(
      activityIds, activitiesById, tokenId, tokensByTokenId, areTinyTransfersHidden, alwaysShownItemIds,
      undefined, undefined, undefined, isFuturesDisabled,
    );
    const markers = buildActivityMarkers(history, listedIds, activitiesById, tokenId);
    return markers.length ? { markers, levels: MEMO_EMPTY_ARRAY } : undefined;
  }, [
    history, isRestored, activityIds, activitiesById, tokenId, tokensByTokenId, areTinyTransfersHidden,
    alwaysShownItemIds, isFuturesDisabled,
  ]);

  const refreshHistory = useLastCallback(() => {
    if (isNetWorthMode) {
      loadTokenNetWorthHistory({ tokenId, period, currency: chartCurrency });
    } else {
      loadPriceHistory({ tokenId, period, currency: chartCurrency });
    }
  });

  // Any base currency change clears the stored series, even when `chartCurrency` stays the same
  useEffect(() => {
    if (isActive) refreshHistory();
  }, [isActive, tokenId, period, baseCurrency, isNetWorthMode, refreshHistory]);

  useInterval(refreshHistory, isActive ? REFRESH_INTERVAL : undefined, true);

  // The selection points into the shown series, so switching the token, the period or the mode drops it
  useEffect(() => {
    setSelectedIndex(NO_SELECTION);
  }, [tokenId, period, isNetWorthMode]);

  useSyncEffect(([prevSelectedIndex]) => {
    if (IS_IOS && prevSelectedIndex !== undefined) vibrate();
  }, [selectedIndex]);

  const lastPoint = history?.length && !isRestored ? history[history.length - 1] : undefined;
  const selectedPoint = selectedIndex >= 0 ? plotHistory?.[selectedIndex] : undefined;
  const isStockSelected = selectedIndex >= 0 && selectedIndex < stockCount;
  const shownPoint = selectedPoint ?? lastPoint;
  const shownPrice = shownPoint?.[1];

  const initialPoint = useMemo(() => history && findInitialPoint(history), [history]);
  const initialPrice = initialPoint?.[1];
  const { isDayChange: shouldUseTokenChange24h, changePercent } = resolveChartChange({
    period,
    isPointSelected: Boolean(selectedPoint),
    dayChangePercent: isNetWorthMode ? undefined : backendPercentChange24h,
    initialPrice,
    price: isStockSelected ? undefined : shownPrice,
  });

  // A price quoted in another currency would make the balance above jump between currencies
  const isBalanceFollowingChart = !isNetWorthMode && chartCurrency === baseCurrency && !isStockSelected;

  useEffect(() => {
    onBalanceChangeUpdate(resolveBalanceChange({
      shouldUseChange24h: shouldUseTokenChange24h || !isBalanceFollowingChart,
      isLoading: isLoading || isRestored,
      price: shownPrice,
      initialPrice,
    }));
  }, [
    shouldUseTokenChange24h, isBalanceFollowingChart, isLoading, isRestored, shownPrice, initialPrice,
    onBalanceChangeUpdate,
  ]);

  // The new period reaches the effect above through the global state, which loads the series
  const handlePeriodChange = useLastCallback((newPeriod: ApiPriceHistoryPeriod) => {
    setCurrentTokenPeriod({ period: newPeriod });
  });

  const handleSelectIndex = useLastCallback((index: number) => {
    if (isRestored) return;

    setSelectedIndex(index);
  });

  const renderActivities = useLastCallback((keys: string[]) => (
    <PlotMarkerDetails
      rows={buildActivityMarkerRows(
        lang,
        keys.map((key) => activitiesById![key]),
        token,
        addonTransferData,
        { token: apiToken, accounts },
      )}
      isSensitiveDataHidden={isSensitiveDataHidden}
    />
  ));

  return (
    <ChartCard
      history={plotHistory}
      backfillCount={stockCount}
      selectedIndex={selectedIndex}
      annotations={annotations}
      renderMarkerDetails={renderActivities}
      initialPoint={initialPoint}
      price={shownPrice}
      changePercent={shownPoint ? changePercent : undefined}
      stockSymbol={isStockSelected ? backfill!.symbol : undefined}
      currencySymbol={currencySymbol}
      period={period}
      canSwitchMode={canSwitchMode}
      isNetWorthMode={isNetWorthMode}
      className={className}
      testId={isActive ? getTestId('token_price_card') : undefined}
      onSelectIndex={handleSelectIndex}
      onPeriodChange={handlePeriodChange}
      onChartModeChange={onChartModeChange}
    />
  );
}

export default memo(
  withGlobal<OwnProps>((global, { token }): StateProps => {
    const accountState = selectCurrentAccountState(global);
    const apiToken = global.tokenInfo.byTokenId[token.tokenId];
    const backendPercentChange24h = apiToken?.isPriceFromBackend && Number.isFinite(apiToken.percentChange24h)
      ? apiToken.percentChange24h
      : undefined;

    return {
      period: accountState?.currentTokenPeriod ?? DEFAULT_PRICE_HISTORY_PERIOD,
      baseCurrency: global.settings.baseCurrency,
      backendPercentChange24h,
      historyPeriods: global.tokenPriceHistory.byTokenId[token.tokenId],
      restoredHistoryPeriods: global.tokenPriceHistory.restoredByTokenId[token.tokenId],
      backfillPeriods: global.tokenPriceHistory.backfillByTokenId?.[token.tokenId],
      netWorthHistoryPeriods: accountState?.tokenNetWorthHistory?.[token.tokenId],
      hasTokenChainWallet: Boolean(selectCurrentAccount(global)?.byChain[token.chain]),
      apiToken,
      activityIds: selectActivityHistoryIds(global, selectCurrentAccountId(global)!, token.tokenId),
      activitiesById: accountState?.activities?.byId,
      tokensByTokenId: global.tokenInfo.byTokenId,
      areTinyTransfersHidden: global.settings.areTinyTransfersHidden,
      alwaysShownItemIds: selectCurrentAccountSettings(global)?.alwaysShownItemIds,
      isFuturesDisabled: selectIsFuturesDisabled(global),
      isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
      addonTransferData: getUiAddon()?.activity?.selectTransferData(global),
      accounts: selectAccounts(global),
    };
  })(Chart),
);
