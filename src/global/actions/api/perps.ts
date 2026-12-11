import { onFullyIdle } from '../../../lib/teact/heavyAnimation';

import type {
  ApiPerpsAccountPosition,
  ApiPerpsBalanceWithdrawalPreview,
  ApiPerpsBalanceWithdrawalQuote,
  ApiPerpsDraftRequest,
  ApiPerpsMarketAsset,
  ApiPerpsOperation,
  ApiPerpsOperationKind,
  ApiPerpsPositionSide,
  ApiPerpsQuote,
} from '../../../api/types';
import type {
  ActionPayloads, GlobalState, PerpsLeverageEstimate, PerpsTradeState, PerpsTradeStep,
} from '../../types';

import { IS_PERPS_SUPPORTED } from '../../../config';
import { Big } from '../../../lib/big.js';
import { requestMeasure } from '../../../lib/fasterdom/fasterdom';
import { areDeepEqual } from '../../../util/areDeepEqual';
import { MINUTE } from '../../../util/dateFormat';
import generateUniqueId from '../../../util/generateUniqueId';
import { pick } from '../../../util/iteratees';
import { getTranslation } from '../../../util/langProvider';
import { callApi, callApiWithThrow } from '../../../api';
import { PERPS_BALANCE_WITHDRAWAL_ASSET_ID } from '../../../api/common/perps';
import { PERPS_QUOTE_LIFETIME } from '../../../api/common/perpsPresentation';
import { withEnclaveSessionRelease } from '../../helpers/enclave';
import {
  buildPerpsDraft,
  findPerpsOperationFill,
  findPerpsReceiptPosition,
  getDoesPerpsOperationNeedRiskDisclosure,
  getIsPerpsAccountDisabled,
  getPerpsErrorCode,
  getPerpsErrorDetails,
  getPerpsErrorKey,
  hasPerpsAmount,
  isPerpsAmountEqual,
  isPerpsNumber,
  isPerpsOrderCompleted,
  isPerpsTradeFilled,
  PERPS_AMOUNT_DECIMALS,
  PERPS_DEFAULT_LEVERAGE,
  PERPS_OUTDATED_QUOTE_ERRORS,
  PERPS_POSITION_CHANGED_ERRORS,
} from '../../helpers/perps';
import { finishPerpsFeedback, startPerpsFeedback } from '../../helpers/perpsFeedback';
import { getPerpsOperationAfterSubmissionError, persistPerpsSubmission } from '../../helpers/perpsSubmission';
import { addActionHandler, type getActions, getGlobal, getPromiseActions, setGlobal } from '../../index';
import {
  addPerpsReceipt,
  clearPerpsTrade,
  hidePerpsOperationBanner,
  MARKET_SNAPSHOT_KEYS,
  markPerpsMarketLoadFailed,
  markPerpsSnapshotLoadFailed,
  mergePerpsHistory,
  prunePerpsReceipts,
  setPerpsDepositAssets,
  setPerpsTrade,
  updateAccountPerps,
  updatePerpsChart,
  updatePerpsMarket,
  updatePerpsMarketAsset,
  updatePerpsMarketDetail,
  updatePerpsNavigation,
  updatePerpsReceipt,
  updatePerpsSnapshot,
  updatePerpsTrade,
} from '../../reducers';
import {
  isPerpsChartStale,
  isPerpsSnapshotStale,
  selectAccountPerps,
  selectAccountPerpsOperation,
  selectAreProviderTermsAccepted,
  selectCanReadPerps,
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsOperation,
  selectCurrentAccountPerpsPosition,
  selectCurrentAccountState,
  selectIsFuturesEnabled,
  selectIsPerpsBalanceEnough,
  selectNetworkAccounts,
  selectOpenSection,
  selectPerpsAutomaticFundingSource,
  selectPerpsBlockingOperation,
  selectPerpsMarketAsset,
  selectPerpsOperations,
  selectPerpsTradeBlockReason,
} from '../../selectors';
import { switchAccount } from './auth';

// As often as the iOS app refreshes the catalogue
const PERPS_MARKET_REFRESH_INTERVAL = MINUTE;

let marketRequestId = 0;
let depositAssetsRequestId = 0;
let snapshotRequestId = 0;
let latestSnapshotLoad: Promise<void>;
let previewRequestId = 0;
let fundingRequestId = 0;
let prepareRequestId = 0;
const chartRequestIds = new Map<string, number>();
// Keyed by the account and the page, so a refresh of the first page never drops the next page or another account
const historyRequests = new Map<string, { source?: 'public' }>();
const detailRequestIds = new Map<string, number>();
// The asset page of Perps Lab reads its market apart from the Futures screens
const leverageRequestIds = new Map<number, number>();
const reconcilingAccountIds = new Set<string>();
// Withdrawals of earlier operations that this session retries
const executingOperationIds = new Set<string>();
// The inputs of the last receipt details by operation, since the snapshot refreshes far more often than they change
const receiptDetailsInputs = new Map<string, unknown[]>();
const SESSION_STARTED_AT = Date.now();

addActionHandler('loadPerpsMarket', async (global, _, payload) => {
  if (!selectIsFuturesEnabled(global)) return;

  // The SDK fetches the catalogue on its own when its cache holds another language
  const { langCode } = global.settings;
  const requestId = ++marketRequestId;

  const market = await callApi('perpsGetMarketSnapshot', langCode, payload?.force ? { force: true } : undefined);
  if (requestId !== marketRequestId) return;

  global = getGlobal();
  setGlobal(market ? updatePerpsMarket(global, market, langCode) : markPerpsMarketLoadFailed(global));
});

addActionHandler('watchPerpsPrices', (global, _, { isWatching }) => {
  if (isWatching && !selectIsFuturesEnabled(global)) return;

  void callApi('perpsWatchPrices', isWatching);
});

addActionHandler('loadPerpsSnapshot', (global, actions) => {
  const accountId = selectCurrentAccountId(global);
  if (!accountId || !selectCanReadPerps(global)) return;
  latestSnapshotLoad = loadPerpsSnapshot(global, actions, accountId, ++snapshotRequestId);
  return latestSnapshotLoad;
});

