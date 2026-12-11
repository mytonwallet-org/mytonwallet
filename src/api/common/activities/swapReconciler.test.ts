import type { ApiActivity, ApiSwapActivity, ApiTransactionActivity } from '../../types';

import {
  activitiesFromActionsPage,
  activitiesFromBackendRows,
  activitiesFromSocketMessage,
  backendRowsOf,
  fixtures,
  localSwapRowOf,
  meta,
  socketMessage,
  visible,
  wallet2,
  wallet3,
} from '../../../../tests/helpers/swapReconcilerFixtures';
import {
  labelPerpsDepositActivities,
  preserveActivityStatusProgress,
  projectSwapActivities,
  reconcileActivityUpdate,
  uniqueSwapRows,
} from './swapReconciler';

const NOW = 1_788_462_500_000;

const ids = (activities: readonly ApiActivity[]) => activities.map(({ id }) => id);
const idsWithStatus = (activities: readonly ApiActivity[]) => activities.map(({ id, status }) => [id, status]);
const hiddenIds = (activities: readonly ApiActivity[]) => ids(activities.filter(({ shouldHide }) => shouldHide));
const findOutgoingTransfer = (activities: readonly ApiActivity[]) => activities.find((activity) => {
  return activity.kind === 'transaction' && !activity.isIncoming && Boolean(activity.externalMsgHashNorm);
})!;

const transactionActivity = (
  overrides: Partial<ApiTransactionActivity> = {},
): ApiTransactionActivity => ({
  kind: 'transaction',
  id: 'tx-id',
  timestamp: NOW,
  amount: 1n,
  fee: 0n,
  tokenId: 'bitcoin',
  fromAddress: 'from',
  toAddress: 'to',
  isIncoming: true,
  normalizedAddress: 'to',
  status: 'pending',
  ...overrides,
});

const swapActivity = (overrides: Partial<ApiSwapActivity> = {}): ApiSwapActivity => ({
  kind: 'swap',
  id: 'swap-id::backend-swap',
  timestamp: NOW,
  status: 'pending',
  from: 'ton:EQD0vdSA_NedR9uvbgN9EikRX-suesDxGeFg69XQMavfLqIw',
  to: 'ton:EQAJ8uWd7EBqsmpSWaRdf_I-8R8-XHwh3gsNKhy-UrdrPcUo',
  fromAmount: '1',
  toAmount: '2',
  fromTokenId: 'ton:native',
  toTokenId: 'usdt',
  hashes: [],
  transactionIds: {},
  ...overrides,
} as ApiSwapActivity);

describe('preserveActivityStatusProgress', () => {
  it('keeps a failed deposit visibly failed when pending provider history arrives later', () => {
    const cex = {
      payinAddress: 'deposit', payoutAddress: 'destination', transactionId: 'provider-id',
      status: 'failed' as const,
    };
    const existing = swapActivity({ status: 'failed', cex });
    const incoming = swapActivity({ status: 'pendingTrusted', cex: { ...cex, status: 'waiting' } });
    expect(preserveActivityStatusProgress(existing, incoming)).toMatchObject({
      status: 'failed', cex: { status: 'failed' },
    });
  });

  describe('the fee of a CEX deposit a relayer may pay', () => {
    const solanaCexSwap = (overrides: Partial<ApiSwapActivity> = {}) => swapActivity({
      from: 'solana:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      networkFee: '0.005',
      hashes: ['deposit-signature'],
      transactionIds: {},
      shouldLoadDetails: true,
      cex: { payinAddress: 'deposit', payoutAddress: 'destination', transactionId: 'provider-id', status: 'waiting' },
      ...overrides,
    });
    const read = { networkFee: '0.503762', extra: { isGasless: true }, shouldLoadDetails: undefined };

    it('survives the backend row, which still carries the native estimate', () => {
      const merged = preserveActivityStatusProgress(solanaCexSwap(read), solanaCexSwap({ status: 'completed' }));

      expect(merged).toMatchObject({ ...read, status: 'completed' });
      expect(merged.shouldLoadDetails).toBeUndefined();
    });

    it('survives a backend row fetched before the deposit was recorded', () => {
      const incoming = solanaCexSwap({ hashes: [], shouldLoadDetails: false });

      expect(preserveActivityStatusProgress(solanaCexSwap(read), incoming)).toMatchObject(read);
    });

    it('survives every backend row fetched before the deposit was recorded, not only the first', () => {
      const incoming = solanaCexSwap({ hashes: [], shouldLoadDetails: false });
      const once = preserveActivityStatusProgress(solanaCexSwap(read), incoming);

      expect(once.hashes).toEqual(['deposit-signature']);
      expect(preserveActivityStatusProgress(once, incoming)).toMatchObject(read);
    });

    it('is read again for a row cached before the chain was asked', () => {
      const cached = solanaCexSwap({ shouldLoadDetails: undefined });

      expect(preserveActivityStatusProgress(cached, solanaCexSwap())).toMatchObject({
        networkFee: '0.005', shouldLoadDetails: true,
      });
    });

    it('is read again when the row names another deposit', () => {
      const incoming = solanaCexSwap({ hashes: ['other-signature'] });

      expect(preserveActivityStatusProgress(solanaCexSwap(read), incoming).shouldLoadDetails).toBe(true);
    });

    it('gives way to the one an incoming row read from the chain', () => {
      // The backend transport reads the fee from the chain itself, and the wallet guessed it at submit
      const guessed = solanaCexSwap({ extra: { isGasless: false }, shouldLoadDetails: undefined });
      const incoming = solanaCexSwap({ ...read, status: 'completed' });

      expect(preserveActivityStatusProgress(guessed, incoming)).toMatchObject({ ...read, status: 'completed' });
    });
  });

  it('preserves existing transaction ETA when incoming REST activity has no ETA and status is not older', () => {
    const existing = transactionActivity({ etaSeconds: 600, status: 'pending' });
    const incoming = transactionActivity({ etaSeconds: undefined, status: 'pending' });

    expect(preserveActivityStatusProgress(existing, incoming)).toEqual(expect.objectContaining({
      etaSeconds: 600,
      status: 'pending',
    }));
  });

  it('uses incoming transaction ETA when it is provided', () => {
    const existing = transactionActivity({ etaSeconds: 600, status: 'pending' });
    const incoming = transactionActivity({ etaSeconds: 300, status: 'pending' });

    expect(preserveActivityStatusProgress(existing, incoming)).toEqual(expect.objectContaining({
      etaSeconds: 300,
      status: 'pending',
    }));
  });

  it('preserves existing ETA and better status when incoming transaction has no ETA and worse status', () => {
    const existing = transactionActivity({ etaSeconds: 600, status: 'pendingTrusted' });
    const incoming = transactionActivity({ etaSeconds: undefined, status: 'pending' });

    expect(preserveActivityStatusProgress(existing, incoming)).toEqual(expect.objectContaining({
      etaSeconds: 600,
      status: 'pendingTrusted',
    }));
  });

  it('does not preserve ETA for non-transaction or different-kind activity updates', () => {
    const existingTransaction = transactionActivity({ etaSeconds: 600, status: 'pendingTrusted' });
    const incomingSwap = swapActivity({ status: 'pending' });
    expect(preserveActivityStatusProgress(existingTransaction, incomingSwap)).toBe(incomingSwap);

    const existingSwap = swapActivity({ status: 'pendingTrusted' });
    const incomingSwapWithWorseStatus = swapActivity({ status: 'pending' });
    expect(preserveActivityStatusProgress(existingSwap, incomingSwapWithWorseStatus)).toEqual({
      ...incomingSwapWithWorseStatus,
      status: 'pendingTrusted',
    });
  });

  it('does not replace a terminal LI.FI outcome with an older pending backend snapshot', () => {
    const lifi = { quotedTo: 'arbitrum:native', quotedToAmount: '2' };
    const settled = swapActivity({
      status: 'failed', toAmount: '1', lifi: { ...lifi, outcome: 'refunded' },
    });
    const stale = swapActivity({ status: 'pendingTrusted', toAmount: '2', lifi });

    expect(preserveActivityStatusProgress(settled, stale)).toMatchObject({
      status: 'failed', toAmount: '1', lifi: { outcome: 'refunded' },
    });
  });

  it('keeps the token fee of a swap when its row comes without the activity that paid it', () => {
    const withFee = swapActivity({ status: 'pendingTrusted', networkFee: '0.025', extra: { isGasless: true } });
    const withoutFee = swapActivity({ status: 'completed', networkFee: '0' });

    expect(preserveActivityStatusProgress(withFee, withoutFee)).toMatchObject({
      status: 'completed', networkFee: '0.025', extra: { isGasless: true },
    });
  });

  it('takes the token fee an incoming swap row states over the one held', () => {
    const held = swapActivity({ networkFee: '0.03', extra: { isGasless: true } });
    const incoming = swapActivity({ networkFee: '0.025', extra: { isGasless: true } });

    expect(preserveActivityStatusProgress(held, incoming)).toBe(incoming);
  });
});

