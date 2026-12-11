import type { ApiActivity, ApiFuturesActivity, ApiTransactionActivity } from '../../types';
import type { ActivityUpdateReconciliation } from './swapReconciler';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { getIsHiddenUnderFutures } from '../../../util/activities';
import {
  projectFuturesActivities as projectRows,
  reconcileFuturesUpdate as reconcileRows,
} from './futuresReconciler';
import { reconcileActivityUpdate as projectActivityUpdate } from './swapReconciler';

const ALL_TIME = { fromTime: 0, toTime: Infinity };
const USDC = ARBITRUM_USDC_MAINNET.tokenId;
const WALLET = '0x1111111111111111111111111111111111111111';
const NEAR_DEPOSIT_ADDRESS = '0x2222222222222222222222222222222222222222';
const LOCAL_ID = 'journal-1::local';
const BACKEND_ID = 'journal-1::backend-perps';

const transfer = (patch: Partial<ApiTransactionActivity> = {}): ApiTransactionActivity => ({
  kind: 'transaction',
  id: '0xtransfer',
  timestamp: 1_000,
  amount: -5n,
  fee: 0n,
  tokenId: USDC,
  fromAddress: WALLET,
  toAddress: '0x3333333333333333333333333333333333333333',
  normalizedAddress: '0x3333333333333333333333333333333333333333',
  isIncoming: false,
  status: 'completed',
  ...patch,
});

/** The CCTP burn as the chain parser reports it */
const burn = (patch: Partial<ApiTransactionActivity> = {}) => (
  transfer({ id: '0xburn', type: 'perps_deposit', ...patch })
);
/** The Arbitrum mint of a withdrawal as the chain parser reports it */
const mint = () => transfer({ id: '0xmint', type: 'perps_withdraw', isIncoming: true, amount: 5n });

const depositRow = (patch: Partial<ApiFuturesActivity> = {}): ApiFuturesActivity => ({
  kind: 'perps',
  id: LOCAL_ID,
  timestamp: 900,
  status: 'pending',
  direction: 'deposit',
  stage: 'pending',
  source: 'bridge',
  tokenId: USDC,
  amount: '99.8',
  hashes: ['0xburn'],
  ...patch,
} as ApiFuturesActivity);

const nearRow = (patch: Partial<ApiFuturesActivity> = {}) => depositRow({
  source: 'nearIntents',
  tokenId: 'ethereum:native',
  amount: '0.5',
  hashes: ['0xorigin'],
  deposit: {
    grossAmount: '50', bridgeFee: '0', creditedAmount: '50', depositAddress: NEAR_DEPOSIT_ADDRESS,
  },
  ...patch,
} as Partial<ApiFuturesActivity>);

const withdrawRow = (patch: Partial<ApiFuturesActivity> = {}): ApiFuturesActivity => ({
  kind: 'perps',
  id: 'journal-2::backend-perps',
  timestamp: 900,
  status: 'completed',
  direction: 'withdraw',
  stage: 'withdrawn',
  tokenId: USDC,
  amount: '119.8',
  hashes: ['0xmint'],
  ...patch,
} as ApiFuturesActivity);

const byId = (activities: readonly ApiActivity[]) => new Map(activities.map((activity) => [activity.id, activity]));

/** The chains of the SDK compare the addresses. The ones here are EVM addresses, which differ in case only. */
const isSameAddress = (_tokenId: string, left: string, right: string) => left.toLowerCase() === right.toLowerCase();
const projectFuturesActivities = (
  activities: readonly ApiActivity[],
  rows: readonly ApiFuturesActivity[],
  window: typeof ALL_TIME,
) => projectRows(activities, rows, window, isSameAddress);
const reconcileFuturesUpdate = (
  reconciliation: ActivityUpdateReconciliation,
  previous: readonly ApiActivity[],
  context: readonly ApiActivity[],
) => reconcileRows(reconciliation, previous, context, isSameAddress);
/** A live update as the SDK reconciles it: the swap reconciler first, then the perps one over its result */
const reconcileUpdate = (
  previous: readonly ApiActivity[],
  confirmed: readonly ApiActivity[],
  context: readonly ApiActivity[] = previous,
) => reconcileFuturesUpdate(
  projectActivityUpdate(previous, confirmed, undefined, context, { isProjectedByBackend: true }),
  previous,
  context,
);
const summary = (activities: readonly ApiActivity[]) => activities.map(
  ({ id, status, shouldHide }) => [id, status, Boolean(shouldHide)],
);