async function loadPerpsSnapshot(
  global: ReturnType<typeof getGlobal>, actions: ReturnType<typeof getActions>, accountId: string, requestId: number,
): Promise<void> {
  // The positions take mark prices and liquidation warnings from the catalogue, which the SDK keeps until a refresh
  const { market } = global.perps;
  const isMarketOutdated = market && Date.now() - market.assetsFetchedAt >= PERPS_MARKET_REFRESH_INTERVAL;

  const { langCode } = global.settings;
  const snapshot = await callApi(
    'perpsGetSnapshot', accountId, langCode, isMarketOutdated ? { forceAssets: true } : undefined,
  );
  // A form waiting on an older request needs the state the newest refresh publishes.
  if (requestId !== snapshotRequestId) return latestSnapshotLoad;

  global = getGlobal();
  if (!snapshot) {
    setGlobal(markPerpsSnapshotLoadFailed(global, accountId));
    return;
  }

  global = updatePerpsSnapshot(global, accountId, snapshot);
  if (!global.perps.market || snapshot.assetsFetchedAt > global.perps.market.assetsFetchedAt) {
    global = updatePerpsMarket(
      global,
      pick(snapshot, MARKET_SNAPSHOT_KEYS),
      langCode,
    );
  }
  const { trade } = global.perps;

  // Until the user picks a source, the form follows the balance: a wallet switch opens the form before the new wallet's
  // balance arrives, and a deposit or a withdrawal elsewhere can change which source covers the order
  const isBalanceComplete = Boolean(snapshot.spendableUsdcByDex) && !snapshot.unavailableDexs.length;
  const isFormIdle = trade?.accountId === accountId && accountId === selectCurrentAccountId(global)
    && trade.step === 'form' && !trade.isPreparing && trade.fraction === undefined;
  const automaticSource = isBalanceComplete && isFormIdle && selectPerpsAutomaticFundingSource(global, trade);
  if (automaticSource) {
    setGlobal(updatePerpsTrade(global, {
      fundingSource: automaticSource,
      depositTokenId: undefined,
      funding: undefined,
      fundingError: undefined,
      preview: undefined,
      isPreviewLoading: true,
      leverageEstimates: undefined,
      error: undefined,
    }));
    actions.loadPerpsFundingRequirements();
    return;
  }

  setGlobal(global);

  // An order from the Futures Balance spends what the snapshot reports, so a deposit or a withdrawal elsewhere changes
  // the amount the percent buttons and the notices count from. A typed amount gets it with its next quote, while an
  // empty form has no quote and reloads the requirements here.
  const tradeDex = trade && selectPerpsMarketAsset(global, trade.assetId)?.dex;
  const spendableUsdc = tradeDex !== undefined ? snapshot.spendableUsdcByDex?.[tradeDex] : undefined;
  if (
    isFormIdle && !hasPerpsAmount(trade.amount) && trade.fundingSource === 'balance' && trade.funding
    && isPerpsNumber(spendableUsdc)
    && !isPerpsAmountEqual(spendableUsdc, trade.funding.usdcBalance)
  ) {
    actions.loadPerpsFundingRequirements();
  }

  if (
    trade?.accountId === accountId && trade.step === 'balanceWithdrawal' && trade.balanceWithdrawal
    // A refresh that failed for another reason keeps its error, so the next snapshots do not repeat it
    && !trade.isPreparing && (trade.error === 'PerpsDataOutdated'
      || (!trade.error && !isSameWithdrawal(snapshot.balanceWithdrawal, trade.balanceWithdrawal)))
  ) {
    actions.preparePerpsBalanceWithdrawal();
  }
}

addActionHandler('loadPerpsDepositAssets', async (_global, actions) => {
  if (!IS_PERPS_SUPPORTED) return;

  const requestId = ++depositAssetsRequestId;
  const assets = await callApi('perpsGetDepositAssets');
  if (requestId !== depositAssetsRequestId || !assets) return;

  const previousId = getGlobal().perps.trade?.depositTokenId;
  const next = setPerpsDepositAssets(getGlobal(), assets);
  if (next === getGlobal()) return;

  setGlobal(next);
  // The form was paying from a token this list no longer offers, so it returns to the wallet estimate
  if (previousId && getGlobal().perps.trade?.depositTokenId !== previousId) {
    actions.loadPerpsFundingRequirements();
  }
});

addActionHandler('loadPerpsCandles', async (global, _, { assetId, period }) => {
  if (!isPerpsChartStale(global.perps.chartsByAssetId[assetId]?.[period])) return;

  const requestKey = `${assetId}:${period}`;
  const requestId = (chartRequestIds.get(requestKey) ?? 0) + 1;
  chartRequestIds.set(requestKey, requestId);

  const points = await callApi('perpsGetCandles', assetId, period);
  if (chartRequestIds.get(requestKey) !== requestId) return;

  global = getGlobal();
  // `perpsGetCandles` throws unless every point is a pair of a time and a price, so `map` only types them as pairs
  setGlobal(updatePerpsChart(global, assetId, period, points
    ? { points: points.map(([time, price]) => [time, price]), fetchedAt: Date.now() }
    : { ...global.perps.chartsByAssetId[assetId]?.[period], hasError: true }));
});

addActionHandler('loadPerpsMarketDetail', async (global, actions, { assetId, isNextPage }) => {
  const accountId = selectCurrentAccountId(global);
  if (!accountId || !selectCanReadPerps(global)) return;

  const current = selectCurrentAccountPerps(global)?.marketDetailById?.[assetId];
  const cursor = current?.history?.nextCursor;
  if (isNextPage && (!cursor || current?.history?.isLoading)) return;

  const requestKey = `${accountId}:${assetId}:${Boolean(isNextPage)}`;
  const requestId = (detailRequestIds.get(requestKey) ?? 0) + 1;
  detailRequestIds.set(requestKey, requestId);

  if (current?.history) {
    setGlobal(updatePerpsMarketDetail(global, accountId, assetId, {
      history: { ...current.history, isLoading: true },
    }));
  }

  const { langCode } = global.settings;
  const detail = await callApi(
    'perpsGetAssetDetail', accountId, assetId, isNextPage ? { cursor } : undefined, langCode,
  );
  if (detailRequestIds.get(requestKey) !== requestId) return;

  global = getGlobal();
  const loaded = selectAccountPerps(global, accountId)?.marketDetailById?.[assetId];
  if (!detail) {
    setGlobal(updatePerpsMarketDetail(global, accountId, assetId, {
      hasError: true,
      history: loaded?.history && { ...loaded.history, isLoading: undefined },
    }));
    return;
  }

  // The detail brings fresher prices and funding than the catalogue. Only the first load puts them there, since the
  // screen polls the detail every 20 seconds, and each new catalogue rebuilds everything derived from it.
  if (!isNextPage && !loaded?.asset) {
    global = updatePerpsMarketAsset(global, detail.asset);
  }
  global = updatePerpsMarketDetail(global, accountId, assetId, {
    asset: detail.asset,
    history: mergePerpsHistory(detail.history, loaded?.history, isNextPage),
    hasError: undefined,
  });
  setGlobal(global);

  // The detail is kept for its prices and history, but its description is in the language the request left with.
  if (global.settings.langCode !== langCode) actions.loadPerpsMarketDetail({ assetId });
});

addActionHandler('loadPerpsHistory', async (global, _, payload) => {
  const accountId = selectCurrentAccountId(global);
  if (!accountId || !selectCanReadPerps(global)) return;

  const isNextPage = payload?.isNextPage;
  const current = selectCurrentAccountPerps(global)?.history;
  const cursor = current?.nextCursor;
  if (isNextPage && (!cursor || current?.isLoading)) return;

  const requestKey = `${accountId}:${Boolean(isNextPage)}`;
  // Keep the public source for an overlapping poll. A worker restart can leave the earlier request unanswered.
  const request = { source: payload?.source ?? historyRequests.get(requestKey)?.source };
  historyRequests.set(requestKey, request);

  if (current) {
    setGlobal(updateAccountPerps(global, accountId, { history: { ...current, isLoading: true } }));
  }

  const page = await callApi(
    'perpsGetActivityHistory', accountId, isNextPage ? { cursor } : undefined, request.source,
  );
  if (historyRequests.get(requestKey) !== request) return;
  historyRequests.delete(requestKey);

  global = getGlobal();
  const accountPerps = selectAccountPerps(global, accountId);
  const loaded = accountPerps?.history;
  if (!page) {
    setGlobal(updateAccountPerps(global, accountId, {
      history: loaded
        ? { ...loaded, isLoading: undefined, hasError: true }
        : { fills: [], hasError: true },
    }));
    return;
  }

  setGlobal(updateAccountPerps(global, accountId, {
    history: mergePerpsHistory(page, loaded, isNextPage),
    // Past trades are never forgotten, so a page without them cannot bring the onboarding back
    hasActivityHistory: accountPerps?.hasActivityHistory || page.hasActivity,
  }));
});

/**
 * Reads the outcome of unfinished operations back from the SDK. A running operation of this session is executing,
 * and the SDK reports it on its own. If this action read such an operation before the SDK registers it, the operation
 * would get an unknown outcome and its order would never be sent.
 */