describe('preserveActivityStatusProgress for a DEX summary settled by its chain legs', () => {
  const reconciliation = (hiddenSourceActionIds: string[]) => ({
    operationId: 'swap:swap-id',
    sourceActionIds: ['swap-id::backend-swap', ...hiddenSourceActionIds],
    hiddenSourceActionIds,
    reason: 'ton-aggregated-swap' as const,
  });
  const settled = swapActivity({
    status: 'completed', toAmount: '3', extra: { reconciliation: reconciliation(['leg-1', 'leg-2']) },
  });

  it('keeps it over a row that knows none or a part of its legs', () => {
    const withoutLegs = swapActivity({ status: 'pendingTrusted', extra: { reconciliation: reconciliation([]) } });
    const withOneLeg = swapActivity({ status: 'completed', extra: { reconciliation: reconciliation(['leg-2']) } });
    const rawBackendRow = swapActivity({ status: 'failed' });

    expect(preserveActivityStatusProgress(settled, withoutLegs)).toBe(settled);
    expect(preserveActivityStatusProgress(settled, withOneLeg)).toBe(settled);
    expect(preserveActivityStatusProgress(settled, rawBackendRow)).toBe(settled);
  });

  it('keeps it over a row that is still in progress, whatever legs that one knows', () => {
    const inProgress = swapActivity({ status: 'pendingTrusted', extra: { reconciliation: reconciliation(['leg-3']) } });

    expect(preserveActivityStatusProgress(settled, inProgress)).toBe(settled);
  });

  it('gives way to a row that knows the same legs or another one', () => {
    const withSameLegs = swapActivity({
      status: 'completed', extra: { reconciliation: reconciliation(['leg-1', 'leg-2']) },
    });
    const withAnotherLeg = swapActivity({ status: 'completed', extra: { reconciliation: reconciliation(['leg-3']) } });

    expect(preserveActivityStatusProgress(settled, withSameLegs)).toBe(withSameLegs);
    expect(preserveActivityStatusProgress(settled, withAnotherLeg)).toBe(withAnotherLeg);
  });

  it('gives way to the raw actions of a route that failed in part', () => {
    const deaggregated = swapActivity({
      status: 'failed',
      shouldHide: true,
      extra: { reconciliation: { ...reconciliation([]), reason: 'ton-partial-failure-deaggregated' } },
    });

    expect(preserveActivityStatusProgress(settled, deaggregated)).toBe(deaggregated);
  });

  it('does not hold back a summary that is still in progress', () => {
    const inProgress = { ...settled, status: 'pendingTrusted' as const };
    const completedByBackend = swapActivity({ status: 'completed' });

    expect(preserveActivityStatusProgress(inProgress, completedByBackend)).toBe(completedByBackend);
  });

  it('gives way to a provider row when the stored copy has lost its provider details', () => {
    const lifi = { quotedTo: 'arbitrum:native', quotedToAmount: '2', outcome: 'refunded' as const };
    const refunded = swapActivity({ status: 'failed', toAmount: '0.975', lifi });
    const bridged = swapActivity({ status: 'completed', toAmount: '4', layerzero: { quoteId: 'quote' } });

    expect(preserveActivityStatusProgress(settled, refunded)).toBe(refunded);
    expect(preserveActivityStatusProgress(settled, bridged)).toBe(bridged);
  });

  it('leaves the rows a provider or a bridge settles to their backend status', () => {
    const cex = { payinAddress: 'in', payoutAddress: 'out', transactionId: 'id', status: 'finished' as const };
    const settledCex = { ...settled, cex };
    const incomingCex = swapActivity({ status: 'completed', toAmount: '4', cex });

    expect(preserveActivityStatusProgress(settledCex, incomingCex)).toBe(incomingCex);

    const lifi = { quotedTo: 'arbitrum:native', quotedToAmount: '2' };
    const incomingLifi = swapActivity({ status: 'completed', toAmount: '4', lifi });
    expect(preserveActivityStatusProgress({ ...settled, lifi }, incomingLifi)).toBe(incomingLifi);

    const layerzero = { quoteId: 'quote' };
    const incomingLayerzero = swapActivity({ status: 'completed', toAmount: '4', layerzero });
    expect(preserveActivityStatusProgress({ ...settled, layerzero }, incomingLayerzero)).toBe(incomingLayerzero);
  });
});