/** What the swap reconciler hands over for an update it had nothing to do with */
const untouched = (
  confirmedActivities: ApiActivity[],
  pendingActivities?: ApiActivity[],
): ActivityUpdateReconciliation => ({
  confirmedActivities,
  pendingActivities,
  upsert: [...(pendingActivities ?? []), ...confirmedActivities],
  removeIds: [],
  replacedIds: {},
});

describe('projectFuturesActivities', () => {
  it('hides the deposit transfer under the row that names its hash', () => {
    const result = projectFuturesActivities([burn()], [depositRow()], ALL_TIME);

    expect(summary(result)).toEqual([
      [LOCAL_ID, 'pending', false],
      ['0xburn', 'completed', true],
    ]);
    expect(byId(result).get(LOCAL_ID)!.extra?.reconciliation).toEqual({
      operationId: 'perps:journal-1',
      sourceActionIds: [LOCAL_ID, '0xburn'],
      hiddenSourceActionIds: ['0xburn'],
      reason: 'perps-transfer',
    });
  });

  it('hides the withdrawal the wallet received under the close that names it', () => {
    const result = projectFuturesActivities([mint()], [withdrawRow()], ALL_TIME);

    expect(getIsHiddenUnderFutures(byId(result).get('0xmint')!)).toBe(true);
  });

  it('gives the transfer back as a perps deposit when the order never ran', () => {
    const origin = transfer({ id: '0xorigin', tokenId: 'ethereum:native', toAddress: NEAR_DEPOSIT_ADDRESS });
    const hidden = byId(projectFuturesActivities([origin], [nearRow()], ALL_TIME)).get('0xorigin')!;
    expect(getIsHiddenUnderFutures(hidden)).toBe(true);

    const result = projectFuturesActivities(
      [hidden],
      [nearRow({ status: 'failed', shouldHide: true })],
      ALL_TIME,
    );

    const leg = byId(result).get('0xorigin') as ApiTransactionActivity;
    expect(leg.shouldHide).toBeUndefined();
    expect(leg.type).toBe('perps_deposit');
    expect(leg.extra).toBeUndefined();
  });

  it('claims no transfer that cannot be the leg, whatever hash the row holds', () => {
    const ordinary = transfer({ id: '0xburn' });
    const otherToken = burn({ tokenId: 'arbitrum:native' });
    const received = transfer({ id: '0xburn', type: 'perps_withdraw', isIncoming: true });

    for (const activity of [ordinary, otherToken, received]) {
      expect(byId(projectFuturesActivities([activity], [depositRow()], ALL_TIME)).get(activity.id)).toBe(activity);
    }
  });

  it('claims the Near Intents transfer only when it goes to the deposit address of the quote', () => {
    const elsewhere = transfer({ id: '0xorigin', tokenId: 'ethereum:native' });
    const toDeposit = { ...elsewhere, toAddress: `0x${NEAR_DEPOSIT_ADDRESS.slice(2).toUpperCase()}` };

    expect(byId(projectFuturesActivities([elsewhere], [nearRow()], ALL_TIME)).get('0xorigin')).toBe(elsewhere);
    expect(getIsHiddenUnderFutures(byId(projectFuturesActivities([toDeposit], [nearRow()], ALL_TIME)).get('0xorigin')!))
      .toBe(true);
  });

  it('claims no Near Intents transfer for a row that names no deposit address', () => {
    // Not even the transfer the row names by its hash: any transfer of the token would pass for the leg otherwise
    const origin = transfer({ id: '0xorigin', tokenId: 'ethereum:native', toAddress: NEAR_DEPOSIT_ADDRESS });
    const row = nearRow({ deposit: { grossAmount: '50', bridgeFee: '0', creditedAmount: '50' } });

    expect(byId(projectFuturesActivities([origin], [row], ALL_TIME)).get('0xorigin')).toBe(origin);
  });

  it('leaves a leg hidden under a row it was not given, and what another projection hid', () => {
    const hiddenLeg = byId(projectFuturesActivities([burn()], [depositRow()], ALL_TIME)).get('0xburn')!;
    const feeTransfer = burn({ id: '0xfee', shouldHide: true, extra: { isOurSwapFee: true } });

    const result = byId(projectFuturesActivities([hiddenLeg, feeTransfer], [withdrawRow()], ALL_TIME));

    expect(result.get('0xburn')).toBe(hiddenLeg);
    expect(result.get('0xfee')).toBe(feeTransfer);
  });
});