addActionHandler('reconcilePerpsOperations', async (global, actions) => {
  const accountId = selectCurrentAccountId(global);
  if (!accountId || reconcilingAccountIds.has(accountId)) return;

  const operations = Object.values(selectCurrentAccountState(global)?.perpsOperations ?? {}).filter((operation) => (
    operation.state !== 'completed'
    && operation.state !== 'failed'
    && !(operation.state === 'running' && operation.createdAt >= SESSION_STARTED_AT)
    && !executingOperationIds.has(operation.id)
  ));
  if (!operations.length) return;

  reconcilingAccountIds.add(accountId);
  try {
    for (const operation of operations) {
      // The SDK reads a running operation it does not execute as unknown. In the extension it may still execute one
      // that an earlier popup started, so the state changes only with its answer.
      let restored = await callApi('perpsReconcileOperation', accountId, operation);
      // Without the answer, an operation that an earlier session left running did not finish here
      if (!restored && operation.state === 'running') {
        restored = { ...operation, state: 'failed', stage: 'finished' };
      }
      // The user may have changed the operation meanwhile, and that change wins
      const current = selectAccountPerpsOperation(getGlobal(), accountId, operation.id);
      if (
        restored && current === operation && isSameOperation(restored, operation) && !areDeepEqual(restored, operation)
      ) {
        actions.apiUpdate({ type: 'perpsOperationUpdated', operation: restored });
      }
    }
  } finally {
    reconcilingAccountIds.delete(accountId);
  }
});

addActionHandler('startPerpsTrade', async (global, actions, payload) => {
  const accountId = selectCurrentAccountId(global);
  const { assetId, kind } = payload;
  const prefill = payload.kind === 'open' ? payload.prefill : undefined;
  const positionLink = payload.kind !== 'open' ? payload.positionLink : undefined;
  const link = prefill ?? positionLink;
  const orderKind = kind === 'edit' ? 'reduce' : kind;
  if (link) {
    if (link.accountId !== accountId || !selectCanReadPerps(global)) {
      actions.showError({ error: 'This action is no longer available.' });
      return;
    }
    // Positions can change on another device while the chat is open.
    if (positionLink || isPerpsSnapshotStale(selectCurrentAccountPerps(global)?.snapshot)
      || !selectPerpsMarketAsset(global, assetId)) {
      await getPromiseActions().loadPerpsSnapshot();
      global = getGlobal();
    }
    const reason = selectPerpsTradeBlockReason(global, assetId, orderKind);
    const account = selectCurrentAccount(global);
    const market = selectPerpsMarketAsset(global, assetId);
    const snapshot = selectCurrentAccountPerps(global)?.snapshot;
    if (link.accountId !== selectCurrentAccountId(global) || reason !== undefined
      || !account || getIsPerpsAccountDisabled(account) || !market || isPerpsSnapshotStale(snapshot)
      || global.perps.trade || (prefill?.leverage !== undefined && prefill.leverage > market.maxLeverage)) {
      const error = reason ? getTranslation(getPerpsErrorKey(reason)) : 'This action is no longer available.';
      actions.showError({ error });
      return;
    }

    const position = selectCurrentAccountPerpsPosition(global, assetId);
    if (prefill && position) {
      actions.showError({ error: getTranslation('PerpsPositionExists') });
      return;
    }
    if (positionLink && (!position || (positionLink.side !== undefined && positionLink.side !== position.side))) {
      actions.showError({ error: getTranslation('PerpsPositionChanged') });
      return;
    }
  }
  const asset = selectPerpsMarketAsset(global, assetId);

  // A running operation keeps its modal until the result arrives
  if (!accountId || !asset || global.perps.trade?.step === 'progress') return;

  const position = selectCurrentAccountPerpsPosition(global, assetId);
  if (payload.kind === 'open' && position) {
    actions.openFuturesPosition({ assetId });
    return;
  }

  // A running order opens its status instead of a new trade. Anything else does not block.
  const blockingOperation = selectPerpsBlockingOperation(global, assetId, orderKind);

  if (blockingOperation) {
    actions.openPerpsOperation({ operationId: blockingOperation.id });
    return;
  }

  if (selectPerpsTradeBlockReason(global, assetId, orderKind) !== undefined) return;

  if (payload.kind === 'open') {
    const { form } = payload;
    const leverage = form?.leverage !== undefined ? Math.min(form.leverage, asset.maxLeverage) : prefill?.leverage;
    const builtTrade = buildOpenTrade(global, accountId, asset, payload.side, 'form',
      form?.amount ?? prefill?.collateralUsdc, leverage);
    const trade: PerpsTradeState = form?.isPaidFromBalance
      ? { ...builtTrade, fundingSource: 'balance', hasSelectedFundingSource: true }
      : builtTrade;
    setGlobal(setPerpsTrade(global, form?.depositTokenId ? withDepositToken(trade, form.depositTokenId) : trade));
    if (prefill) actions.switchToFutures();
    actions.loadPerpsFundingRequirements();
    actions.loadPerpsDepositAssets();
    return;
  }

  if (!position) return;

  const leverage = position.raw.leverage.value;

  if (payload.kind === 'close') {
    setGlobal(setPerpsTrade(global, {
      id: generateUniqueId(),
      accountId,
      kind: 'close',
      step: 'review',
      assetId,
      side: position.side,
      amount: '0',
      leverage,
    }));
    if (positionLink) actions.switchToFutures();
    actions.preparePerpsTrade();
    return;
  }

  const currentAmount = Big(position.collateral).round(PERPS_AMOUNT_DECIMALS, Big.roundDown).toFixed();
  const trade: PerpsTradeState = {
    id: generateUniqueId(),
    accountId,
    kind: 'edit',
    step: 'form',
    assetId,
    side: position.side,
    amount: payload.form?.amount ?? currentAmount,
    currentAmount,
    currentCollateral: position.collateral,
    leverage,
    ...(payload.form?.isPaidFromBalance && { fundingSource: 'balance' }),
  };

  setGlobal(setPerpsTrade(
    global, payload.form?.depositTokenId ? withDepositToken(trade, payload.form.depositTokenId) : trade,
  ));
  if (positionLink) actions.switchToFutures();
  actions.loadPerpsFundingRequirements();
  actions.loadPerpsDepositAssets();
});

addActionHandler('retryPerpsOrder', (global, actions, { operationId }) => {
  const operation = selectCurrentAccountPerpsOperation(global, operationId);
  if (!operation || operation.kind === 'withdraw') return;

  const { assetId } = operation;
  const quote = selectCurrentAccountState(global)?.perpsReceipts?.[operationId]?.quote;
  const trade = quote && buildRetriedTrade(operation, quote, selectCurrentAccountPerpsPosition(global, assetId));
  if (isPerpsAssetShown(global, assetId)) {
    if (trade) actions.startPerpsTrade(trade);
    return;
  }

  actions.openFuturesMarket({ assetId });
  actions.openFutures(undefined, { forceOnHeavyAnimation: true });
  if (!trade) return;

  // Opens the form only after the market screen has rendered and its transition has ended
  requestMeasure(() => {
    onFullyIdle(() => {
      const current = getGlobal();
      if (isPerpsAssetShown(current, assetId) && !current.perps.trade) actions.startPerpsTrade(trade);
    });
  });
});