describe('projectSwapActivities', () => {
  it('keeps the paymaster token fee when the backend row has no native fee', () => {
    const sourceHash = `0x${'d'.repeat(64)}`;
    const backendRow = swapActivity({
      status: 'completed', hashes: [sourceHash], networkFee: '0',
    });
    const sourceLeg = swapActivity({
      id: sourceHash,
      status: 'completed',
      hashes: [],
      networkFee: '0.021319',
      externalMsgHashNorm: sourceHash,
      extra: { isGasless: true },
    });

    const projected = projectSwapActivities([sourceLeg], [backendRow], { fromTime: 0, toTime: NOW });
    const visibleSwap = visible(projected)[0] as ApiSwapActivity;

    expect(visibleSwap).toMatchObject({ networkFee: '0.021319', extra: { isGasless: true } });
    expect(projected.find(({ id }) => id === sourceHash)?.shouldHide).toBe(true);
  });

  it('keeps a pending LI.FI swap pending after its completed source swap leg arrives', () => {
    const sourceHash = `0x${'a'.repeat(64)}`;
    const backendRow = swapActivity({
      status: 'pendingTrusted', hashes: [sourceHash],
      lifi: { quotedTo: 'arbitrum:native', quotedToAmount: '2' },
    });
    const sourceLeg = swapActivity({
      id: sourceHash, status: 'completed', toAmount: '1.9', hashes: [],
    });

    const projected = projectSwapActivities([sourceLeg], [backendRow], { fromTime: 0, toTime: NOW });

    expect(idsWithStatus(visible(projected))).toEqual([[backendRow.id, 'pendingTrusted']]);
    expect((visible(projected)[0] as ApiSwapActivity).toAmount).toBe('2');
    expect(projected.find(({ id }) => id === sourceHash)?.shouldHide).toBe(true);
  });

  it('uses backend LI.FI status even when a matched source leg is marked failed', () => {
    const sourceHash = `0x${'c'.repeat(64)}`;
    const backendRow = swapActivity({
      status: 'pendingTrusted', hashes: [sourceHash],
      lifi: { quotedTo: 'arbitrum:native', quotedToAmount: '2' },
    });
    const sourceLeg = swapActivity({ id: sourceHash, status: 'failed', hashes: [] });

    const projected = projectSwapActivities([sourceLeg], [backendRow], { fromTime: 0, toTime: NOW });

    expect(idsWithStatus(visible(projected))).toEqual([[backendRow.id, 'pendingTrusted']]);
    expect(projected.find(({ id }) => id === sourceHash)?.shouldHide).toBe(true);
  });

  it('corrects a cached false LI.FI completion from backend pending, then applies the terminal outcome', () => {
    const sourceHash = `0x${'b'.repeat(64)}`;
    const lifi = { quotedTo: 'arbitrum:native', quotedToAmount: '2' };
    const backendPending = swapActivity({
      status: 'pendingTrusted', hashes: [sourceHash], lifi,
    });
    const sourceLeg = swapActivity({ id: sourceHash, status: 'completed', hashes: [] });
    const cachedFalseCompletion = { ...backendPending, status: 'completed' as const };

    const corrected = reconcileActivityUpdate(
      [cachedFalseCompletion], [backendPending, sourceLeg], [],
    );
    expect(idsWithStatus(visible(corrected.confirmedActivities)))
      .toEqual([[backendPending.id, 'pendingTrusted']]);
    expect(idsWithStatus(visible(corrected.upsert)))
      .toEqual([[backendPending.id, 'pendingTrusted']]);
    expect(corrected.upsert.find(({ id }) => id === sourceHash)?.shouldHide).toBe(true);

    const terminal = {
      ...backendPending,
      status: 'completed' as const,
      toAmount: '1.8',
      lifi: { ...lifi, outcome: 'completed' as const },
    };
    const settled = reconcileActivityUpdate(
      [corrected.upsert.find(({ id }) => id === backendPending.id)!], [terminal, sourceLeg], [],
    );
    expect(idsWithStatus(visible(settled.confirmedActivities)))
      .toEqual([[terminal.id, 'completed']]);
    expect((visible(settled.confirmedActivities)[0] as ApiSwapActivity).toAmount).toBe('1.8');

    // A subsequent source-only update must not replace the backend's settlement result.
    const sourceOnly = reconcileActivityUpdate(
      [settled.upsert.find(({ id }) => id === terminal.id)!], [sourceLeg], [], [terminal],
    );
    expect(idsWithStatus(visible(sourceOnly.upsert))).toEqual([[terminal.id, 'completed']]);
  });

  it('does not replace a terminal LI.FI partial or refund outcome with source leg results', () => {
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const partial = {
      ...backendRow,
      status: 'completed' as const,
      toAmount: '0.975',
      lifi: { outcome: 'partial' as const, quotedTo: 'arbitrum:native', quotedToAmount: '1' },
    };
    const projectedPartial = projectSwapActivities(chainRows, [partial], { fromTime: 0, toTime: NOW });
    expect((visible(projectedPartial)[0] as ApiSwapActivity).toAmount).toBe('0.975');
    expect((visible(projectedPartial)[0] as ApiSwapActivity).lifi?.outcome).toBe('partial');

    const refunded = { ...partial, status: 'failed' as const, lifi: { ...partial.lifi, outcome: 'refunded' as const } };
    const projectedRefund = projectSwapActivities(chainRows, [refunded], { fromTime: 0, toTime: NOW });
    expect((visible(projectedRefund)[0] as ApiSwapActivity).status).toBe('failed');
    expect((visible(projectedRefund)[0] as ApiSwapActivity).lifi?.outcome).toBe('refunded');
  });

  it('shows one completed backend row for a finalized Omniston swap and hides its trace actions', () => {
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    expect(backendRow.status).toBe('pendingTrusted'); // the backend still says `pending`

    const projected = projectSwapActivities(chainRows, [backendRow], {
      fromTime: chainRows[0].timestamp,
      toTime: NOW,
    });

    const visibleRows = visible(projected);
    expect(visibleRows).toHaveLength(1);
    const [swap] = visibleRows as ApiSwapActivity[];
    expect(swap.id).toBe(`${meta.case2SwapId}::backend-swap`);
    expect(swap.status).toBe('completed');
    expect(swap.fromAmount).toBe('50.000000000000000000');
    expect(swap.toAmount).toBe('5739.70168589');
    expect(swap.extra?.mtwAggregator).toEqual({
      traceId: 'llavy3Q/XBVWY/2TFi6RXeh7N1c1bwaHMm0T43ny0O8=',
      swapIds: [chainRows[0].id],
      from: 'ton:EQD0vdSA_NedR9uvbgN9EikRX-suesDxGeFg69XQMavfLqIw',
      to: 'ton:EQAJ8uWd7EBqsmpSWaRdf_I-8R8-XHwh3gsNKhy-UrdrPcUo',
    });
    expect(swap.externalMsgHashNorm).toBe(chainRows[0].externalMsgHashNorm); // the details loader reads the trace by it
    expect(swap.traceId).toBe('llavy3Q/XBVWY/2TFi6RXeh7N1c1bwaHMm0T43ny0O8=');

    expect(hiddenIds(projected).sort()).toEqual(ids(chainRows).sort());
    for (const activity of projected) {
      expect(activity.extra?.reconciliation).toEqual({
        operationId: `swap:${meta.case2SwapId}`,
        sourceActionIds: [swap.id, ...ids(chainRows)],
        hiddenSourceActionIds: ids(chainRows),
        reason: 'ton-aggregated-swap',
      });
    }
  });

  it('shows one completed backend row for a finalized DeDust router swap whose fee transfer is already hidden', () => {
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case1WsActions, 'finalized'));
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case1Backend.history));

    const projected = projectSwapActivities(chainRows, [backendRow], {
      fromTime: chainRows[0].timestamp,
      toTime: NOW,
    });

    const [swap] = visible(projected) as ApiSwapActivity[];
    expect(visible(projected)).toHaveLength(1);
    expect(swap.id).toBe(`${meta.case1SwapId}::backend-swap`);
    expect(swap.status).toBe('completed');
    expect(swap.fromAmount).toBe('0.050000000000000000');
    expect(swap.toAmount).toBe('0.067386'); // what the trace delivered, not the 0.067272 quote
    expect(hiddenIds(projected).sort()).toEqual(ids(chainRows).sort());
  });

  it('does not summarize a swap predicted for a dapp transaction under its local row', () => {
    // A local swap row without the built-in swap's intent marker (a TonConnect prediction) owns nothing
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [leg] = chainRows;
    const dappLocalRow = {
      ...leg, id: `${leg.externalMsgHashNorm}:0:local`, status: 'pending' as const, extra: undefined,
    };

    const result = reconcileActivityUpdate([dappLocalRow], chainRows, []);

    expect(ids(visible(result.confirmedActivities))).toEqual([leg.id]);
    expect(result.replacedIds).toEqual({ [dappLocalRow.id]: leg.id });
    expect(result.upsert.every((activity) => !activity.extra?.reconciliation)).toBe(true);
  });

  it('drops the summary row and shows the raw actions when part of the route failed', () => {
    // The recorded Omniston trace with its fee transfer bounced: one leg succeeded, the trace is not a clean route
    const [leg, feeTransfer] = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const bouncedFee = { ...feeTransfer, type: 'bounced' as const, status: 'failed' as const };
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));

    const projected = projectSwapActivities([leg, bouncedFee], [backendRow], { fromTime: 0, toTime: NOW });

    // The fee transfer is hidden by the parser as our fee; the leg stays raw and the summary leaves the feed
    expect(ids(visible(projected))).toEqual([leg.id]);
    expect(projected.find(({ id }) => id === backendRow.id)?.shouldHide).toBe(true);
    expect(projected.find(({ id }) => id === leg.id)?.extra?.reconciliation).toBeUndefined();
    expect(projected.find(({ id }) => id === bouncedFee.id)?.extra?.reconciliation).toBeUndefined();
  });

  it('keeps a swap row that only has a failed status from the backend visible', () => {
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const expiredRow = { ...backendRow, status: 'expired' as const };

    const projected = projectSwapActivities([], [expiredRow], { fromTime: 0, toTime: NOW });

    expect(idsWithStatus(visible(projected))).toEqual([[expiredRow.id, 'expired']]);
  });

  it('shows a fresh history page unchanged when the backend has no rows for it', () => {
    const chainRows = activitiesFromActionsPage(fixtures.initialActions);

    const projected = projectSwapActivities(chainRows, [], { fromTime: chainRows.at(-1)!.timestamp, toTime: NOW });

    expect(ids(visible(projected))).toEqual(ids(visible(chainRows)));
    expect(projected.every((activity) => !activity.extra?.reconciliation)).toBe(true);
  });

  it('emits an unmatched backend row only inside the requested window', () => {
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const { timestamp } = backendRow;

    expect(projectSwapActivities([], [backendRow], { fromTime: timestamp - 1, toTime: NOW })).toHaveLength(1);
    expect(projectSwapActivities([], [backendRow], { fromTime: timestamp + 1, toTime: NOW })).toHaveLength(0);
  });

  it('hides the deposit transfer of a CEX swap and keeps the provider status', () => {
    const chainRows = activitiesFromActionsPage(fixtures.initialActions);
    const deposit = findOutgoingTransfer(chainRows);
    const [case2Row] = backendRowsOf(fixtures.case2Backend.history);
    const [cexRow] = activitiesFromBackendRows([{
      ...case2Row,
      id: '777',
      timestamp: deposit.timestamp - 1000,
      hashes: [deposit.externalMsgHashNorm!],
      cex: { payinAddress: 'payin', payoutAddress: 'payout', status: 'waiting', transactionId: 'cex-1' },
    }]);

    const projected = projectSwapActivities(chainRows, [cexRow], {
      fromTime: chainRows.at(-1)!.timestamp,
      toTime: NOW,
    });

    const swap = projected.find(({ id }) => id === '777::backend-swap')!;
    expect(swap.status).toBe('pendingTrusted');
    expect(swap.extra?.reconciliation?.reason).toBe('cex-swap');
    expect(swap.extra?.mtwAggregator).toBeUndefined();
    expect(swap.traceId).toBeUndefined();
    expect(projected.find(({ id }) => id === deposit.id)?.shouldHide).toBe(true);
  });

  it('keeps the trace id of a summary only beside the message hash of its own trace', () => {
    const pendingRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const held = { ...backendRow, externalMsgHashNorm: 'another-message', traceId: 'trace-of-another-message' };

    const projected = projectSwapActivities(pendingRows, [held], {
      fromTime: pendingRows[0].timestamp,
      toTime: NOW,
    });

    const [swap] = visible(projected) as ApiSwapActivity[];
    expect(swap.externalMsgHashNorm).toBe(pendingRows[0].externalMsgHashNorm);
    expect(swap.traceId).toBeUndefined();
  });
});

