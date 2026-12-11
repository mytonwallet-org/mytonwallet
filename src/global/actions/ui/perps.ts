import { addCallback } from '../../../lib/teact/teactn';

import type { GlobalState, PerpsTradeState } from '../../types';

import { IS_PERPS_SUPPORTED } from '../../../config';
import { SECOND } from '../../../util/dateFormat';
import { areSortedArraysEqual } from '../../../util/iteratees';
import { getPerpsFractionAmount } from '../../helpers/perps';
import {
  buildPerpsReadCache, clearPerpsReadCache, loadPerpsReadCache, savePerpsReadCache,
} from '../../helpers/perpsReadCache';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import {
  clearPerpsOpenedActivity,
  clearPerpsTrade,
  hidePerpsOperationBanner,
  resetPerpsAccountScreens,
  restorePerpsReadCache,
  setPerpsOpenedActivity,
  updateCurrentAccountState,
  updatePerpsTrade,
} from '../../reducers';
import {
  selectCurrentAccountId,
  selectCurrentAccountPerpsOperation,
  selectCurrentAccountState,
  selectFuturesRowTrade,
  selectIsFuturesEnabled,
  selectPerpsAutomaticFundingSource,
} from '../../selectors';

// The estimates of the previous draft are wrong for the new one, so the form waits for a new quote, as on iOS
const CLEARED_ESTIMATES: Partial<PerpsTradeState> = {
  preview: undefined,
  isPreviewLoading: true,
  error: undefined,
};

// The history of a Futures screen refreshes every 20 seconds, so the saved copy lags behind it by at most this much
const READ_CACHE_SAVE_DELAY = 30 * SECOND;

let prevAccountId: string | undefined;
let isReadCacheRestored = false;
let readCacheSaveTimeout: number | undefined;
let savedReadSources: unknown[] = [];
// The sources change only with these two objects, so most global changes skip building the list
let checkedByAccountId: GlobalState['byAccountId'] | undefined;
let checkedChartsByAssetId: GlobalState['perps']['chartsByAssetId'] | undefined;

// The current account changes on a switch, an import, a removal or a network change, and each of these paths sets it
// differently. Watching the result resets the Futures screens after any of them.
addCallback((global: GlobalState) => {
  const accountId = global.currentAccountId;
  if (accountId === prevAccountId) return;

  const isSwitch = prevAccountId !== undefined;
  prevAccountId = accountId;
  if (!isSwitch) return;

  // In debug builds the global a callback gets is stamped as outdated, so `setGlobal` would throw on it
  global = getGlobal();
  const newGlobal = resetPerpsAccountScreens(global);
  if (newGlobal !== global) setGlobal(newGlobal);
});

addActionHandler('afterInit', async () => {
  if (!IS_PERPS_SUPPORTED) return;

  const cache = await loadPerpsReadCache();
  if (cache) setGlobal(restorePerpsReadCache(getGlobal(), cache));

  savedReadSources = getPerpsReadSources(getGlobal());
  isReadCacheRestored = true;
});

// Saving waits for the restore, which would otherwise be overwritten by the empty state of the launch
addCallback((global: GlobalState) => {
  if (!isReadCacheRestored || readCacheSaveTimeout !== undefined) return;
  if (global.byAccountId === checkedByAccountId && global.perps.chartsByAssetId === checkedChartsByAssetId) return;

  checkedByAccountId = global.byAccountId;
  checkedChartsByAssetId = global.perps.chartsByAssetId;

  const sources = getPerpsReadSources(global);
  if (areSortedArraysEqual(sources, savedReadSources)) return;

  readCacheSaveTimeout = window.setTimeout(() => {
    readCacheSaveTimeout = undefined;
    const latest = getGlobal();
    savedReadSources = getPerpsReadSources(latest);
    void savePerpsReadCache(buildPerpsReadCache(latest));
  }, READ_CACHE_SAVE_DELAY);
});

// A reset removes every wallet, so the saved Futures data goes too. A pending save would bring it back.
addActionHandler('afterSignOut', (global, actions, payload) => {
  if (!IS_PERPS_SUPPORTED || !payload?.shouldReset) return;

  window.clearTimeout(readCacheSaveTimeout);
  readCacheSaveTimeout = undefined;
  void clearPerpsReadCache();
});

addActionHandler('hidePerpsOperationBanner', (global, _, { operationId }) => {
  const operation = selectCurrentAccountPerpsOperation(global, operationId);
  if (!operation || operation.state === 'running') return undefined;

  return hidePerpsOperationBanner(global, operation);
});

addActionHandler('setPerpsTradeAmount', (global, _, { amount }) => {
  const { trade } = global.perps;
  if (!trade || trade.amount === amount) return undefined;

  return updatePerpsTradeInput(global, {
    amount,
    fraction: undefined,
    ...CLEARED_ESTIMATES,
    leverageEstimates: undefined,
  });
});

addActionHandler('applyPerpsTradeFraction', (global, _, { fraction }) => {
  const { trade } = global.perps;
  if (trade?.kind !== 'open') return undefined;

  const amount = getPerpsFractionAmount(trade.funding?.availableCollateral, fraction);
  if (amount === undefined || (trade.amount === amount && trade.fraction === fraction)) return undefined;

  // The field shows the share at once, and the quote prices the exact share
  return updatePerpsTrade(global, {
    amount,
    fraction: amount ? fraction : undefined,
    ...CLEARED_ESTIMATES,
    leverageEstimates: undefined,
  });
});