addActionHandler('switchPerpsTradeAccount', async (global, actions, { accountId }) => {
  const { trade } = global.perps;
  // The trade already belongs to another wallet while a switch is in progress
  if (
    trade?.kind !== 'open'
    || trade.step !== 'selectAccount'
    || trade.accountId !== selectCurrentAccountId(global)
  ) {
    return;
  }

  if (accountId === trade.accountId) {
    setGlobal(updatePerpsTrade(global, { step: 'form' }));
    return;
  }

  const account = selectNetworkAccounts(global)?.[accountId];
  const asset = selectPerpsMarketAsset(global, trade.assetId);
  if (!account || getIsPerpsAccountDisabled(account) || !asset) return;

  // The form moves first, so `resetPerpsAccountScreens` leaves it open. The amount and the leverage start over, as on
  // iOS, because they were chosen against the balance of the previous wallet.
  const movedTrade = buildOpenTrade(global, accountId, asset, trade.side, 'selectAccount');
  setGlobal(setPerpsTrade(global, movedTrade));

  await switchAccount(getGlobal(), accountId);

  global = getGlobal();
  if (global.perps.trade?.id !== movedTrade.id || selectCurrentAccountId(global) !== accountId) return;

  const blockingOperation = selectPerpsBlockingOperation(global, trade.assetId, 'open');
  if (blockingOperation) {
    actions.openPerpsOperation({ operationId: blockingOperation.id });
    return;
  }

  // While the new wallet's snapshot is still loading, the empty reason lets the form open.
  if (selectPerpsTradeBlockReason(global, trade.assetId, 'open')) {
    setGlobal(clearPerpsTrade(global));
    return;
  }

  const snapshot = selectCurrentAccountPerps(global)?.snapshot;
  const isBalanceLoaded = snapshot?.spendableUsdcByDex && !snapshot.unavailableDexs.length;
  const fundingSource = isBalanceLoaded && selectIsPerpsBalanceEnough(global, movedTrade.assetId, movedTrade.leverage)
    ? 'balance' : undefined;
  setGlobal(updatePerpsTrade(global, { step: 'form', fundingSource }));
  if (!isBalanceLoaded) actions.loadPerpsSnapshot();
  actions.loadPerpsFundingRequirements();
});

addActionHandler('openPerpsOperation', (global, actions, { operationId }) => {
  const accountId = selectCurrentAccountId(global);
  const operation = selectCurrentAccountPerpsOperation(global, operationId);
  if (!accountId || !operation || global.perps.trade?.step === 'progress') return;

  const fill = operation.state === 'completed' && !operation.error
    ? findPerpsOperationFill(
      operation, selectCurrentAccountPerps(global)?.history?.fills, selectCurrentAccountState(global)?.operations,
    )
    : undefined;
  const asset = fill && selectPerpsMarketAsset(global, operation.assetId);
  if (fill?.eventKind && asset && fill.coin === asset.name) {
    actions.openPerpsActivity({ fill });
    return;
  }

  const position = selectCurrentAccountPerpsPosition(global, operation.assetId);
  const isEndedBalanceWithdrawal = operation.kind === 'withdraw' && operation.state !== 'running'
    && Boolean(operation.balanceWithdrawal);

  setGlobal(setPerpsTrade(global, {
    id: generateUniqueId(),
    accountId,
    step: isEndedBalanceWithdrawal ? 'receipt' : 'status',
    assetId: operation.assetId,
    // The status screen reads only the operation, so without a position the side and the leverage are placeholders
    side: position?.side ?? 'long',
    amount: '',
    leverage: position?.raw.leverage.value ?? PERPS_DEFAULT_LEVERAGE,
    operationId,
  }));
});

addActionHandler('loadPerpsTradePreview', async (global, actions) => {
  const { trade } = global.perps;
  if (!trade?.kind || trade.step !== 'form') return;

  const isUnchangedEdit = trade.kind === 'edit' && isPerpsAmountEqual(trade.amount, trade.currentAmount);
  const requestId = ++previewRequestId;

  if (!trade.amount || Big(trade.amount).lte(0) || isUnchangedEdit) {
    setGlobal(updatePerpsTrade(global, { preview: undefined, isPreviewLoading: undefined, error: undefined }));
    return;
  }

  const draft = buildTradeDraft(trade);
  // The token left the catalogue, so there is nothing to quote and a wallet estimate must not replace it
  if (isNearDepositTrade(trade) && !draft.depositFrom) {
    setGlobal(updatePerpsTrade(getGlobal(), { preview: undefined, isPreviewLoading: undefined }));
    return;
  }

  setGlobal(updatePerpsTrade(getGlobal(), { isPreviewLoading: true }));

  try {
    const preview = await callApiWithThrow('perpsPreviewOrder', trade.accountId, draft);
    // A change of the draft schedules a new estimate, which ends the loading
    if (requestId !== previewRequestId || !isCurrentDraft(trade.id, draft)) return;
    if (!preview || !isQuoteOfTrade(preview, trade)) throw new Error('PerpsUnavailable');

    // The market or a pending operation may forbid the change the quote turned out to be, so the form tells it now
    // rather than after the Review screen
    const blockReason = preview.kind !== 'unchanged'
      ? selectPerpsTradeBlockReason(getGlobal(), trade.assetId, preview.kind)
      : undefined;

    updateCurrentTrade(trade.id, {
      preview,
      isPreviewLoading: undefined,
      error: blockReason,
      ...(preview.fundingRequirements && { funding: preview.fundingRequirements }),
    });
  } catch (err) {
    if (requestId !== previewRequestId || !isCurrentDraft(trade.id, draft)) return;

    const error = getPerpsErrorCode(err);
    updateCurrentTrade(trade.id, {
      preview: undefined, isPreviewLoading: undefined, error, errorDetails: getPerpsErrorDetails(err),
    });
    // The requirements tell what to buy, so the form shows the notice with a purchase instead of the error
    if (error.startsWith('PerpsInsufficient')) actions.loadPerpsFundingRequirements();
  }
});

addActionHandler('resetPerpsTradeAmount', (global, actions) => {
  const { trade } = global.perps;
  if (trade?.kind !== 'edit') return;

  setGlobal(updatePerpsTrade(global, {
    amount: trade.currentAmount!,
    fraction: undefined,
    preview: undefined,
    error: undefined,
  }));
  actions.loadPerpsFundingRequirements();
});

addActionHandler('loadPerpsFundingRequirements', async (global) => {
  const { trade } = global.perps;
  if (!trade?.kind || trade.kind === 'close' || isNearDepositTrade(trade)) return;

  const requestId = ++fundingRequestId;
  const draft = buildTradeDraft(trade);
  setGlobal(updatePerpsTrade(global, { isFundingLoading: true }));

  try {
    const funding = await callApiWithThrow('perpsGetFundingRequirements', trade.accountId, draft);
    if (requestId !== fundingRequestId) return;
    // An estimate of the new amount brings its own requirements, which a late reply for the old amount must not
    // replace with a payment notice
    if (!isCurrentDraft(trade.id, draft)) {
      updateCurrentTrade(trade.id, { isFundingLoading: undefined });
      return;
    }
    if (!funding) throw new Error('PerpsUnavailable');

    updateCurrentTrade(trade.id, { funding, fundingError: undefined, isFundingLoading: undefined });
  } catch (err) {
    if (requestId !== fundingRequestId) return;

    updateCurrentTrade(trade.id, {
      isFundingLoading: undefined,
      ...(isCurrentDraft(trade.id, draft) && { fundingError: getPerpsErrorCode(err) }),
    });
  }
});

addActionHandler('loadPerpsLeverageEstimate', async (global, _, { leverage }) => {
  const { trade } = global.perps;
  if (!trade?.kind) return;

  const requestId = (leverageRequestIds.get(leverage) ?? 0) + 1;
  leverageRequestIds.set(leverage, requestId);

  const draft = buildTradeDraft(trade, leverage);
  if (isNearDepositTrade(trade) && !draft.depositFrom) return;
  let estimate: PerpsLeverageEstimate;

  try {
    const result = await callApiWithThrow('perpsGetLeverageEstimate', trade.accountId, draft);
    estimate = { liquidationPrice: result?.liquidationPrice };
  } catch {
    // The sheet keeps a dash instead of the values
    return;
  }

  // A new amount, share or funding source clears the estimates, which a reply for the old draft must not restore
  if (leverageRequestIds.get(leverage) !== requestId || !isCurrentDraft(trade.id, draft, leverage)) return;

  const current = getGlobal().perps.trade!;
  updateCurrentTrade(trade.id, {
    leverageEstimates: { ...current.leverageEstimates, [leverage]: estimate },
  });
});