describe('reconcileFuturesUpdate', () => {
  it('leaves an update without perps rows as it came', () => {
    const reconciliation = untouched([burn()]);

    expect(reconcileFuturesUpdate(reconciliation, [], [])).toBe(reconciliation);
  });

  it('hides the transfer the platform already shows under a new local row', () => {
    const local = depositRow();
    // The local row arrives as the previous rows, the recent chain rows as the confirmed ones
    const result = reconcileFuturesUpdate(untouched([burn()]), [local], [local]);

    expect(summary(result.confirmedActivities)).toEqual([['0xburn', 'completed', true]]);
    expect(summary(result.upsert).sort()).toEqual([
      ['0xburn', 'completed', true],
      [LOCAL_ID, 'pending', false],
    ]);
    expect(byId(result.upsert).get(LOCAL_ID)!.extra?.reconciliation?.hiddenSourceActionIds).toEqual(['0xburn']);
    expect(result.removeIds).toEqual([]);
  });

  it('hides the local transfer the wallet predicted for a Near Intents deposit', () => {
    const predicted = transfer({
      id: '0xorigin::local',
      tokenId: 'ethereum:native',
      toAddress: NEAR_DEPOSIT_ADDRESS,
      type: 'perps_deposit',
      status: 'pending',
    });
    const local = nearRow();

    const result = reconcileFuturesUpdate(untouched([]), [local], [local, predicted]);

    expect(summary(result.upsert).sort()).toEqual([
      ['0xorigin::local', 'pending', true],
      [LOCAL_ID, 'pending', false],
    ]);
  });

  it('replaces the local row with the backend row of the same journal id', () => {
    const local = depositRow();
    const backend = depositRow({ id: BACKEND_ID, status: 'pendingTrusted', stage: 'deposited' });

    const result = reconcileFuturesUpdate(untouched([backend]), [local], [local]);

    expect(result.replacedIds).toEqual({ [LOCAL_ID]: BACKEND_ID });
    expect(result.removeIds).toEqual([LOCAL_ID]);
    expect(summary(result.confirmedActivities)).toEqual([[BACKEND_ID, 'pendingTrusted', false]]);
    expect(summary(result.upsert)).toEqual([[BACKEND_ID, 'pendingTrusted', false]]);
  });

  it('drops a local row reported after its backend row arrived', () => {
    const local = depositRow({ status: 'completed', stage: 'executed' });
    const backend = depositRow({ id: BACKEND_ID, status: 'completed', stage: 'executed' });

    // The local row is the update; the backend row is among what the platform holds
    const result = reconcileFuturesUpdate(untouched([backend]), [local], [local]);

    expect(result.removeIds).toEqual([LOCAL_ID]);
  });

  it('keeps a leg hidden when its local row gives way to the backend row', () => {
    const local = depositRow();
    const hiddenLeg = byId(projectFuturesActivities([burn()], [local], ALL_TIME)).get('0xburn')!;
    const backend = depositRow({ id: BACKEND_ID, status: 'pendingTrusted' });

    const result = reconcileFuturesUpdate(untouched([backend]), [local], [local, hiddenLeg]);

    expect(result.upsert.some(({ id }) => id === '0xburn')).toBe(false);
  });

  it('gives the transfer back when the SDK reports that the operation stopped short', () => {
    const local = depositRow();
    const hiddenLeg = byId(projectFuturesActivities([burn()], [local], ALL_TIME)).get('0xburn')!;
    const failed = depositRow({ status: 'failed', shouldHide: true });

    const result = reconcileFuturesUpdate(untouched([hiddenLeg]), [failed], [failed]);

    expect(summary(result.confirmedActivities)).toEqual([['0xburn', 'completed', false]]);
    expect(byId(result.upsert).get('0xburn')!.extra).toBeUndefined();
  });

  it('stores nothing again while a local row and its leg stay as they are', () => {
    const local = depositRow();
    const first = reconcileFuturesUpdate(untouched([burn()]), [local], [local]);
    const held = [...first.upsert];
    const reconciliation = untouched([transfer({ id: '0xother', isIncoming: true })]);

    expect(reconcileFuturesUpdate(reconciliation, held.filter(({ id }) => id === LOCAL_ID), held)).toBe(reconciliation);
  });

  it('leaves a backend row and the leg the backend hid under it alone', () => {
    const backend = depositRow({ id: BACKEND_ID, status: 'pendingTrusted' });
    const reconciliation = untouched([backend, burn()]);

    // The backend projects its own rows: a transfer it sent visible beside its row stays visible here
    expect(reconcileFuturesUpdate(reconciliation, [], [])).toBe(reconciliation);
  });
});