describe('uniqueSwapRows', () => {
  it('keeps the trace id of a held row when the backend row of the same swap arrives without it', () => {
    const held = swapActivity({ traceId: 'trace-id' });
    const incoming = swapActivity({ status: 'completed' });

    const [row] = uniqueSwapRows([incoming, held]);

    expect(row.status).toBe('completed');
    expect(row.traceId).toBe('trace-id');
  });

  it('drops a trace id that belongs to another message of the swap', () => {
    const winner = swapActivity({ externalMsgHashNorm: 'message-x' });
    const other = swapActivity({ externalMsgHashNorm: 'message-y', traceId: 'trace-of-message-y' });

    const [row] = uniqueSwapRows([winner, other]);

    expect(row.externalMsgHashNorm).toBe('message-x');
    expect(row.traceId).toBeUndefined();
  });
});

describe('reconcileActivityUpdate', () => {
  const [case2Row] = backendRowsOf(fixtures.case2Backend.history);

  it('keeps the local swap row as the only visible row while its trace is pending', () => {
    const localRow = localSwapRowOf(case2Row);
    const pendingRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));
    expect(pendingRows.map(({ status }) => status)).toEqual(['pending', 'pending']);

    const result = reconcileActivityUpdate([localRow], [], pendingRows);

    expect(result.replacedIds).toEqual({});
    expect(result.removeIds).toEqual([]);
    expect(idsWithStatus(visible(result.upsert))).toEqual([[localRow.id, 'pendingTrusted']]);
    expect(result.pendingActivities?.map(({ id, shouldHide }) => [id, shouldHide]))
      .toEqual(pendingRows.map(({ id }) => [id, true]));
    expect(result.confirmedActivities).toEqual([]);
  });

  it('replaces the local swap row with the backend row once the trace is finalized and enriched', () => {
    const localRow = localSwapRowOf(case2Row);
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [backendRow] = activitiesFromBackendRows([case2Row]);
    const enriched = projectSwapActivities(chainRows, [backendRow], {
      fromTime: chainRows[0].timestamp,
      toTime: NOW,
    });

    const result = reconcileActivityUpdate([localRow], enriched, []);

    expect(result.replacedIds).toEqual({ [localRow.id]: backendRow.id });
    expect(result.removeIds).toEqual([localRow.id]);
    expect(idsWithStatus(visible(result.confirmedActivities))).toEqual([[backendRow.id, 'completed']]);
    expect(ids(visible(result.upsert))).toEqual([backendRow.id]);
    expect(result.pendingActivities).toEqual([]);
  });

  it('keeps the submitted hash of the local row when the backend row arrives without it', () => {
    // The wallet knows the normalized hash before its PATCH reaches the backend; a history slice fetched by time
    // window in that gap returns the row with `hashes: []`, and the finalized legs come raw with it.
    const localRow = localSwapRowOf(case2Row);
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [hashlessRow] = activitiesFromBackendRows([{ ...case2Row, hashes: [] }]);
    const enriched = projectSwapActivities(chainRows, [hashlessRow], {
      fromTime: hashlessRow.timestamp,
      toTime: NOW,
    });
    expect(idsWithStatus(visible(enriched)))
      .toEqual([[chainRows[0].id, 'completed'], [hashlessRow.id, 'pendingTrusted']]);

    const result = reconcileActivityUpdate([localRow], enriched, []);

    expect(result.replacedIds).toEqual({ [localRow.id]: hashlessRow.id });
    expect(idsWithStatus(visible(result.upsert))).toEqual([[hashlessRow.id, 'completed']]);
    expect(hiddenIds(result.upsert).sort()).toEqual(ids(chainRows).sort());
  });

  it('updates a cached pendingTrusted backend row in place when the history delta arrives after a reload', () => {
    const cachedId = `${meta.case2SwapId}::backend-swap`;
    const cached = fixtures.reload1CachedState.top.find(({ id }) => id === cachedId)!;
    expect(cached.status).toBe('pendingTrusted');
    const deltaRows = activitiesFromActionsPage(fixtures.reload1DeltaActions.response);
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.reload1BackendHistory));
    expect(backendRow.status).toBe('completed');
    const enriched = projectSwapActivities(deltaRows, [backendRow], {
      fromTime: deltaRows.at(-1)!.timestamp,
      toTime: NOW,
    });

    const result = reconcileActivityUpdate([], enriched, undefined);

    expect(result.replacedIds).toEqual({});
    expect(idsWithStatus(visible(result.confirmedActivities))).toEqual([[cachedId, 'completed']]);
  });

  describe('a settled DEX summary the platform already holds', () => {
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [backendRow] = activitiesFromBackendRows([case2Row]);
    const settled = projectSwapActivities(chainRows, [backendRow], { fromTime: chainRows[0].timestamp, toTime: NOW });
    const settledRow = settled.find(({ id }) => id === backendRow.id) as ApiSwapActivity;
    // The backend keeps the row pending for a while after the trace is final, and a history window that reaches
    // the row without its trace delivers it alone
    const [rowWithoutLegs] = projectSwapActivities([], [backendRow], { fromTime: 0, toTime: NOW });

    it('starts from a completed summary and a backend row that is still pending', () => {
      expect(settledRow.status).toBe('completed');
      expect(settledRow.extra!.reconciliation!.hiddenSourceActionIds.sort()).toEqual(ids(chainRows).sort());
      expect(rowWithoutLegs).toMatchObject({ id: backendRow.id, status: 'pendingTrusted' });
    });

    it('stays settled when the backend row arrives again without its legs', () => {
      const result = reconcileActivityUpdate([], [rowWithoutLegs], undefined, settled);

      expect(visible(result.upsert)).toEqual([settledRow]);
      expect(visible(result.confirmedActivities)).toEqual([settledRow]);
      expect(hiddenIds(result.upsert)).toEqual([]);
    });

    it('stays settled when the platform sends it back as recent context of a new local row', () => {
      const localTransfer = transactionActivity({ id: 'transfer:local', tokenId: 'toncoin' });

      const result = reconcileActivityUpdate([localTransfer], [settledRow], undefined);

      expect(result.upsert).toEqual([settledRow]);
    });

    it('keeps a later status of a row that never had legs', () => {
      const [completedWithoutLegs] = projectSwapActivities(
        [], [{ ...backendRow, status: 'completed' }], { fromTime: 0, toTime: NOW },
      );

      const result = reconcileActivityUpdate([], [rowWithoutLegs], undefined, [completedWithoutLegs]);

      expect(idsWithStatus(result.upsert)).toEqual([[backendRow.id, 'completed']]);
    });

    it('gives way to the finalized legs while it is still in progress', () => {
      const pendingLegs = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));
      const inProgress = projectSwapActivities(pendingLegs, [backendRow], { fromTime: 0, toTime: NOW });
      expect(idsWithStatus(visible(inProgress))).toEqual([[backendRow.id, 'pendingTrusted']]);

      const result = reconcileActivityUpdate([], settled, undefined, inProgress);

      const [summary] = visible(result.upsert);
      expect(summary).toMatchObject({ id: backendRow.id, status: 'completed', toAmount: settledRow.toAmount });
      expect(summary.extra!.reconciliation!.hiddenSourceActionIds.sort()).toEqual(ids(chainRows).sort());
    });

    it('stays settled when pending rows of its trace arrive after the finalized ones', () => {
      const pendingLegs = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));

      const result = reconcileActivityUpdate([], [], pendingLegs, [settledRow]);

      expect(result.upsert.filter(({ id }) => id === backendRow.id)).toEqual([]);
      expect(result.pendingActivities!.every(({ shouldHide }) => shouldHide)).toBe(true);
    });

    it('is left out of the patch when the update does not concern it', () => {
      const transfer = transactionActivity({ id: 'transfer:chain', tokenId: 'toncoin' });

      const result = reconcileActivityUpdate([], [transfer], undefined, [settledRow]);

      expect(ids(result.upsert)).toEqual([transfer.id]);
    });
  });

  it('retires the local rows of a multi-action trace once the chain has finalized it', () => {
    // A dapp transaction is emulated into one local row per message under the trace's external message hash; the
    // finalized trace brings two actions under that hash, so no row pairs one to one and all of them are retired.
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const { externalMsgHashNorm } = chainRows[0];
    const localRows = [0, 1, 2].map((index) => ({
      ...chainRows[1],
      id: `${externalMsgHashNorm}:${index}:local`,
      status: 'pending' as const,
    }));

    const result = reconcileActivityUpdate(localRows, chainRows, []);

    // One prediction keeps a replacement (an open modal follows it to the chain row), the others are retired
    expect(Object.values(result.replacedIds)).toEqual([chainRows[1].id]);
    expect(result.removeIds.sort()).toEqual(ids(localRows).sort());
  });

  it('does not retire a local transfer without a message hash when a hashless chain row finalizes', () => {
    // Rows of other chains carry no external message hash; an absent hash must never equal another absent hash
    const chainRows = activitiesFromActionsPage(fixtures.initialActions);
    const hashless = { ...findOutgoingTransfer(chainRows), id: '0xevm-finalized', externalMsgHashNorm: undefined };
    const localRow = { ...hashless, id: '0xevm-local::local', status: 'pendingTrusted' as const };

    const result = reconcileActivityUpdate([localRow], [hashless], []);

    expect(result.removeIds).toEqual([]);
    expect(result.replacedIds).toEqual({});
  });

  it('keeps the local rows while the chain rows of the trace are still pending', () => {
    const pendingRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));
    const { externalMsgHashNorm } = pendingRows[0];
    const localRows = [0, 1].map((index) => ({
      ...pendingRows[1],
      id: `${externalMsgHashNorm}:${index}:local`,
      status: 'pending' as const,
    }));

    const result = reconcileActivityUpdate(localRows, [], pendingRows);

    // Only the prediction the pending fee transfer replaces leaves; nothing is retired before finalization
    expect(result.removeIds).toEqual(Object.keys(result.replacedIds));
    expect(result.removeIds).toHaveLength(1);
  });

  it('replaces a local transfer with the chain transaction that carries its message hash', () => {
    const chainRows = activitiesFromActionsPage(fixtures.initialActions);
    const sent = findOutgoingTransfer(chainRows);
    const localRow = { ...sent, id: 'boc-hash::local', status: 'pendingTrusted' as const };

    const result = reconcileActivityUpdate([localRow], [sent], []);

    expect(result.replacedIds).toEqual({ [localRow.id]: sent.id });
    expect(result.removeIds).toEqual([localRow.id]);
    expect(result.confirmedActivities).toEqual([sent]);
  });
});