addActionHandler('preparePerpsTrade', async (global, actions, payload) => {
  const { trade } = global.perps;
  if (!trade?.kind || trade.isPreparing || trade.accountId !== selectCurrentAccountId(global)
    || (trade.step !== 'form' && trade.step !== 'review')) return;
  const expiry = payload && 'quoteId' in payload ? payload : undefined;
  if (expiry && (trade.step !== 'review' || trade.id !== expiry.tradeId || trade.quote?.id !== expiry.quoteId
    || trade.quote.expiresAt > Date.now() || trade.error)) return;

  const requestId = ++prepareRequestId;
  // A quote the Review screen already shows is replaced, so the screen tells the user once the new one arrives
  const isRefresh = trade.step === 'review' && Boolean(trade.quote);
  setGlobal(updatePerpsTrade(global, { isPreparing: true, error: undefined }));

  const draft = buildTradeDraft(trade);
  if (isNearDepositTrade(trade) && !draft.depositFrom) {
    updateCurrentTrade(trade.id, { isPreparing: undefined, error: 'PerpsUnavailable' });
    return;
  }

  try {
    const quote = await callApiWithThrow('perpsPrepareOrder', trade.accountId, draft);
    if (requestId !== prepareRequestId) return;
    if (!isCurrentTradePreparation(trade, draft)) {
      updateCurrentTrade(trade.id, { isPreparing: undefined });
      return;
    }
    if (!quote) throw new Error('PerpsUnavailable');

    if (isRefresh && !isSameReviewedPosition(trade.quote!, quote)) {
      updateCurrentTrade(trade.id, {
        isPreparing: undefined, error: 'PerpsPositionChanged', reviewNotice: undefined,
      });
      return;
    }
    if (!isQuoteOfTrade(quote, trade)) throw new Error('PerpsUnavailable');

    if (quote.kind === 'unchanged') {
      updateCurrentTrade(trade.id, { isPreparing: undefined, error: 'PerpsUnchanged' });
      return;
    }

    updateCurrentTrade(trade.id, {
      step: 'review',
      quote,
      isPreparing: undefined,
      reviewNotice: isRefresh && !(payload && 'isSlippageChange' in payload) ? 'PerpsReviewUpdated' : undefined,
      ...(quote.fundingRequirements && { funding: quote.fundingRequirements }),
    });
    if (isRefresh && payload && 'isConfirming' in payload) {
      actions.showDialog({ title: '$perps_review_updated_title', message: '$perps_review_updated_message' });
    }
  } catch (err) {
    if (requestId !== prepareRequestId) return;
    if (!isCurrentTradePreparation(trade, draft)) {
      updateCurrentTrade(trade.id, { isPreparing: undefined });
      return;
    }

    const error = getPerpsErrorCode(err);
    // A close opens its Review screen with the first quote, so a failure before it is a toast on the position screen
    if (trade.kind === 'close' && !trade.quote) {
      setGlobal(clearPerpsTrade(getGlobal()));
      actions.showError({ error: getTranslation(getPerpsErrorKey(error)) });
      return;
    }

    updateCurrentTrade(trade.id, {
      isPreparing: undefined,
      error: isRefresh && PERPS_POSITION_CHANGED_ERRORS.includes(error) ? 'PerpsPositionChanged' : error,
      errorDetails: getPerpsErrorDetails(err),
      reviewNotice: undefined,
    });
  }
});

addActionHandler('setPerpsSlippage', (global, actions, { slippage }) => {
  const { trade } = global.perps;
  setGlobal({ ...global, perps: { ...global.perps, slippage } });

  if (trade?.step === 'review' && trade.quote && trade.quote.slippage !== slippage && !trade.isPreparing) {
    actions.preparePerpsTrade({ isSlippageChange: true });
  }
});

addActionHandler('confirmPerpsTrade', (global, actions, { quoteId }) => {
  const { trade } = global.perps;
  if (trade?.step !== 'review' || !trade.quote || trade.quote.id !== quoteId
    || trade.isPreparing || trade.error) return;
  if (trade.quote.kind === 'unchanged' || !isQuoteOfTrade(trade.quote, trade)
    || trade.accountId !== selectCurrentAccountId(global)) return;

  const { kind } = trade.quote;
  if (getDoesPerpsOperationNeedRiskDisclosure(kind) && !selectAreProviderTermsAccepted(global, 'futures')) return;

  const blockReason = selectPerpsTradeBlockReason(global, trade.assetId, kind);
  if (blockReason !== undefined) {
    setGlobal(updatePerpsTrade(global, { error: blockReason }));
    return;
  }

  // The password authorizes exactly the quote on screen, so an expired one is reviewed again first
  if (trade.quote.expiresAt <= Date.now()) {
    actions.preparePerpsTrade({ isConfirming: true });
    return;
  }

  // The order signs the quote's slippage, so it must match the one the user picked
  const { slippage } = global.perps;
  if (slippage !== undefined && trade.quote.slippage !== undefined && trade.quote.slippage !== slippage) {
    actions.preparePerpsTrade({ isSlippageChange: true });
    return;
  }

  setGlobal(updatePerpsTrade(global, { step: 'password', reviewNotice: undefined, error: undefined }));
});