describe('a live update through both reconcilers', () => {
  it('takes the backend row as it comes when the local row it replaces says the operation ended', () => {
    const backend = depositRow({ id: BACKEND_ID, status: 'pendingTrusted', stage: 'deposited' });
    const ended = [
      depositRow({ status: 'failed', shouldHide: true }),
      depositRow({ status: 'completed', stage: 'executed' }),
    ];

    for (const local of ended) {
      const result = reconcileUpdate([local], [backend]);

      // The backend still follows the operation, whatever this SDK concluded about it
      expect(summary(result.upsert)).toEqual([[BACKEND_ID, 'pendingTrusted', false]]);
      expect(result.removeIds).toEqual([LOCAL_ID]);
    }
  });

  it('drops a local row reported after its backend row, which is no longer among the recent rows', () => {
    const local = depositRow({ status: 'completed', stage: 'executed' });
    const backend = depositRow({ id: BACKEND_ID, status: 'completed', stage: 'executed' });

    // The update of a local row carries the recent chain rows only; the backend row comes with the context
    const result = reconcileUpdate([local], [transfer({ isIncoming: true })], [backend, local]);

    expect(result.removeIds).toEqual([LOCAL_ID]);
    expect(result.replacedIds).toEqual({ [LOCAL_ID]: BACKEND_ID });
    expect(result.upsert.map(({ id }) => id)).not.toContain(LOCAL_ID);
  });

  it('gives back the predicted transfer of a deposit that failed, and replaces it with the chain transfer', () => {
    const predicted = transfer({
      id: '0xorigin::local', tokenId: 'ethereum:native', toAddress: NEAR_DEPOSIT_ADDRESS, status: 'pending',
    });
    const local = nearRow();
    const hidden = byId(reconcileUpdate([local], [], [predicted, local]).upsert).get(predicted.id)!;
    expect(getIsHiddenUnderFutures(hidden)).toBe(true);

    // The execute request was refused, so no backend row comes: the hidden local transfer is among the local rows
    const failed = nearRow({ status: 'failed', shouldHide: true });
    const released = byId(reconcileUpdate([failed], [], [hidden, failed]).upsert).get(predicted.id)!;
    expect(summary([released])).toEqual([[predicted.id, 'pending', false]]);

    // The chain reports the transfer: the local transfer held among the local rows gives way to it
    const origin = transfer({ id: '0xorigin', tokenId: 'ethereum:native', toAddress: NEAR_DEPOSIT_ADDRESS });
    const result = reconcileUpdate([released], [origin], [failed, released]);

    expect(result.replacedIds).toEqual({ [predicted.id]: origin.id });
    expect(result.removeIds).toEqual([predicted.id]);
    expect(summary(result.confirmedActivities)).toEqual([[origin.id, 'completed', false]]);
  });

  it('gives back the transfer the platform holds under a deposit that failed, which the backend sent alone', () => {
    const origin = transfer({ id: '0xorigin', tokenId: 'ethereum:native', toAddress: NEAR_DEPOSIT_ADDRESS });
    const pending = nearRow({ id: BACKEND_ID, status: 'pendingTrusted' });
    const hidden = byId(projectFuturesActivities([origin], [pending], ALL_TIME)).get(origin.id)!;
    expect(getIsHiddenUnderFutures(hidden)).toBe(true);

    // An operation older than the page the subscription began with comes without its transfer: the backend holds none
    const failed = nearRow({ id: BACKEND_ID, status: 'failed', shouldHide: true });
    const result = reconcileUpdate([], [failed], [pending, hidden]);

    expect(summary(result.upsert)).toEqual([[BACKEND_ID, 'failed', true], [origin.id, 'completed', false]]);
    expect(byId(result.upsert).get(origin.id)).toMatchObject({ type: 'perps_deposit', extra: undefined });
  });
});