describe('reconcileActivityUpdate of rows the backend transport has projected', () => {
  const ALL_TIME = { fromTime: 0, toTime: Infinity };
  const [case2Row] = backendRowsOf(fixtures.case2Backend.history);
  const finalizedRows = () => activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
  const pendingRows = () => activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));
  /** The swap row as the backend pushes it: projected over the trace, whose actions the platform never gets */
  const pushedRow = () => {
    const [backendRow] = activitiesFromBackendRows([case2Row]);
    return projectSwapActivities(finalizedRows(), [backendRow], ALL_TIME).find(({ id }) => id === backendRow.id)!;
  };
  const reconcile = (
    previous: ApiActivity[],
    confirmed: ApiActivity[],
    pending?: ApiActivity[],
    context: ApiActivity[] = previous,
  ) => reconcileActivityUpdate(previous, confirmed, pending, context, { isProjectedByBackend: true });

  it('leaves a swap row with the sources only the backend holds', () => {
    const row = pushedRow();
    expect(row.extra?.reconciliation?.hiddenSourceActionIds.sort()).toEqual(ids(finalizedRows()).sort());

    const result = reconcile([], [row]);

    expect(result.confirmedActivities).toEqual([row]);
    expect(result.upsert).toEqual([row]);
  });

  it('replaces the local swap row with the pushed row and keeps its projection', () => {
    const localRow = localSwapRowOf(case2Row);
    const row = pushedRow();

    const result = reconcile([localRow], [row]);

    expect(result.replacedIds).toEqual({ [localRow.id]: row.id });
    expect(result.removeIds).toEqual([localRow.id]);
    expect(idsWithStatus(result.confirmedActivities)).toEqual([[row.id, 'completed']]);
    expect(result.confirmedActivities[0].extra?.reconciliation).toEqual(row.extra?.reconciliation);
  });

  it('keeps the summary of a route that failed in part hidden', () => {
    const [leg, feeTransfer] = finalizedRows();
    const bouncedFee = { ...feeTransfer, type: 'bounced' as const, status: 'failed' as const };
    const [backendRow] = activitiesFromBackendRows([case2Row]);
    const summary = projectSwapActivities([leg, bouncedFee], [backendRow], ALL_TIME)
      .find(({ id }) => id === backendRow.id)!;
    expect(summary.shouldHide).toBe(true);

    // The raw actions left earlier, so the platform finds no failed source of its own
    const result = reconcile([], [summary]);

    expect(result.confirmedActivities).toEqual([summary]);
  });

  it('keeps an activity hidden under a swap the platform does not hold', () => {
    const completedVersion = fixtures.nearIntentsPayoutBackend.swapRowVersions
      .find(({ status }) => status === 'completed')!;
    const [completedRow] = activitiesFromBackendRows([completedVersion]);
    const [payout] = activitiesFromSocketMessage(
      socketMessage(fixtures.nearIntentsPayoutWsActions, 'finalized'),
      wallet2,
    );
    // The payout of another chain comes in a push of its own, without the swap row
    const hiddenPayout = projectSwapActivities([payout], [completedRow], ALL_TIME).find(({ id }) => id === payout.id)!;
    expect(hiddenPayout.shouldHide).toBe(true);

    const result = reconcile([], [hiddenPayout]);

    expect(result.confirmedActivities).toEqual([hiddenPayout]);
    expect(result.upsert).toEqual([hiddenPayout]);
  });

  it('does not settle a pushed swap row from a pending activity the platform still holds', () => {
    const heldPending = pendingRows();
    const row = pushedRow();

    const result = reconcile(heldPending, [row]);

    expect(idsWithStatus(result.confirmedActivities)).toEqual([[row.id, 'completed']]);
    // The next pending list of the chain removes the pending activities, nothing hides them here
    expect(result.upsert).toEqual([row]);
  });

  it('does not hide an incoming activity under a backend swap row the platform holds', () => {
    const row = pushedRow();
    const [leg] = finalizedRows();

    const result = reconcile([], [leg], undefined, [row]);

    expect(result.confirmedActivities).toEqual([leg]);
    expect(ids(result.upsert)).toEqual([leg.id]);
  });

  it('still hides a raw trace under the local swap row, which the backend has not seen', () => {
    const localRow = localSwapRowOf(case2Row);
    const rows = pendingRows();

    const result = reconcile([localRow], [], rows);

    expect(idsWithStatus(visible(result.upsert))).toEqual([[localRow.id, 'pendingTrusted']]);
    expect(result.pendingActivities?.map(({ id, shouldHide }) => [id, shouldHide]))
      .toEqual(rows.map(({ id }) => [id, true]));
  });
});