addActionHandler('submitPerpsTrade', withEnclaveSessionRelease(async (global, actions, { enclaveToken, quoteId }) => {
  const { trade } = global.perps;
  const quote = trade?.quote;

  // The trade leaves the password screen when its operation starts, so a repeated confirmation does nothing
  if (trade?.step !== 'password' || !quote || quote.id !== quoteId || quote.kind === 'unchanged'
    || !isQuoteOfTrade(quote, trade) || trade.accountId !== selectCurrentAccountId(global)) return;

  // The password authorized exactly this quote, so one that expired meanwhile goes back to the Review screen
  if (quote.expiresAt <= Date.now()) {
    setGlobal(updatePerpsTrade(global, { step: 'review' }));
    actions.preparePerpsTrade({ isConfirming: true });
    return;
  }

  const blockReason = selectPerpsTradeBlockReason(global, trade.assetId, quote.kind);
  if (blockReason) {
    setGlobal(updatePerpsTrade(global, { step: 'review', error: blockReason }));
    return;
  }

  const { id: tradeId, accountId } = trade;
  const operation = buildInitialOperation(accountId, quote, quote.kind);

  // The receipt shows the signed quote after a restart too, so the quote is saved together with the operation
  setGlobal(addPerpsReceipt(global, accountId, operation.id, quote));
  try {
    persistPerpsSubmission(operation);
  } catch (err) {
    setGlobal(prunePerpsReceipts(getGlobal(), accountId));
    updateCurrentTrade(tradeId, { step: 'review', error: getPerpsErrorCode(err) });
    return;
  }

  updateCurrentTrade(tradeId, { step: 'progress', operationId: operation.id, error: undefined });

  let result: ApiPerpsOperation | undefined;
  try {
    result = await callApiWithThrow('perpsExecuteReviewedOrder', accountId, enclaveToken, quote.id, operation.id);
    if (!result || !isSameOperation(result, operation)) throw new Error('PerpsExecutionUnknown');
  } catch (err) {
    const saved = selectAccountPerpsOperation(getGlobal(), accountId, operation.id) ?? operation;
    result = getPerpsOperationAfterSubmissionError(saved, getPerpsErrorCode(err), false);
  }

  // The handler that stores the operation saves the cache, which may throw, and the progress must still end
  try {
    actions.apiUpdate({ type: 'perpsOperationUpdated', operation: result });
  } finally {
    const isOutdated = result.state === 'failed'
      && PERPS_OUTDATED_QUOTE_ERRORS.some((code) => result.error?.includes(code));
    const hasPositionChanged = result.state === 'failed'
      && PERPS_POSITION_CHANGED_ERRORS.some((code) => result.error?.includes(code));
    const shownTrade = getGlobal().perps.trade;
    const isHandedOver = quote.kind !== 'leverage' && (shownTrade?.id !== tradeId || shownTrade.step !== 'progress');
    if (isOutdated || hasPositionChanged) setGlobal(hidePerpsOperationBanner(getGlobal(), result));

    if (hasPositionChanged) {
      const update: Partial<PerpsTradeState> = {
        step: 'review', operationId: undefined, error: 'PerpsPositionChanged', reviewNotice: undefined,
      };
      if (isHandedOver) {
        if (finishPerpsFeedback(result, true) && restoreSubmittedTrade(trade, 'review')) {
          updateCurrentTrade(tradeId, update);
        }
      } else {
        updateProgressTrade(tradeId, update);
      }
    } else if (isHandedOver) {
      if (isOutdated) {
        if (finishPerpsFeedback(result, true) && restoreSubmittedTrade(trade, 'review')) {
          actions.preparePerpsTrade({ isConfirming: true });
        }
      } else {
        finishPerpsFeedback(result);
      }
    } else if (isOutdated) {
      if (updateProgressTrade(tradeId, { step: 'review', operationId: undefined })) {
        actions.preparePerpsTrade({ isConfirming: true });
      }
    } else {
      // A rejected quote is spent, so the Review screen keeps its figures with the reason, and the user goes back.
      // The receipt can already have replaced the progress, once the deposit went out. The rejection still opens the
      // status; a trade the user already closed gets the same text in a dialog.
      const error = result.error ?? 'PerpsOrderRejected';

      const shownOnReview = updateProgressTrade(tradeId, result.state === 'failed'
        ? { step: 'review', operationId: undefined, error }
        : { step: 'receipt' });

      if (!shownOnReview && result.state === 'failed' && !updateCurrentTrade(tradeId, { step: 'status' })) {
        actions.showDialog({ message: getPerpsErrorKey(error) });
      }
    }
  }

  // `perpsOperationUpdated` reads the positions and the trade of a completed order
  if (selectCurrentAccountId(getGlobal()) === accountId
    && !isPerpsOrderCompleted(result, selectCurrentAccountState(getGlobal())?.operations)) {
    actions.loadPerpsSnapshot();
    // The fill update already fetched a close. A subsequent withdrawal can add details to its receipt.
    const isFilledClose = result.kind === 'close' && result.orderId !== undefined && isPerpsTradeFilled(result);
    if (!isFilledClose || result.withdrawalAmount !== undefined) {
      actions.loadPerpsHistory(result.orderId !== undefined ? { source: 'public' } : undefined);
    }
  }
}));

addActionHandler('loadPerpsReceiptDetails', async (global, _, { operationId }) => {
  const accountId = selectCurrentAccountId(global);
  const accountState = selectCurrentAccountState(global);
  const operation = accountState?.perpsOperations?.[operationId];
  const receipt = accountState?.perpsReceipts?.[operationId];
  if (!accountId || !operation || !receipt) return;

  const perps = selectAccountPerps(global, accountId);
  const fill = findPerpsOperationFill(operation, perps?.history?.fills, accountState.operations);
  const position = receipt.position
    ?? findPerpsReceiptPosition(operation, receipt.quote, perps?.snapshot, fill);
  if (position !== receipt.position) {
    setGlobal(updatePerpsReceipt(global, accountId, operationId, { position }));
  }

  // The inputs are compared by content, since each reload of the history and the snapshot brings new objects
  const inputs = [operation, position, fill];
  if (receipt.details && areDeepEqual(receiptDetailsInputs.get(operationId), inputs)) return;

  const details = await callApi('perpsGetReceiptDetails', {
    quote: receipt.quote,
    operation,
    position,
    fill,
  });
  if (!details) return;

  receiptDetailsInputs.set(operationId, inputs);
  setGlobal(updatePerpsReceipt(getGlobal(), accountId, operationId, { details }));
});

addActionHandler('preparePerpsWithdrawal', async (global, _, { operationId }) => {
  const accountId = selectCurrentAccountId(global);
  const { trade } = global.perps;
  if (!accountId || trade?.step !== 'status' || trade.accountId !== accountId || trade.isPreparing) return;

  // The withdrawal is signed like an order, so it needs trading to be available
  const availability = selectCurrentAccountPerps(global)?.snapshot?.tradingAvailability;
  if (!availability?.isAvailable) {
    setGlobal(updatePerpsTrade(global, { error: availability?.reason ?? 'PerpsUnavailable' }));
    return;
  }

  setGlobal(updatePerpsTrade(global, { isPreparing: true, error: undefined }));

  try {
    const withdrawalAmount = await callApiWithThrow('perpsPrepareWithdrawal', accountId, operationId);
    if (!withdrawalAmount) throw new Error('PerpsUnavailable');

    updateCurrentTrade(trade.id, {
      step: 'withdrawal',
      operationId,
      withdrawalAmount,
      isPreparing: undefined,
    });
  } catch (err) {
    updateCurrentTrade(trade.id, { isPreparing: undefined, error: getPerpsErrorCode(err) });
  }
});

addActionHandler('submitPerpsWithdrawal', withEnclaveSessionRelease(async (
  global, actions, { operationId, enclaveToken },
) => {
  const accountId = selectCurrentAccountId(global);
  const { trade } = global.perps;
  const saved = accountId && selectAccountPerpsOperation(global, accountId, operationId);
  if (!accountId || !saved || trade?.step !== 'withdrawalPassword' || trade.accountId !== accountId) return;

  const operation: ApiPerpsOperation = { ...saved, state: 'running', stage: 'preparing' };

  try {
    persistPerpsSubmission(operation);
  } catch (err) {
    updateCurrentTrade(trade.id, { step: 'withdrawal', error: getPerpsErrorCode(err) });
    return;
  }

  global = clearPerpsTrade(getGlobal());
  setGlobal(selectOpenSection(global) === 'futures' ? updatePerpsNavigation(global, { screen: 'home' }) : global);
  startPerpsFeedback(operation);

  let result: ApiPerpsOperation;
  executingOperationIds.add(operationId);
  try {
    const retried = await callApiWithThrow('perpsRetryWithdrawal', accountId, enclaveToken, operationId);
    if (!retried) throw new Error('PerpsExecutionUnknown');
    result = retried;
  } catch (err) {
    const current = selectAccountPerpsOperation(getGlobal(), accountId, operationId) ?? operation;
    result = getPerpsOperationAfterSubmissionError(current, getPerpsErrorCode(err), true);
  }

  // The handler that stores the operation saves the cache, which may throw, and the retry must still end
  try {
    actions.apiUpdate({ type: 'perpsOperationUpdated', operation: result });
  } finally {
    executingOperationIds.delete(operationId);
  }

  // `perpsOperationUpdated` reads the positions and the trade of a completed order
  if (selectCurrentAccountId(getGlobal()) === accountId
    && !isPerpsOrderCompleted(result, selectCurrentAccountState(getGlobal())?.operations)) {
    actions.loadPerpsSnapshot();
  }
}));