addActionHandler('setPerpsTradeLeverage', (global, _, { leverage }) => {
  const { trade } = global.perps;
  if (!trade || trade.leverage === leverage) return undefined;

  return updatePerpsTradeInput(global, { leverage, ...CLEARED_ESTIMATES });
});

addActionHandler('setPerpsTradeFundingSource', (global, actions, payload) => {
  const { trade } = global.perps;
  if (!trade) return;

  if ('depositTokenId' in payload) {
    // A reduce and a close release margin. An open and an increase can fund the deposit with a Near Intents swap.
    if ((trade.kind !== 'open' && trade.kind !== 'edit') || trade.depositTokenId === payload.depositTokenId) return;

    // The wallet estimate prices USDC on Arbitrum, so it says nothing about this token
    setGlobal(updatePerpsTrade(global, {
      depositTokenId: payload.depositTokenId,
      ...(!payload.isAutomatic && { hasSelectedFundingSource: true }),
      fraction: undefined,
      fundingSource: undefined,
      funding: undefined,
      fundingError: undefined,
      preview: undefined,
      isPreviewLoading: undefined,
      error: undefined,
      leverageEstimates: undefined,
    }));
    return;
  }

  if ((trade.fundingSource ?? 'bridge') === payload.fundingSource && !trade.depositTokenId) {
    if (!trade.hasSelectedFundingSource) setGlobal(updatePerpsTrade(global, { hasSelectedFundingSource: true }));
    return;
  }

  // The requirements and the estimates of one source say nothing about the other
  setGlobal(updatePerpsTrade(global, {
    fundingSource: payload.fundingSource,
    hasSelectedFundingSource: true,
    depositTokenId: undefined,
    ...(trade.depositTokenId ? { fraction: undefined } : undefined),
    funding: undefined,
    fundingError: undefined,
    ...CLEARED_ESTIMATES,
    leverageEstimates: undefined,
  }));
  actions.loadPerpsFundingRequirements();
});

addActionHandler('setPerpsTradeStep', (global, _, { step }) => {
  const { trade } = global.perps;
  // During a wallet switch the trade already belongs to the new wallet, and it opens its form once the switch ends
  if (!trade || trade.step === 'progress' || trade.accountId !== selectCurrentAccountId(global)) return undefined;

  return updatePerpsTrade(global, { step, error: undefined, reviewNotice: undefined });
});

addActionHandler('cancelPerpsTrade', (global) => {
  // A running operation cannot be stopped, so its modal stays until the result arrives
  if (global.perps.trade?.step === 'progress') return undefined;

  return clearPerpsTrade(global);
});

addActionHandler('openPerpsActivity', (global, _, activity) => {
  return setPerpsOpenedActivity(global, activity);
});

addActionHandler('closePerpsActivity', (global) => {
  return clearPerpsOpenedActivity(global);
});

/**
 * The receipt of a perps row of the wallet feed. The trade of the Futures history is shown when it has loaded: it
 * carries what the venue reported. Until then the row itself tells the receipt what the journal knows, and whether
 * the operation is still under way.
 *
 * A row with no receipt opens the transfer hidden under it: a leverage change is no trade, a bare transfer belongs
 * to no market, and a wallet whose Futures is not on has no receipts at all.
 */
addActionHandler('openFuturesWalletActivity', (global, _, { id }) => {
  const byId = selectCurrentAccountState(global)?.activities?.byId;
  const activity = byId?.[id];
  if (activity?.kind !== 'perps') return undefined;

  if (selectIsFuturesEnabled(global) && selectFuturesRowTrade(global, activity)) {
    return setPerpsOpenedActivity(global, { walletActivityId: id });
  }

  const transferId = activity.extra?.reconciliation?.hiddenSourceActionIds.find((sourceId) => byId![sourceId]);

  return transferId ? updateCurrentAccountState(global, { currentActivityId: transferId }) : undefined;
});

/**
 * A new amount or leverage can change the automatic source. The requirements of the previous source say nothing about
 * the new one, so a change clears them and loads them again.
 */
function updatePerpsTradeInput(global: GlobalState, update: Partial<PerpsTradeState>) {
  const fundingSource = selectPerpsAutomaticFundingSource(global, { ...global.perps.trade!, ...update });
  if (!fundingSource) return updatePerpsTrade(global, update);

  setGlobal(updatePerpsTrade(global, {
    ...update,
    fundingSource,
    funding: undefined,
    fundingError: undefined,
    ...(global.perps.trade!.depositTokenId && {
      depositTokenId: undefined,
      fraction: undefined,
      leverageEstimates: undefined,
    }),
  }));
  getActions().loadPerpsFundingRequirements();
  return undefined;
}

// The parts of the state the saved copy is built from, compared by reference to tell that it changed
function getPerpsReadSources(global: GlobalState): unknown[] {
  return [
    global.perps.chartsByAssetId,
    ...Object.values(global.byAccountId).map(({ perps }) => perps?.history),
  ];
}