describe('CEX swap (Near Intents, GRAM -> SOL)', () => {
  const { swapRowVersions, nearIntentsBackend } = { ...fixtures.nearIntentsBackend, nearIntentsBackend: undefined };
  const pendingVersion = swapRowVersions.find(({ status }) => status === 'pending')!;
  const completedVersion = swapRowVersions.find(({ status }) => status === 'completed')!;
  const depositAt = (finality: 'pending' | 'finalized') => {
    return activitiesFromSocketMessage(socketMessage(fixtures.nearIntentsWsActions, finality), wallet2)[0];
  };
  const deposit = () => depositAt('pending');
  const finalizedDeposit = () => depositAt('finalized');
  const rowWithSubmittedHash = () => {
    return activitiesFromBackendRows([{ ...pendingVersion, hashes: [deposit().externalMsgHashNorm!] }])[0];
  };

  it('hides the deposit already shown as pending once the swap row carries the submitted hash', () => {
    expect(nearIntentsBackend).toBeUndefined();
    const pendingDeposit = deposit();
    expect(pendingDeposit.status).toBe('pending');

    const result = reconcileActivityUpdate([pendingDeposit], [rowWithSubmittedHash()], []);

    expect(idsWithStatus(visible(result.upsert))).toEqual([[`2545651::backend-swap`, 'pendingTrusted']]);
    const hiddenDeposit = result.upsert.find(({ id }) => id === pendingDeposit.id)!;
    expect(hiddenDeposit.shouldHide).toBe(true);
    expect(hiddenDeposit.extra?.reconciliation?.reason).toBe('cex-swap');
    expect(result.replacedIds).toEqual({});
  });

  it('hides an incoming pending deposit under a swap row the platform already holds', () => {
    const pendingDeposit = deposit();

    const result = reconcileActivityUpdate([], [], [pendingDeposit], [rowWithSubmittedHash()]);

    expect(result.pendingActivities?.map(({ shouldHide }) => shouldHide)).toEqual([true]);
    expect(ids(result.upsert)).toContain('2545651::backend-swap');
  });

  it('leaves a row hidden under a swap it does not know untouched', () => {
    const [foreignRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const foreignChainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const hiddenLeg = projectSwapActivities(foreignChainRows, [foreignRow], { fromTime: 0, toTime: NOW })
      .find(({ shouldHide }) => shouldHide)!;

    const result = reconcileActivityUpdate([hiddenLeg], [rowWithSubmittedHash()], []);

    expect(ids(result.upsert)).not.toContain(hiddenLeg.id);
  });

  it('hides the deposit and the payout under the completed row by trace id and signature', () => {
    const [completedRow] = activitiesFromBackendRows([completedVersion]);
    const payoutSignature = completedVersion.transactionIds.incoming!.hash;
    const payout = {
      kind: 'transaction',
      id: payoutSignature,
      timestamp: completedRow.timestamp + 60_000,
      tokenId: 'solana:native',
      amount: 12841297n,
      isIncoming: true,
      fromAddress: 'DuSs7rCr7oTLHjM29QQ8NwDViaahTU58qqxaJVyAkgbn',
      toAddress: wallet2.wallet,
      normalizedAddress: 'DuSs7rCr7oTLHjM29QQ8NwDViaahTU58qqxaJVyAkgbn',
      fee: 0n,
      status: 'completed',
    } as ApiTransactionActivity;

    const projected = projectSwapActivities([payout, finalizedDeposit()], [completedRow], { fromTime: 0, toTime: NOW });

    expect(idsWithStatus(visible(projected))).toEqual([['2545651::backend-swap', 'completed']]);
    expect(hiddenIds(projected).sort()).toEqual([finalizedDeposit().id, payoutSignature].sort());
    expect(visible(projected)[0].extra?.mtwAggregator).toBeUndefined();
  });
});

describe('CEX swap (Near Intents, SOL -> GRAM)', () => {
  const versions = fixtures.nearIntentsPayoutBackend.swapRowVersions;
  const exchangingVersion = versions.find(({ cex }) => cex?.status === 'exchanging')!;
  const completedVersion = versions.find(({ status }) => status === 'completed')!;
  const payout = () => {
    return activitiesFromSocketMessage(socketMessage(fixtures.nearIntentsPayoutWsActions, 'finalized'), wallet2)[0];
  };

  it('keeps the payout visible while the provider has not reported it', () => {
    const [exchangingRow] = activitiesFromBackendRows([exchangingVersion]);
    expect(exchangingRow.hashes).not.toContain(parseTraceId(payout().id));

    const result = reconcileActivityUpdate([], [payout()], [], [exchangingRow]);

    expect(idsWithStatus(visible(result.confirmedActivities))).toEqual([[payout().id, 'completed']]);
    expect(ids(result.upsert)).not.toContain(exchangingRow.id);
  });

  it('hides the payout under the completed row once the provider reports its trace', () => {
    const [completedRow] = activitiesFromBackendRows([completedVersion]);
    expect(completedRow.hashes).toContain(parseTraceId(payout().id));

    const projected = projectSwapActivities([payout()], [completedRow], { fromTime: 0, toTime: NOW });

    expect(idsWithStatus(visible(projected))).toEqual([['2545664::backend-swap', 'completed']]);
    expect(hiddenIds(projected)).toEqual([payout().id]);
    expect(projected.find(({ id }) => id === payout().id)?.extra?.reconciliation?.reason).toBe('cex-swap');
  });
});

describe('CEX swap (Changelly, GRAM -> HYPE)', () => {
  const versions = fixtures.changellyBackend.swapRowVersions;
  const firstVersion = versions[0];
  const sendingVersion = versions.find(({ cex, transactionIds }) => {
    return cex?.status === 'sending' && !transactionIds.incoming;
  })!;
  const completedVersion = versions.find(({ status }) => status === 'completed')!;
  const depositAt = (finality: 'pending' | 'finalized') => {
    return activitiesFromSocketMessage(socketMessage(fixtures.changellyWsActions, finality), wallet3)[0];
  };
  const payout = () => ({
    kind: 'transaction',
    id: completedVersion.transactionIds.incoming!.hash,
    timestamp: completedVersion.timestamp + 90_000,
    tokenId: 'hyperliquid:native',
    amount: 332327440000000000n,
    isIncoming: true,
    fromAddress: '0x0000000000000000000000000000000000000001',
    toAddress: completedVersion.cex!.payoutAddress,
    normalizedAddress: '0x0000000000000000000000000000000000000001',
    fee: 0n,
    status: 'completed',
  }) as ApiTransactionActivity;

  it('hides the pending deposit under the row the backend echoes with the submitted hash', () => {
    const [row] = activitiesFromBackendRows([firstVersion]);
    expect(row.hashes).toEqual([depositAt('pending').externalMsgHashNorm]);

    const result = reconcileActivityUpdate([], [], [depositAt('pending')], [row]);

    expect(result.pendingActivities?.map(({ shouldHide }) => shouldHide)).toEqual([true]);
    expect(idsWithStatus(visible(result.upsert))).toEqual([['2545759::backend-swap', 'pendingTrusted']]);
  });

  it('keeps the payout visible while the provider is still sending it', () => {
    const [row] = activitiesFromBackendRows([sendingVersion]);

    const result = reconcileActivityUpdate([], [payout()], [], [row]);

    expect(idsWithStatus(visible(result.confirmedActivities))).toEqual([[payout().id, 'completed']]);
  });

  it('hides the deposit and the payout under the completed row by trace id and transaction hash', () => {
    const [row] = activitiesFromBackendRows([completedVersion]);

    const projected = projectSwapActivities([payout(), depositAt('finalized')], [row], { fromTime: 0, toTime: NOW });

    expect(idsWithStatus(visible(projected))).toEqual([['2545759::backend-swap', 'completed']]);
    expect(hiddenIds(projected).sort()).toEqual([depositAt('finalized').id, payout().id].sort());
  });
});

function parseTraceId(activityId: string) {
  return activityId.split(':')[0];
}

describe('Near Intents perps deposits', () => {
  const hash = `0x${'ab'.repeat(32)}`;

  it('labels the chain transfer that carries the backend deposit hash as a futures deposit', () => {
    const deposit = transactionActivity({ id: hash, isIncoming: false, status: 'completed' });
    const other = transactionActivity({ id: `0x${'cd'.repeat(32)}`, isIncoming: false, status: 'completed' });

    const labeled = labelPerpsDepositActivities([deposit, other], [{ hash }]);

    expect(labeled[0]).toMatchObject({ id: hash, type: 'perps_deposit' });
    expect(labeled[1].kind === 'transaction' && labeled[1].type).toBeUndefined();
  });

  it('does not label a transfer already hidden under a swap', () => {
    const hidden = transactionActivity({ id: hash, isIncoming: false, shouldHide: true, status: 'completed' });

    const [labeled] = labelPerpsDepositActivities([hidden], [{ hash }]);

    expect(labeled.shouldHide).toBe(true);
    expect(labeled.kind === 'transaction' && labeled.type).toBeUndefined();
  });

  it('labels every outgoing row of the trace the stored hash belongs to', () => {
    const messageHash = 'r88RK47qBJ8W2wtnyP8nOa0jNVLUfmr+Lax4yaLepZw=';
    const transactionHash = 'l6dtlpTShFm6UcQgKl8BHynUq1EaMLuZuNAYsOKdjJ8=';
    const transfer = transactionActivity({
      id: `${transactionHash}:118931223000012-1`,
      traceId: transactionHash,
      isIncoming: false,
      status: 'completed',
      externalMsgHashNorm: messageHash,
      amount: 5n,
    });
    const fee = transactionActivity({
      id: `${transactionHash}:118931223000012-2`,
      traceId: transactionHash,
      isIncoming: false,
      status: 'completed',
      externalMsgHashNorm: messageHash,
      amount: 1n,
    });
    const other = transactionActivity({
      id: `0x${'cd'.repeat(32)}`,
      isIncoming: false,
      status: 'completed',
    });

    const labeled = labelPerpsDepositActivities([transfer, fee, other], [{ hash: messageHash }]);

    expect(labeled[0]).toMatchObject({ id: transfer.id, type: 'perps_deposit' });
    expect(labeled[1]).toMatchObject({ id: fee.id, type: 'perps_deposit' });
    expect(labeled[2].kind === 'transaction' && labeled[2].type).toBeUndefined();
  });

  it('keeps the futures-deposit label when the chain transaction replaces the local row', () => {
    const local = transactionActivity({
      id: `${hash}:0:local`,
      type: 'perps_deposit',
      isIncoming: false,
      status: 'pendingTrusted',
      externalMsgHashNorm: hash,
    });
    const confirmed = transactionActivity({
      id: hash,
      isIncoming: false,
      status: 'completed',
      externalMsgHashNorm: hash,
    });

    const result = reconcileActivityUpdate([local], [confirmed], []);

    expect(result.confirmedActivities[0]).toMatchObject({ id: hash, type: 'perps_deposit' });
  });

  it('keeps the swap of the deposit when the chain transaction replaces the local row', () => {
    const perpsDeposit = { swapId: 'swap-1', depositAddress: 'UQDeposit' };
    const local = transactionActivity({
      id: `${hash}:0:local`,
      type: 'perps_deposit',
      isIncoming: false,
      status: 'pendingTrusted',
      externalMsgHashNorm: hash,
      extra: { perpsDeposit },
    });
    const confirmed = transactionActivity({
      id: hash,
      isIncoming: false,
      status: 'completed',
      externalMsgHashNorm: hash,
      extra: { queryId: '7' },
    });

    const result = reconcileActivityUpdate([local], [confirmed], []);

    expect(result.confirmedActivities[0].extra).toEqual({ queryId: '7', perpsDeposit });
  });

  describe('kept by the backend as a swap', () => {
    const cex = {
      payinAddress: '0xDepositAddress',
      payoutAddress: '0xPerpsWallet',
      status: 'confirming' as const,
      transactionId: 'a16d2003',
    };
    const depositSwap = swapActivity({
      id: '4242::backend-swap',
      status: 'pendingTrusted',
      from: 'ethereum:native',
      to: 'hypercore:0x6d1e7cde53ba9467b783cb7c530ce054',
      hashes: [hash],
      cexLabel: 'near-intents',
      cex,
      perpsDeposit: { activityId: '22222222-2222-4222-8222-222222222222' },
    });
    const local = transactionActivity({
      id: `${hash}:0:local`,
      type: 'perps_deposit',
      isIncoming: false,
      status: 'pendingTrusted',
      externalMsgHashNorm: hash,
    });
    const confirmed = transactionActivity({ id: hash, isIncoming: false, status: 'completed' });
    const pendingDeposit = {
      backendSwapId: '4242', swapId: 'a16d2003', depositAddress: '0xDepositAddress', status: 'pending' as const,
    };

    it('stays the deposit activity, and its swap never shows', () => {
      const result = reconcileActivityUpdate([local], [depositSwap], []);

      expect(visible(result.confirmedActivities)).toEqual([]);
      expect(hiddenIds(result.confirmedActivities)).toEqual([depositSwap.id]);
      expect(visible(result.upsert)).toEqual([{ ...local, extra: { perpsDeposit: pendingDeposit } }]);
      expect(result.removeIds).toEqual([]);
    });

    it('is followed from the moment its swap arrives, on a transfer that so far only named the exchange', () => {
      const sent = { ...local, extra: { perpsDeposit: { swapId: 'a16d2003', depositAddress: '0xDepositAddress' } } };

      const result = reconcileActivityUpdate([sent], [depositSwap], []);

      expect(visible(result.upsert)).toEqual([{ ...sent, extra: { perpsDeposit: pendingDeposit } }]);
    });

    it('is still followed when the chain row replaces the transfer and the swap is not at hand', () => {
      const followed = { ...local, extra: { perpsDeposit: pendingDeposit } };

      const result = reconcileActivityUpdate([followed], [confirmed], []);

      expect(visible(result.confirmedActivities)).toEqual([{
        ...confirmed, type: 'perps_deposit', extra: { perpsDeposit: pendingDeposit },
      }]);
    });

    it('is still followed when the chain row comes named by the journal alone', () => {
      const followed = { ...local, extra: { perpsDeposit: pendingDeposit } };
      const named = {
        ...confirmed,
        type: 'perps_deposit' as const,
        extra: { perpsDeposit: { swapId: 'a16d2003', depositAddress: '0xDepositAddress' } },
      };

      const result = reconcileActivityUpdate([followed], [named], []);

      expect(visible(result.confirmedActivities)).toEqual([{ ...named, extra: { perpsDeposit: pendingDeposit } }]);
    });

    it('is still pending once the chain confirms the transfer, until the exchange answers', () => {
      const result = reconcileActivityUpdate([local], [confirmed], [], [depositSwap]);

      expect(visible(result.confirmedActivities)).toEqual([{
        ...confirmed, type: 'perps_deposit', extra: { perpsDeposit: pendingDeposit },
      }]);
      expect(result.removeIds).toEqual([local.id]);
    });

    it('ends once the exchange credits the Futures balance', () => {
      const waiting = { ...confirmed, type: 'perps_deposit' as const, extra: { perpsDeposit: pendingDeposit } };
      const credited = { ...depositSwap, status: 'completed' as const, cex: { ...cex, status: 'finished' as const } };

      const result = reconcileActivityUpdate([], [credited], [], [waiting]);

      expect(visible(result.upsert)).toEqual([{
        ...waiting, extra: { perpsDeposit: { ...pendingDeposit, status: 'completed' } },
      }]);
    });

    it.each([
      ['refunded', 'refunded'],
      ['failed', 'failed'],
      ['expired', 'failed'],
    ] as const)('reads as failed once the exchange ends as %s', (cexStatus, depositStatus) => {
      const waiting = { ...confirmed, type: 'perps_deposit' as const, extra: { perpsDeposit: pendingDeposit } };
      const ended = { ...depositSwap, status: 'failed' as const, cex: { ...cex, status: cexStatus } };

      const result = reconcileActivityUpdate([], [ended], [], [waiting]);

      expect(visible(result.upsert)).toEqual([{
        ...waiting, status: 'failed', extra: { perpsDeposit: { ...pendingDeposit, status: depositStatus } },
      }]);
    });

    it('has failed once the chain fails its transfer, while the exchange still waits for it', () => {
      const failedTransfer = { ...confirmed, status: 'failed' as const };

      const projected = projectSwapActivities([failedTransfer], [depositSwap], { fromTime: 0, toTime: NOW });

      expect(visible(projected)).toEqual([{
        ...failedTransfer, type: 'perps_deposit', extra: { perpsDeposit: { ...pendingDeposit, status: 'failed' } },
      }]);
    });

    it('leaves a hidden row of the transfer\'s trace hidden', () => {
      const hiddenRow = transactionActivity({
        id: `0x${'cd'.repeat(32)}`, isIncoming: false, status: 'completed', externalMsgHashNorm: hash, shouldHide: true,
      });

      const projected = projectSwapActivities([confirmed, hiddenRow], [depositSwap], { fromTime: 0, toTime: NOW });

      expect(projected.find(({ id }) => id === hiddenRow.id)).toEqual(hiddenRow);
    });

    it('stays failed when the chain reports its transfer again and the swap is not at hand', () => {
      const refunded = {
        ...confirmed,
        type: 'perps_deposit' as const,
        status: 'failed' as const,
        extra: { perpsDeposit: { ...pendingDeposit, status: 'refunded' as const } },
      };

      const result = reconcileActivityUpdate([], [confirmed], [], [refunded]);

      expect(visible(result.confirmedActivities)).toEqual([refunded]);
    });

    it('is not sent to the platform again while the exchange says nothing new', () => {
      const waiting = { ...confirmed, type: 'perps_deposit' as const, extra: { perpsDeposit: pendingDeposit } };

      const result = reconcileActivityUpdate([], [depositSwap], [], [waiting]);

      expect(visible(result.upsert)).toEqual([]);
    });

    it('shows as the deposit in a loaded slice of the history, with its swap hidden', () => {
      const projected = projectSwapActivities([confirmed], [depositSwap], { fromTime: 0, toTime: NOW });

      expect(visible(projected)).toEqual([{
        ...confirmed, type: 'perps_deposit', extra: { perpsDeposit: pendingDeposit },
      }]);
      expect(hiddenIds(projected)).toEqual([depositSwap.id]);
    });

    it('carries the memo the transfer was sent with', () => {
      const withMemo = { ...depositSwap, cex: { ...cex, payinExtraId: 'memo-1' } };

      const [deposit] = visible(projectSwapActivities([confirmed], [withMemo], { fromTime: 0, toTime: NOW }));

      expect(deposit.extra?.perpsDeposit).toEqual({ ...pendingDeposit, depositMemo: 'memo-1' });
    });

    it('leaves a transfer its swap does not name as it is', () => {
      const other = transactionActivity({ id: `0x${'cd'.repeat(32)}`, isIncoming: false, status: 'completed' });

      const result = reconcileActivityUpdate([], [other], [], [depositSwap]);

      expect(visible(result.confirmedActivities)).toEqual([other]);
    });
  });
});

describe('LayerZero settlement', () => {
  it.each(['completed', 'failed'] as const)('keeps VT pending after a %s source leg', (status) => {
    const sourceHash = `0x${'e'.repeat(64)}`;
    const backendRow = swapActivity({
      status: 'pendingTrusted', hashes: [sourceHash], layerzero: { quoteId: 'quote' },
    });
    const sourceLeg = swapActivity({ id: sourceHash, status, hashes: [], toAmount: '999' });
    const projected = projectSwapActivities([sourceLeg], [backendRow], { fromTime: 0, toTime: NOW });
    expect(idsWithStatus(visible(projected))).toEqual([[backendRow.id, 'pendingTrusted']]);
    expect((visible(projected)[0] as ApiSwapActivity).toAmount).toBe(backendRow.toAmount);
  });
});