addActionHandler('startPerpsBalanceWithdrawal', (global, actions) => {
  const accountId = selectCurrentAccountId(global);
  if (!accountId || global.perps.trade?.step === 'progress') return;

  // An unresolved operation holds the balance, so the tap opens its status instead
  const blockingOperation = selectPerpsBlockingOperation(global);
  if (blockingOperation) {
    actions.openPerpsOperation({ operationId: blockingOperation.id });
    return;
  }

  const accountPerps = selectCurrentAccountPerps(global);
  if (!accountPerps?.snapshot?.tradingAvailability?.isAvailable) return;

  const previous = selectPerpsOperations(global)?.find((operation) => operation.kind === 'withdraw');
  if (previous?.state === 'completed' && accountPerps.snapshot.timestamp <= previous.createdAt) {
    actions.openPerpsOperation({ operationId: previous.id });
    actions.loadPerpsSnapshot();
    return;
  }

  setGlobal(setPerpsTrade(global, {
    id: generateUniqueId(),
    accountId,
    step: 'balanceWithdrawal',
    // A withdrawal involves no market, so the side and the leverage are placeholders
    assetId: PERPS_BALANCE_WITHDRAWAL_ASSET_ID,
    side: 'long',
    amount: '',
    leverage: PERPS_DEFAULT_LEVERAGE,
  }));
  actions.preparePerpsBalanceWithdrawal();
});

// The review opens with the first quote, so a failure before it is a toast
addActionHandler('preparePerpsBalanceWithdrawal', async (global, actions, payload) => {
  const { trade } = global.perps;
  if (trade?.step !== 'balanceWithdrawal' || trade.isPreparing) return;

  const isRefresh = Boolean(trade.balanceWithdrawal);
  setGlobal(updatePerpsTrade(global, { isPreparing: true, error: undefined }));

  try {
    const quote = await callApiWithThrow('perpsPrepareBalanceWithdrawal', trade.accountId);
    if (!quote || quote.accountId !== trade.accountId) throw new Error('PerpsUnavailable');

    // An operation that started meanwhile holds the balance, so the review does not open
    if (!isRefresh && selectPerpsBlockingOperation(getGlobal())) {
      if (getGlobal().perps.trade?.id === trade.id) setGlobal(clearPerpsTrade(getGlobal()));
      return;
    }

    const hasChanged = isRefresh && !isSameWithdrawal(trade.balanceWithdrawal, quote);
    const isUpdated = updateCurrentTrade(trade.id, {
      balanceWithdrawal: quote,
      isPreparing: undefined,
      ...(hasChanged && { reviewNotice: 'PerpsBalanceWithdrawalUpdated' }),
    });

    // The confirmation goes on to the password once the fresh quote shows the amounts the user confirmed
    if (isUpdated && payload?.shouldConfirm && !hasChanged) {
      actions.confirmPerpsBalanceWithdrawal();
    }
  } catch (err) {
    const error = getPerpsErrorCode(err);
    if (isRefresh) {
      updateCurrentTrade(trade.id, { isPreparing: undefined, error });
    } else if (getGlobal().perps.trade?.id === trade.id) {
      setGlobal(clearPerpsTrade(getGlobal()));
      actions.showError({ error: getTranslation(getPerpsErrorKey(error)) });
    }
  }
});

addActionHandler('confirmPerpsBalanceWithdrawal', (global, actions) => {
  const { trade } = global.perps;
  const quote = trade?.balanceWithdrawal;
  if (trade?.step !== 'balanceWithdrawal' || trade.isPreparing || !quote
    || quote.accountId !== trade.accountId || trade.accountId !== selectCurrentAccountId(global)) return;

  const accountPerps = selectCurrentAccountPerps(global);
  const availability = accountPerps?.snapshot?.tradingAvailability;
  if (!availability?.isAvailable || selectPerpsBlockingOperation(global)) {
    setGlobal(updatePerpsTrade(global, { error: availability?.reason ?? 'PerpsOperationPending' }));
    return;
  }

  // The password authorizes exactly the withdrawal on screen, and the SDK holds a quote for a minute only
  if (quote.expiresAt <= Date.now()) {
    actions.preparePerpsBalanceWithdrawal({ shouldConfirm: true });
    return;
  }

  setGlobal(updatePerpsTrade(global, { step: 'balanceWithdrawalPassword', reviewNotice: undefined, error: undefined }));
});

addActionHandler('submitPerpsBalanceWithdrawal', withEnclaveSessionRelease(async (
  global, actions, { enclaveToken },
) => {
  const { trade } = global.perps;
  const quote = trade?.balanceWithdrawal;

  // The trade leaves the password screen when its operation starts, so a repeated confirmation does nothing
  if (trade?.step !== 'balanceWithdrawalPassword' || !quote
    || quote.accountId !== trade.accountId || trade.accountId !== selectCurrentAccountId(global)) return;

  const accountPerps = selectCurrentAccountPerps(global);
  if (selectPerpsBlockingOperation(global)) {
    setGlobal(updatePerpsTrade(global, { step: 'balanceWithdrawal', error: 'PerpsOperationPending' }));
    return;
  }

  const snapshot = accountPerps?.snapshot;
  // A snapshot taken after the quote was made shows whether the balance changed since the review
  if (quote.expiresAt <= Date.now() || (snapshot && snapshot.timestamp > quote.expiresAt - PERPS_QUOTE_LIFETIME
    && !isSameWithdrawal(snapshot.balanceWithdrawal, quote))) {
    setGlobal(updatePerpsTrade(global, { step: 'balanceWithdrawal' }));
    actions.preparePerpsBalanceWithdrawal();
    return;
  }

  const { id: tradeId, accountId } = trade;
  const operation: ApiPerpsOperation = {
    id: generateUniqueId(),
    accountId,
    assetId: PERPS_BALANCE_WITHDRAWAL_ASSET_ID,
    kind: 'withdraw',
    state: 'running',
    stage: 'preparing',
    createdAt: Date.now(),
    withdrawalAmount: quote.amount,
    balanceWithdrawal: quote,
  };

  try {
    persistPerpsSubmission(operation);
  } catch (err) {
    updateCurrentTrade(tradeId, { step: 'balanceWithdrawal', error: getPerpsErrorCode(err) });
    return;
  }

  updateCurrentTrade(tradeId, { step: 'progress', operationId: operation.id, error: undefined });

  let result: ApiPerpsOperation | undefined;
  try {
    result = await callApiWithThrow('perpsExecuteBalanceWithdrawal', accountId, enclaveToken, quote.id, operation.id);
    if (!result || !isSameOperation(result, operation)) throw new Error('PerpsExecutionUnknown');
  } catch (err) {
    const saved = selectAccountPerpsOperation(getGlobal(), accountId, operation.id) ?? operation;
    result = getPerpsOperationAfterSubmissionError(saved, getPerpsErrorCode(err), false);
  }

  // The handler that stores the operation saves the cache, which may throw, and the progress must still end
  try {
    actions.apiUpdate({ type: 'perpsOperationUpdated', operation: result });
  } finally {
    const isOutdated = result.state === 'failed'
      && PERPS_OUTDATED_QUOTE_ERRORS.some((code) => result.error?.includes(code));
    if (isOutdated) {
      setGlobal(hidePerpsOperationBanner(getGlobal(), result));
      if (updateProgressTrade(tradeId, { step: 'balanceWithdrawal', operationId: undefined })) {
        actions.preparePerpsBalanceWithdrawal();
      }
    } else {
      updateProgressTrade(tradeId, result.state === 'failed'
        ? { step: 'balanceWithdrawal', operationId: undefined, error: result.error ?? 'PerpsWithdrawalRejected' }
        : { step: 'status' });
    }
  }

  if (selectCurrentAccountId(getGlobal()) === accountId) {
    actions.loadPerpsSnapshot();
  }
}));

function isSameWithdrawal(
  preview: ApiPerpsBalanceWithdrawalPreview | undefined,
  quote: ApiPerpsBalanceWithdrawalQuote,
) {
  return preview !== undefined && preview.balance === quote.balance && preview.amount === quote.amount
    && preview.receiveAmount === quote.receiveAmount && preview.firstTransferFee === quote.firstTransferFee;
}

function restoreSubmittedTrade(trade: PerpsTradeState, step: PerpsTradeStep) {
  const global = getGlobal();
  if (global.perps.trade || selectCurrentAccountId(global) !== trade.accountId) return false;

  setGlobal(setPerpsTrade(global, { ...trade, step, operationId: undefined }));
  return true;
}

function withDepositToken(trade: PerpsTradeState, depositTokenId: string): PerpsTradeState {
  return { ...trade, depositTokenId, fundingSource: undefined, hasSelectedFundingSource: true };
}

function buildOpenTrade(
  global: ReturnType<typeof getGlobal>,
  accountId: string,
  asset: ApiPerpsMarketAsset,
  side: ApiPerpsPositionSide,
  step: PerpsTradeStep,
  amount = '',
  leverage = Math.min(PERPS_DEFAULT_LEVERAGE, asset.maxLeverage),
): PerpsTradeState {
  return {
    id: generateUniqueId(),
    accountId,
    kind: 'open',
    step,
    assetId: asset.id,
    side,
    amount,
    leverage,
    fundingSource: selectCurrentAccountId(global) === accountId
      && selectIsPerpsBalanceEnough(global, asset.id, leverage, amount) ? 'balance' : undefined,
  };
}

function isPerpsAssetShown(global: GlobalState, assetId: string) {
  const { navigation } = global.perps;

  return Boolean(global.isFuturesOpen) && navigation.assetId === assetId
    && (navigation.screen === 'market' || navigation.screen === 'position');
}

/**
 * A deposit that the order already sent waits on the Futures balance, so the retried order pays from the balance and
 * does not send the token again
 */
function buildRetriedTrade(
  operation: ApiPerpsOperation, quote: ApiPerpsQuote, position?: ApiPerpsAccountPosition,
): ActionPayloads['startPerpsTrade'] | undefined {
  const { kind, assetId } = operation;
  if (kind === 'withdraw' || kind === 'leverage') return undefined;
  if (position && position.side !== quote.side) return undefined;
  if (kind === 'close') return position ? { kind: 'close', assetId } : undefined;

  const hasDepositLanded = Boolean(operation.depositTxHash);
  const depositTokenId = hasDepositLanded ? undefined : quote.nearIntents?.tokenId;
  const change = Big(quote.inputAmount).minus(quote.previousCollateral ?? 0).abs();
  if (!position) {
    if (kind === 'reduce') return undefined;

    return {
      kind: 'open',
      assetId,
      side: quote.side,
      form: {
        amount: roundPerpsFormAmount(change),
        leverage: quote.leverage,
        depositTokenId,
        ...(hasDepositLanded && { isPaidFromBalance: true }),
      },
    };
  }

  const current = Big(position.collateral);
  const target = operation.error === 'PerpsPartialFill' ? Big(quote.inputAmount)
    : kind === 'reduce' ? current.minus(change) : current.plus(change);

  return {
    kind: 'edit',
    assetId,
    form: {
      amount: roundPerpsFormAmount(target.gt(0) ? target : Big(0)),
      ...(kind !== 'reduce' && { depositTokenId }),
      ...(kind !== 'reduce' && hasDepositLanded && { isPaidFromBalance: true }),
    },
  };
}

function roundPerpsFormAmount(amount: Big) {
  return amount.round(PERPS_AMOUNT_DECIMALS, Big.roundDown).toFixed();
}

/** Applies a late result only to the trade that requested it. The user may have closed it or started another. */
function updateCurrentTrade(tradeId: string, update: Partial<PerpsTradeState>) {
  const global = getGlobal();
  if (global.perps.trade?.id !== tradeId) return false;

  setGlobal(updatePerpsTrade(global, update));
  return true;
}

/** Applies the result of an execution while its progress is on screen. Its receipt or status may have replaced it. */
function updateProgressTrade(tradeId: string, update: Partial<PerpsTradeState>) {
  const { trade } = getGlobal().perps;
  if (trade?.id !== tradeId || trade.step !== 'progress') return false;

  return updateCurrentTrade(tradeId, update);
}

/** The trade is still open with the inputs of `draft`, so a reply for that draft belongs to it */
function isCurrentDraft(tradeId: string, draft: ApiPerpsDraftRequest, leverage?: number) {
  const current = getGlobal().perps.trade;

  return current?.id === tradeId && areDeepEqual(buildTradeDraft(current, leverage), draft);
}

/** The draft the form would send now, including the Near Intents token when one is selected. */
function buildTradeDraft(trade: PerpsTradeState, leverage?: number) {
  const { slippage } = getGlobal().perps;

  return buildPerpsDraft(trade, { leverage, depositFrom: readNearDeposit(trade), slippage });
}

function isNearIncrease(trade: PerpsTradeState) {
  if (!trade.currentCollateral) return false;

  return Big(trade.amount || 0).gt(trade.currentCollateral);
}

// The edit field is the new collateral. Only an increase deposits; a reduce releases margin to the wallet.
function isNearDepositTrade(trade: PerpsTradeState) {
  return Boolean(trade.depositTokenId) && (trade.kind === 'open' || (trade.kind === 'edit' && isNearIncrease(trade)));
}

function readNearDeposit(trade: PerpsTradeState) {
  if (!isNearDepositTrade(trade)) return undefined;

  const asset = getGlobal().perps.depositAssets?.find((item) => item.tokenId === trade.depositTokenId);
  if (!asset) return undefined;

  return {
    tokenId: asset.tokenId,
    symbol: asset.symbol,
    decimals: asset.decimals,
    blockchain: asset.blockchain,
    ...(asset.contract ? { contract: asset.contract } : undefined),
  };
}

function isQuoteOfTrade(quote: ApiPerpsQuote, { accountId, assetId }: PerpsTradeState) {
  return quote.accountId === accountId && quote.assetId === assetId;
}

function isCurrentTradePreparation(trade: PerpsTradeState, draft: ApiPerpsDraftRequest) {
  const global = getGlobal();
  const current = global.perps.trade;

  return current?.id === trade.id && current.accountId === trade.accountId
    && selectCurrentAccountId(global) === trade.accountId && current.step === trade.step
    && current.quote?.id === trade.quote?.id && areDeepEqual(buildTradeDraft(current), draft);
}

function isSameReviewedPosition(previous: ApiPerpsQuote, quote: ApiPerpsQuote) {
  return previous.accountId === quote.accountId && previous.assetId === quote.assetId
    && previous.kind === quote.kind && previous.side === quote.side
    && previous.previousLeverage === quote.previousLeverage && previous.isCross === quote.isCross
    && (previous.previousSize === quote.previousSize || isPerpsAmountEqual(previous.previousSize, quote.previousSize));
}

function isSameOperation(operation: ApiPerpsOperation, other: ApiPerpsOperation) {
  return operation.id === other.id
    && operation.accountId === other.accountId
    && operation.assetId === other.assetId
    && operation.kind === other.kind;
}

function buildInitialOperation(
  accountId: string,
  quote: ApiPerpsQuote,
  kind: ApiPerpsOperationKind,
): ApiPerpsOperation {
  return {
    id: generateUniqueId(),
    accountId,
    assetId: quote.assetId,
    kind,
    state: 'running',
    stage: 'preparing',
    createdAt: Date.now(),
    withdrawalRequestedAmount: quote.kind === 'reduce' && quote.modify?.depositAmount !== undefined
      ? String(quote.modify.depositAmount)
      : undefined,
  };
}
