import './activities';
import './initial';
import '../api/cards';
import '../api/reserveKey';
import '../ui/cards';
import '../ui/initial';

import type { UtxoTransaction } from '../../../api/chains/utxo/types';
import type { ApiBackendActivitiesUpdate } from '../../../api/common/backendSocket';
import type {
  ApiActivity,
  ApiChain,
  ApiFuturesActivity,
  ApiNft,
  ApiSwapActivity,
  ApiTransactionActivity,
  OnApiUpdate,
} from '../../../api/types';
import type { Account, GlobalState } from '../../types';
import { MintCardState } from '../../types';

import { MW_CARDS_COLLECTION } from '../../../config';
import Deferred from '../../../util/Deferred';
import { playIncomingTransactionSound } from '../../../util/notificationSound';
import { clearPoisoningCache, getIsTransactionWithPoisoning } from '../../../util/poisoningHash';
import {
  activitiesFromBackendRows,
  activitiesFromSocketMessage,
  backendRowsOf,
  fixtures,
  socketMessage,
} from '../../../../tests/helpers/swapReconcilerFixtures';
import { callApi } from '../../../api';
import { setupUtxoBackendActivityTracking } from '../../../api/chains/utxo/polling';
import { projectSwapActivities, reconcileActivityUpdate } from '../../../api/common/activities/swapReconciler';
import { getUtxoBackendSocket } from '../../../api/common/backendSocket';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';

jest.mock('../../../api', () => ({
  callApi: jest.fn(),
  callApiWithThrow: jest.fn().mockResolvedValue(undefined),
  onApiReady: jest.fn(),
}));

jest.mock('../../../api/common/backendSocket', () => ({
  getUtxoBackendSocket: jest.fn(),
}));

jest.mock('../../../util/notificationSound', () => ({
  playIncomingTransactionSound: jest.fn(),
}));

// Reads the API, which the tests do not run
const mockFetchPastActivities = jest.fn();
addActionHandler('fetchPastActivities', (global, actions, payload) => {
  mockFetchPastActivities(payload);
});

const ACCOUNT_ID = 'account-1';
// The address cards are paid to, which also sends refunds, and USD₮, one of the tokens cards are paid in
const MINT_CARD_ADDRESS = 'EQBpst3ZWJ9Dqq5gE2YH-yPsFK_BqMOmgi7Z_qK6v7WbrPWv';
const USDT_TOKEN_ID = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';

const BTC_ADDRESS = 'bc1qvmw9dmensxtuxu5vw7mxtxqurad2u99pdj9wwa';
const BTC_SENDER_ADDRESS = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';

function makeUtxoRawTransaction(txId: string): UtxoTransaction {
  return {
    txid: txId,
    confirmations: 1,
    blockTime: 1_700_000_000,
    fees: '100',
    vin: [{ addresses: [BTC_SENDER_ADDRESS], value: '1000' }],
    vout: [{ addresses: [BTC_ADDRESS], value: '900', n: 0 }],
  };
}

function mockBackendWatcher() {
  let callback: ((update: ApiBackendActivitiesUpdate) => void) | undefined;
  const watchWallets = jest.fn((_wallets, options) => {
    callback = options.onNewActivities;
    return { destroy: jest.fn() };
  });

  (getUtxoBackendSocket as jest.Mock).mockReturnValue({ watchWallets });

  return {
    emit(update: ApiBackendActivitiesUpdate) {
      callback?.(update);
    },
  };
}

function makePendingCexSwap(overrides: Partial<ApiSwapActivity> = {}): ApiSwapActivity {
  return {
    kind: 'swap',
    id: 'backend-swap-id::backend-swap',
    timestamp: 1_700_000_000_000,
    from: 'tron:native',
    fromAmount: '10',
    fromAddress: 'trx-source',
    to: 'ton:native',
    toAmount: '5',
    networkFee: '0.1',
    swapFee: '0',
    status: 'pendingTrusted',
    hashes: [],
    cex: { payinAddress: 'trx-payin', payoutAddress: 'ton-payout', status: 'waiting', transactionId: 'cex-tx-id' },
    ...overrides,
  } as ApiSwapActivity;
}

function makeRawReceive(overrides: Partial<ApiTransactionActivity> = {}): ApiTransactionActivity {
  return {
    kind: 'transaction',
    id: 'ton-payout-hash',
    timestamp: 1_700_000_001_000,
    amount: 5n,
    fromAddress: 'sender',
    toAddress: 'ton-payout',
    normalizedAddress: 'sender',
    fee: 0n,
    tokenId: 'ton:native',
    isIncoming: true,
    status: 'completed',
    ...overrides,
  };
}

function buildGlobal(activities: ApiActivity[]): GlobalState {
  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    accounts: {
      byId: {
        [ACCOUNT_ID]: { type: 'mnemonic', byChain: { ton: { address: 'EQ-account' } } },
      },
    },
    byAccountId: {
      [ACCOUNT_ID]: {
        activities: {
          byId: Object.fromEntries(activities.map((activity) => [activity.id, activity])),
          idsMain: activities.map(({ id }) => id),
          localActivityIds: activities.filter(({ id }) => id.endsWith(':local')).map(({ id }) => id),
        },
      },
    },
  } as GlobalState;
}

function getAccountActivities() {
  return getGlobal().byAccountId[ACCOUNT_ID].activities!;
}

describe('apiUpdate activity reconciliation bridge', () => {
  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    setGlobal(buildGlobal([makePendingCexSwap()]));
  });

  it('tells the SDK the chain of an update, which an update with no activity tells by nothing else', async () => {
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [],
      pendingActivities: [],
      chain: 'ethereum',
    }) as unknown as Promise<void>);

    expect(callApi).toHaveBeenCalledWith(
      'reconcileActivityUpdate',
      ACCOUNT_ID,
      [],
      [],
      [],
      expect.objectContaining({ chain: 'ethereum' }),
    );
  });

  it.each([
    { status: 'pending', expected: undefined },
    { status: 'failed', expected: undefined },
    { status: 'completed', expected: 'tx-hash' },
  ] as const)('looks the record up on chain after a $status reserve-key action', async ({ status, expected }) => {
    const wallet = 'EQ-account';
    const registration = makeRawReceive({
      status, isIncoming: false, fromAddress: wallet, toAddress: wallet, type: 'callContract',
      reserveKeyRegistration: { wallet, networkGlobalId: -239, mlHash: '00'.repeat(64), slhHash: 'ff'.repeat(64) },
    });
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(method === 'findReserveKeyPublication'
      ? { address: wallet, bodyHash: 'prepared-hash', txHash: 'tx-hash' }
      : undefined));
    const global = buildGlobal([]);
    global.settings = {
      ...global.settings,
      byAccountId: { [ACCOUNT_ID]: { reserveKeyRegistration: { address: wallet, bodyHash: 'prepared-hash' } } },
    };
    setGlobal(global);

    await (getActions().apiUpdate({
      type: 'newActivities', accountId: ACCOUNT_ID, activities: [registration], chain: 'ton',
    }) as unknown as Promise<void>);
    // The lookup runs as its own action, which the update does not wait for
    await new Promise((resolve) => setTimeout(resolve));

    expect(getGlobal().settings.byAccountId[ACCOUNT_ID].reserveKeyRegistration?.txHash).toBe(expected);
  });

  it('applies UTXO confirmation metadata through generic newActivities', async () => {
    const bitcoinActivity = makeRawReceive({
      id: 'btc-tx-id',
      tokenId: 'bitcoin',
      status: 'pending',
      confirmations: 1,
      maxConfirmations: 2,
      etaSeconds: 600,
    });
    setGlobal(buildGlobal([]));
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [bitcoinActivity],
      chain: 'bitcoin',
    }) as unknown as Promise<void>);

    expect(callApi).toHaveBeenCalledWith(
      'reconcileActivityUpdate',
      ACCOUNT_ID,
      [],
      [bitcoinActivity],
      undefined,
      expect.any(Object),
    );
    expect(getAccountActivities().byId[bitcoinActivity.id]).toEqual(expect.objectContaining({
      confirmations: 1,
      maxConfirmations: 2,
      etaSeconds: 600,
      status: 'pending',
    }));
    expect(getAccountActivities().pendingActivityIds?.bitcoin).toEqual([bitcoinActivity.id]);
  });

  it.each([
    { etaSeconds: undefined, expectedEtaSeconds: 600 },
    { etaSeconds: 300, expectedEtaSeconds: 300 },
    { etaSeconds: 0, expectedEtaSeconds: 0 },
  ])('merges UTXO ETA when a partial newActivities update provides $etaSeconds', async ({
    etaSeconds,
    expectedEtaSeconds,
  }) => {
    const bitcoinActivity = makeRawReceive({
      id: 'btc-tx-id',
      tokenId: 'bitcoin',
      status: 'pending',
      confirmations: 0,
      maxConfirmations: 2,
      etaSeconds: 600,
    });
    const updatedActivity = {
      ...bitcoinActivity,
      confirmations: 1,
      etaSeconds,
    };
    const global = buildGlobal([bitcoinActivity]);
    global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { bitcoin: [bitcoinActivity.id] };
    setGlobal(global);
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [updatedActivity],
      chain: 'bitcoin',
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[bitcoinActivity.id]).toEqual(expect.objectContaining({
      confirmations: 1,
      maxConfirmations: 2,
      status: 'pending',
      etaSeconds: expectedEtaSeconds,
    }));
  });

  it('tracks pending UTXO activities from generic newActivities when chain is present', async () => {
    const bitcoinActivity = makeRawReceive({
      id: 'btc-new-pending-tx-id',
      tokenId: 'bitcoin',
      status: 'pending',
      confirmations: 1,
      maxConfirmations: 2,
    });
    setGlobal(buildGlobal([]));
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [bitcoinActivity],
      pendingActivities: [],
      patch: { accountId: ACCOUNT_ID, upsert: [bitcoinActivity], removeIds: [] },
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [bitcoinActivity],
      pendingActivities: [],
      chain: 'bitcoin',
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[bitcoinActivity.id]).toEqual(expect.objectContaining({
      confirmations: 1,
      maxConfirmations: 2,
      status: 'pending',
    }));
    expect(getAccountActivities().pendingActivityIds?.bitcoin).toEqual([bitcoinActivity.id]);
  });

  it('preserves existing pending UTXO activities when partial updates omit pendingActivities', async () => {
    const pendingActivity = makeRawReceive({
      id: 'btc-pending-a',
      tokenId: 'bitcoin',
      status: 'pending',
      confirmations: 1,
      maxConfirmations: 2,
    });
    const newActivity = makeRawReceive({
      id: 'btc-new-b',
      tokenId: 'bitcoin',
      status: 'completed',
      confirmations: 2,
      maxConfirmations: 2,
      timestamp: pendingActivity.timestamp + 1,
    });
    const global = buildGlobal([pendingActivity]);
    global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { bitcoin: [pendingActivity.id] };
    setGlobal(global);
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [newActivity],
      chain: 'bitcoin',
    }) as unknown as Promise<void>);

    const activities = getAccountActivities();
    expect(activities.byId[pendingActivity.id]).toEqual(expect.objectContaining({
      confirmations: 1,
      maxConfirmations: 2,
      status: 'pending',
    }));
    expect(activities.byId[newActivity.id]).toEqual(expect.objectContaining({
      confirmations: 2,
      maxConfirmations: 2,
      status: 'completed',
    }));
    expect(activities.pendingActivityIds?.bitcoin).toEqual([pendingActivity.id]);
    expect(activities.idsMain).toEqual(expect.arrayContaining([pendingActivity.id, newActivity.id]));
  });

  it('reconciles a UTXO socket row with an existing local pendingTrusted row', async () => {
    const accountId = '0-mainnet';
    const txId = 'btc-network-tx-id';
    const watcher = mockBackendWatcher();
    const dispatchedUpdates: Promise<void>[] = [];
    const onUpdate: OnApiUpdate = (update) => {
      dispatchedUpdates.push(getActions().apiUpdate(update) as unknown as Promise<void>);
    };
    const localActivity = makeRawReceive({
      id: `${txId}::local`,
      tokenId: 'bitcoin',
      status: 'pendingTrusted',
      confirmations: 0,
      maxConfirmations: 2,
    });
    const parsedActivity = makeRawReceive({
      id: txId,
      tokenId: 'bitcoin',
      status: 'pending',
      confirmations: 1,
      maxConfirmations: 2,
      etaSeconds: 600,
      timestamp: localActivity.timestamp + 1,
    });
    const trustedParsedActivity = {
      ...parsedActivity,
      status: 'pendingTrusted' as const,
    };
    setGlobal({
      ...buildGlobal([localActivity]),
      currentAccountId: accountId,
      accounts: {
        byId: {
          [accountId]: {
            type: 'mnemonic',
            byChain: { bitcoin: { address: BTC_ADDRESS } },
          },
        },
      },
      byAccountId: {
        [accountId]: buildGlobal([localActivity]).byAccountId[ACCOUNT_ID],
      },
    } as GlobalState);
    (callApi as jest.Mock).mockImplementation((method: string) => {
      if (method === 'reconcileActivityUpdate') {
        return Promise.resolve({
          confirmedActivities: [trustedParsedActivity],
          patch: {
            accountId,
            upsert: [trustedParsedActivity],
            removeIds: [localActivity.id],
            replacedIds: { [localActivity.id]: parsedActivity.id },
          },
        });
      }
      return Promise.resolve(undefined);
    });

    setupUtxoBackendActivityTracking('bitcoin', accountId, BTC_ADDRESS, jest.fn(), onUpdate);
    watcher.emit({
      address: BTC_ADDRESS,
      utxoActivityUpdate: {
        type: 'utxoActivityUpdate',
        chain: 'bitcoin',
        address: BTC_ADDRESS,
        txId,
        confirmations: 1,
        maxConfirmations: 2,
        etaSeconds: 600,
        status: 'pending',
        blockHeight: 966489,
        blockHash: 'block-1',
        rawTransaction: makeUtxoRawTransaction(txId),
      },
    });
    await Promise.all(dispatchedUpdates);

    const activities = getGlobal().byAccountId[accountId].activities!;
    expect(callApi).toHaveBeenCalledTimes(1);
    expect(callApi).toHaveBeenCalledWith(
      'reconcileActivityUpdate',
      accountId,
      [localActivity],
      [expect.objectContaining({
        id: txId,
        confirmations: 1,
        maxConfirmations: 2,
        etaSeconds: 600,
        status: 'pending',
      })],
      undefined,
      expect.any(Object),
    );
    expect(activities.byId[localActivity.id]).toBeUndefined();
    expect(activities.byId[txId]).toEqual(expect.objectContaining({
      id: txId,
      confirmations: 1,
      maxConfirmations: 2,
      etaSeconds: 600,
      status: 'pendingTrusted',
    }));
    expect(activities.idsMain).toEqual([txId]);
    expect(activities.localActivityIds).toEqual([]);
    expect(activities.pendingActivityIds?.bitcoin).toEqual([txId]);
  });

  it('hides incoming raw receive in the same committed state when forced refresh returns matching hash', async () => {
    const rawReceive = makeRawReceive();
    const completedSwap = makePendingCexSwap({
      status: 'completed',
      hashes: [rawReceive.id],
      timestamp: rawReceive.timestamp + 1,
    });
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [completedSwap, { ...rawReceive, shouldHide: true }],
      pendingActivities: [],
      patch: {
        accountId: ACCOUNT_ID,
        upsert: [completedSwap, { ...rawReceive, shouldHide: true }],
        removeIds: [],
      },
    });

    const actionResult = getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [rawReceive],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>;
    await actionResult;

    const activities = getAccountActivities();
    expect(callApi).toHaveBeenCalledWith(
      'reconcileActivityUpdate',
      ACCOUNT_ID,
      [],
      [rawReceive],
      [],
      expect.objectContaining({
        contextActivities: expect.arrayContaining([expect.objectContaining({ id: rawReceive.id })]),
      }),
    );
    expect(activities.byId[rawReceive.id]?.shouldHide).toBe(true);
    expect(activities.byId[completedSwap.id]).toEqual(expect.objectContaining({ status: 'completed' }));
    expect(activities.idsMain).toContain(completedSwap.id);
  });

  it('does not commit raw receive before forced refresh resolves', async () => {
    let resolveRefresh!: (value: unknown) => void;
    (callApi as jest.Mock).mockReturnValue(new Promise((resolve) => {
      resolveRefresh = resolve;
    }));
    const rawReceive = makeRawReceive();

    const actionPromise = getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [rawReceive],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>;

    expect(getAccountActivities().byId[rawReceive.id]).toBeUndefined();

    resolveRefresh({
      confirmedActivities: [rawReceive],
      pendingActivities: [],
      patch: { accountId: ACCOUNT_ID, upsert: [rawReceive], removeIds: [] },
    });
    await actionPromise;
    await Promise.resolve();

    expect(getAccountActivities().byId[rawReceive.id]).toEqual(expect.objectContaining({ id: rawReceive.id }));
    expect(getAccountActivities().byId[rawReceive.id]?.shouldHide).toBeUndefined();
  });

  it('serializes SDK reconciliation per account and uses the latest committed context', async () => {
    let resolveFirst!: (value: unknown) => void;
    const firstActivity = makeRawReceive({ id: 'first-activity' });
    const secondActivity = makeRawReceive({ id: 'second-activity', timestamp: firstActivity.timestamp + 1 });
    (callApi as jest.Mock)
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveFirst = resolve;
      }))
      .mockResolvedValueOnce({
        confirmedActivities: [secondActivity],
        pendingActivities: [],
        patch: { accountId: ACCOUNT_ID, upsert: [secondActivity], removeIds: [] },
      });

    const firstAction = getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [firstActivity],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>;
    const secondAction = getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [secondActivity],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>;

    await Promise.resolve();
    expect(callApi).toHaveBeenCalledTimes(1);

    resolveFirst({
      confirmedActivities: [firstActivity],
      pendingActivities: [],
      patch: { accountId: ACCOUNT_ID, upsert: [firstActivity], removeIds: [] },
    });
    await Promise.all([firstAction, secondAction]);

    expect(callApi).toHaveBeenCalledTimes(2);
    expect((callApi as jest.Mock).mock.calls[1][5]).toEqual(expect.objectContaining({
      contextActivities: expect.arrayContaining([expect.objectContaining({ id: firstActivity.id })]),
    }));
    expect(getAccountActivities().byId[firstActivity.id]).toBeDefined();
    expect(getAccountActivities().byId[secondActivity.id]).toBeDefined();
  });

  it('commits raw receive visibly when shared SDK reconciliation returns fail-closed raw output', async () => {
    const rawReceive = makeRawReceive();
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [rawReceive],
      pendingActivities: [],
      patch: { accountId: ACCOUNT_ID, upsert: [rawReceive], removeIds: [] },
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [rawReceive],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[rawReceive.id]).toEqual(expect.objectContaining({ id: rawReceive.id }));
    expect(getAccountActivities().byId[rawReceive.id]?.shouldHide).toBeUndefined();
  });

  it('does not infer local replacements when SDK reconciliation is unavailable', async () => {
    const localActivity = makeRawReceive({
      id: 'local-hash::local',
      status: 'pendingTrusted',
      externalMsgHashNorm: 'shared-hash',
    });
    const confirmedActivity = makeRawReceive({
      id: 'confirmed-hash',
      externalMsgHashNorm: 'shared-hash',
    });
    setGlobal(buildGlobal([localActivity]));
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [confirmedActivity],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[localActivity.id]?.id).toBe(localActivity.id);
    expect(getAccountActivities().byId[localActivity.id]?.shouldHide).toBeUndefined();
    expect(getAccountActivities().byId[confirmedActivity.id]?.id).toBe(confirmedActivity.id);
    expect(getAccountActivities().byId[confirmedActivity.id]?.shouldHide).toBeUndefined();
  });

  it('keeps the state of closed modals when an update replaces no activity', async () => {
    const { currentTransfer, currentSwap, currentDomainRenewal } = getGlobal();
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [makeRawReceive()],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    expect(getGlobal().currentTransfer).toBe(currentTransfer);
    expect(getGlobal().currentSwap).toBe(currentSwap);
    expect(getGlobal().currentDomainRenewal).toBe(currentDomainRenewal);
  });

  it('keeps a new local activity visible when SDK reconciliation is unavailable', async () => {
    const chainActivity = makeRawReceive({ id: 'chain-id', externalMsgHashNorm: 'shared-hash' });
    const localActivity = makeRawReceive({
      id: 'local-id::local',
      status: 'pendingTrusted',
      externalMsgHashNorm: 'shared-hash',
    });
    setGlobal(buildGlobal([chainActivity]));
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newLocalActivities',
      accountId: ACCOUNT_ID,
      activities: [localActivity],
    }) as unknown as Promise<void>);

    expect(callApi).toHaveBeenCalledWith(
      'reconcileActivityUpdate',
      ACCOUNT_ID,
      [localActivity],
      [chainActivity],
      undefined,
      undefined,
    );
    expect(getAccountActivities().byId[localActivity.id]?.id).toBe(localActivity.id);
    expect(getAccountActivities().byId[localActivity.id]?.shouldHide).toBeUndefined();
  });

  it('removes a replaced local activity exactly as requested by the SDK patch', async () => {
    const chainActivity = makeRawReceive({
      id: 'chain-id',
      status: 'pending',
      externalMsgHashNorm: 'shared-hash',
    });
    const trustedChainActivity = { ...chainActivity, status: 'pendingTrusted' as const };
    const localActivity = makeRawReceive({
      id: 'local-id::local',
      status: 'pendingTrusted',
      externalMsgHashNorm: 'shared-hash',
    });
    setGlobal(buildGlobal([chainActivity]));
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [trustedChainActivity],
      patch: {
        accountId: ACCOUNT_ID,
        upsert: [trustedChainActivity],
        removeIds: [localActivity.id],
        replacedIds: { [localActivity.id]: chainActivity.id },
      },
    });

    await (getActions().apiUpdate({
      type: 'newLocalActivities',
      accountId: ACCOUNT_ID,
      activities: [localActivity],
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[localActivity.id]).toBeUndefined();
    expect(getAccountActivities().byId[chainActivity.id]).toEqual(expect.objectContaining({
      id: chainActivity.id,
      status: 'pendingTrusted',
    }));
  });

  it('stores a hidden local activity only when the SDK patch explicitly upserts it as hidden', async () => {
    const localActivity = makeRawReceive({
      id: 'local-id::local',
      status: 'pendingTrusted',
    });
    const hiddenLocalActivity = { ...localActivity, shouldHide: true };
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [hiddenLocalActivity],
      patch: {
        accountId: ACCOUNT_ID,
        upsert: [hiddenLocalActivity],
        removeIds: [],
        replacedIds: {},
      },
    });

    await (getActions().apiUpdate({
      type: 'newLocalActivities',
      accountId: ACCOUNT_ID,
      activities: [localActivity],
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[localActivity.id]).toEqual(expect.objectContaining({
      id: localActivity.id,
      shouldHide: true,
    }));
  });

  it('keeps a settled DEX swap completed when its backend row arrives again without the chain legs', async () => {
    const chainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const [backendRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const settledRow = projectSwapActivities(chainRows, [backendRow], { fromTime: 0, toTime: Infinity })
      .find(({ id }) => id === backendRow.id)!;
    const [rowWithoutLegs] = projectSwapActivities([], [backendRow], { fromTime: 0, toTime: Infinity });
    expect([settledRow.status, rowWithoutLegs.status]).toEqual(['completed', 'pendingTrusted']);

    setGlobal(buildGlobal([settledRow]));
    // The SDK projection itself runs, so the test covers what the store sends it as context
    (callApi as jest.Mock).mockImplementation((_name, accountId, previous, confirmed, pending, options) => {
      const result = reconcileActivityUpdate(previous, confirmed, pending, options.contextActivities);
      const { upsert, removeIds, replacedIds } = result;
      return Promise.resolve({ ...result, patch: { accountId, upsert, removeIds, replacedIds } });
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [rowWithoutLegs],
      pendingActivities: [],
      chain: 'ethereum',
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[backendRow.id]).toEqual(settledRow);
    expect(getAccountActivities().idsMain).toEqual([backendRow.id]);
  });

  it('commits the SDK patch after generic indexing without merging stale reconciliation metadata', async () => {
    const existing = makeRawReceive({
      id: 'same-id',
      extra: {
        reconciliation: {
          operationId: 'operation-1',
          sourceActionIds: ['same-id', 'old-source'],
          hiddenSourceActionIds: ['old-source'],
          reason: 'cex-swap',
        },
      },
    });
    const authoritative = {
      ...existing,
      extra: {
        reconciliation: {
          operationId: 'operation-1',
          sourceActionIds: ['same-id', 'new-source'],
          hiddenSourceActionIds: ['new-source'],
          reason: 'cex-swap' as const,
        },
      },
    };
    setGlobal(buildGlobal([existing]));
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [authoritative],
      pendingActivities: [],
      patch: { accountId: ACCOUNT_ID, upsert: [authoritative], removeIds: [], replacedIds: {} },
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [authoritative],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    expect(getAccountActivities().byId[authoritative.id]).toBe(authoritative);
  });
});

describe('apiUpdate perps operation with its transfer', () => {
  const reconciliation = {
    operationId: 'perps:journal-1',
    sourceActionIds: ['journal-1::backend-perps', 'ton-payout-hash'],
    hiddenSourceActionIds: ['ton-payout-hash'],
    reason: 'perps-transfer' as const,
  };

  async function pushWithdrawal(isFuturesEnabled: boolean) {
    const transfer = makeRawReceive({ timestamp: Date.now(), shouldHide: true, extra: { reconciliation } });
    const operation = {
      kind: 'perps',
      id: 'journal-1::backend-perps',
      timestamp: transfer.timestamp - 1_000,
      status: 'completed',
      direction: 'withdraw',
      stage: 'withdrawn',
      tokenId: 'ton:native',
      amount: '5',
      hashes: ['ton-payout-hash'],
      extra: { reconciliation },
    } as ApiFuturesActivity;

    setGlobal({
      ...buildGlobal([]),
      isFuturesEnabled,
      isTransportEnabled: true,
      settings: { ...INITIAL_STATE.settings, canPlaySounds: true, areTinyTransfersHidden: false },
    });
    (callApi as jest.Mock).mockResolvedValue({
      confirmedActivities: [transfer, operation],
      patch: { accountId: ACCOUNT_ID, upsert: [transfer, operation], removeIds: [] },
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [transfer, operation],
      chain: 'ton',
    }) as unknown as Promise<void>);

    return { transfer, operation };
  }

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('lists the transfer beside the operation that hides it, for the list to show either', async () => {
    const { transfer, operation } = await pushWithdrawal(true);

    const activities = getAccountActivities();
    expect(activities.idsMain).toEqual([transfer.id, operation.id]);
    expect(activities.idsByTokenId?.['ton:native']).toEqual([transfer.id, operation.id]);
    expect(activities.byId[transfer.id].shouldHide).toBe(true);
    expect(playIncomingTransactionSound).not.toHaveBeenCalled();
  });

  it('announces the transfer in a wallet without Futures, which lists it', async () => {
    await pushWithdrawal(false);

    expect(playIncomingTransactionSound).toHaveBeenCalledTimes(1);
  });
});

describe('the backend transport turned off', () => {
  const OTHER_ACCOUNT_ID = 'account-2';
  const reconciliation = {
    operationId: 'perps:journal-1',
    sourceActionIds: ['journal-1::backend-perps', 'ton-payout-hash'],
    hiddenSourceActionIds: ['ton-payout-hash'],
    reason: 'perps-transfer' as const,
  };
  const leg = makeRawReceive({ isIncoming: false, shouldHide: true, extra: { reconciliation } });
  const operation = {
    kind: 'perps',
    id: 'journal-1::backend-perps',
    timestamp: leg.timestamp - 1_000,
    status: 'pending',
    direction: 'deposit',
    stage: 'pending',
    source: 'nearIntents',
    tokenId: 'ton:native',
    amount: '5',
    hashes: ['ton-payout-hash'],
    extra: { reconciliation },
  } as ApiFuturesActivity;
  const swap = makePendingCexSwap();

  beforeEach(() => {
    jest.clearAllMocks();
    const global = buildGlobal([leg, operation, swap]);
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'ton:native': [leg.id, operation.id] };
    global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { ton: [operation.id] };
    global.accounts!.byId[OTHER_ACCOUNT_ID] = global.accounts!.byId[ACCOUNT_ID];
    global.byAccountId[OTHER_ACCOUNT_ID] = {
      activities: { byId: { [operation.id]: operation }, idsMain: [operation.id] },
    };
    setGlobal({ ...global, isTransportEnabled: true });
  });

  async function toggleTransport(isEnabled: boolean) {
    // An action dispatched outside an action starts in a microtask, and this one waits for the SDK to switch
    await (getActions().toggleTransport({ isEnabled }) as unknown as Promise<void>);
    await Promise.resolve();
  }

  it('forgets the perps operations the backend built, and shows the transfers they hid', async () => {
    await toggleTransport(false);

    const activities = getAccountActivities();
    expect(Object.keys(activities.byId).sort()).toEqual([swap.id, leg.id].sort());
    expect(activities.idsMain).toEqual([leg.id, swap.id]);
    expect(activities.idsByTokenId).toEqual({ 'ton:native': [leg.id] });
    expect(activities.pendingActivityIds).toEqual({ ton: [] });
    expect(activities.byId[leg.id]).toMatchObject({ shouldHide: undefined, type: 'perps_deposit' });
    expect(getGlobal().byAccountId[OTHER_ACCOUNT_ID].activities).toMatchObject({ byId: {}, idsMain: [] });
  });

  it('forgets them as well when the backend config turns the transport off', async () => {
    await (getActions().apiUpdate({
      type: 'updateConfig',
      isLimited: false,
      isCopyStorageEnabled: false,
      isAppUpdateRequired: false,
      seasonalTheme: undefined,
      isTransportEnabled: false,
    }) as unknown as Promise<void>);

    expect(Object.keys(getAccountActivities().byId).sort()).toEqual([swap.id, leg.id].sort());
  });

  it('keeps them while the transport stays on', async () => {
    await toggleTransport(true);

    expect(getAccountActivities().byId[operation.id]).toEqual(operation);
  });

  // The SDK sends them until it has switched, and an update queued behind a reconciliation is applied after the switch
  it.each<[string, Parameters<OnApiUpdate>[0]]>([
    ['push', { type: 'newActivities', accountId: ACCOUNT_ID, activities: [leg, operation], chain: 'ton' }],
    ['snapshot', {
      type: 'initialAccountActivities', accountId: ACCOUNT_ID, activities: [leg, operation], hasMore: false,
    }],
    ['local row', {
      type: 'newLocalActivities', accountId: ACCOUNT_ID, activities: [{ ...operation, id: 'journal-1::local' }],
    }],
  ])('forgets a perps operation of a %s that comes after the switch-off', async (_label, update) => {
    setGlobal({ ...buildGlobal([]), isTransportEnabled: false });
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate(update) as unknown as Promise<void>);

    const activities = getAccountActivities();
    expect(Object.values(activities.byId).filter(({ kind }) => kind === 'perps')).toEqual([]);
    expect(activities.byId[leg.id]?.shouldHide).toBeUndefined();
  });
});

describe('apiUpdate transport account snapshot', () => {
  const MESSAGE_HASH = 'message-hash';

  const pendingTransfer = makeRawReceive({
    id: `${MESSAGE_HASH}:1-1`,
    externalMsgHashNorm: MESSAGE_HASH,
    isIncoming: false,
    status: 'pending',
  });
  const settledTransfer = makeRawReceive({
    id: 'trace-id:1-1',
    externalMsgHashNorm: MESSAGE_HASH,
    isIncoming: false,
    timestamp: pendingTransfer.timestamp + 1,
  });

  /**
   * The SDK bridge as the transport runs it: no backend lookup, and the rows the backend has projected are left as
   * they came
   */
  function mockReconcileBridge() {
    (callApi as jest.Mock).mockImplementation((
      method: string,
      accountId: string,
      previous: ApiActivity[],
      confirmed: ApiActivity[],
      pending?: ApiActivity[],
    ) => {
      if (method !== 'reconcileActivityUpdate') return Promise.resolve(undefined);

      const { confirmedActivities, pendingActivities, ...patch } = reconcileActivityUpdate(
        previous,
        confirmed,
        pending,
        previous,
        { isProjectedByBackend: true },
      );
      return Promise.resolve({ confirmedActivities, pendingActivities, patch: { accountId, ...patch } });
    });
  }

  function applySnapshot(activities: ApiActivity[], hasMore = false, chains?: ApiChain[]) {
    return getActions().apiUpdate({
      type: 'initialAccountActivities',
      accountId: ACCOUNT_ID,
      activities,
      hasMore,
      ...(chains && { chains }),
    }) as unknown as Promise<void>;
  }

  function pushActivities(activities: ApiActivity[]) {
    return getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities,
    }) as unknown as Promise<void>;
  }

  function buildGlobalWithPending(pendingActivity: ApiActivity) {
    const global = buildGlobal([pendingActivity]);
    global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { ton: [pendingActivity.id] };
    return global;
  }

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('replaces a pending activity that settled under another id while the subscription was away', async () => {
    const global = buildGlobalWithPending(pendingTransfer);
    global.byAccountId[ACCOUNT_ID].currentActivityId = pendingTransfer.id;
    setGlobal(global);
    mockReconcileBridge();

    await applySnapshot([settledTransfer]);

    const activities = getAccountActivities();
    expect(callApi).toHaveBeenCalledWith('reconcileActivityUpdate', ACCOUNT_ID, [pendingTransfer], [settledTransfer]);
    expect(activities.byId[pendingTransfer.id]).toBeUndefined();
    expect(activities.idsMain).toEqual([settledTransfer.id]);
    expect(activities.pendingActivityIds).toEqual({});
    // The open activity follows its replacement
    expect(getGlobal().byAccountId[ACCOUNT_ID].currentActivityId).toBe(settledTransfer.id);
  });

  it('retires the local transaction and the local swap the snapshot stands for', async () => {
    const localTransfer = makeRawReceive({
      id: `${MESSAGE_HASH}::local`,
      externalMsgHashNorm: MESSAGE_HASH,
      isIncoming: false,
      status: 'pendingTrusted',
    });
    const localSwap = makePendingCexSwap({
      id: 'backend-swap-id::local',
      extra: {
        reconciliation: {
          operationId: 'swap:backend-swap-id',
          sourceActionIds: ['backend-swap-id::local'],
          hiddenSourceActionIds: [],
          reason: 'local-intent',
        },
      },
    });
    const unsentTransfer = makeRawReceive({
      id: 'other-message-hash::local',
      externalMsgHashNorm: 'other-message-hash',
      isIncoming: false,
      status: 'pendingTrusted',
      timestamp: settledTransfer.timestamp + 1,
    });
    const backendSwap = makePendingCexSwap();
    setGlobal(buildGlobal([localTransfer, localSwap, unsentTransfer]));
    mockReconcileBridge();

    await applySnapshot([settledTransfer, backendSwap]);

    const activities = getAccountActivities();
    expect(activities.byId[localTransfer.id]).toBeUndefined();
    expect(activities.byId[localSwap.id]).toBeUndefined();
    // Nothing of the snapshot stands for it yet, so it waits for a push
    expect(activities.localActivityIds).toEqual([unsentTransfer.id]);
    expect(activities.idsMain).toEqual([unsentTransfer.id, settledTransfer.id, backendSwap.id]);
    expect(activities.byId[backendSwap.id]).toEqual(expect.objectContaining({ status: 'pendingTrusted' }));
  });

  it('adds the activities of a snapshot to the token histories that are loaded', async () => {
    const cached = makeRawReceive({ id: 'cached-hash', timestamp: 1_700_000_100_000 });
    const global = buildGlobal([cached]);
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'ton:native': [cached.id] };
    setGlobal(global);
    mockReconcileBridge();

    // It came while the subscription was away, so no push has added it to the history of its token
    const newer = makeRawReceive({ id: 'newer-hash', timestamp: 1_700_000_300_000 });
    const otherToken = makeRawReceive({ id: 'tron-hash', tokenId: 'tron:native', timestamp: 1_700_000_200_000 });
    await applySnapshot([newer, otherToken, cached], true);

    const activities = getAccountActivities();
    // A token history that is not loaded is read from its newest activity when it is opened
    expect(activities.idsByTokenId).toEqual({ 'ton:native': [newer.id, cached.id] });
    expect(activities.newestActivitiesByTokenId?.['ton:native']).toEqual(newer);
  });

  it('keeps the history a snapshot reaches', async () => {
    const shared = makeRawReceive({ id: 'shared-hash', timestamp: 1_700_000_200_000 });
    const older = makeRawReceive({ id: 'older-hash', timestamp: 1_700_000_100_000 });
    setGlobal(buildGlobal([shared, older]));
    mockReconcileBridge();

    const newer = makeRawReceive({ id: 'newer-hash', timestamp: 1_700_000_300_000 });
    await applySnapshot([newer, shared], true);

    expect(getAccountActivities().idsMain).toEqual([newer.id, shared.id, older.id]);
  });

  it('forgets the history a snapshot does not reach, which would leave a gap above it', async () => {
    const stale = makeRawReceive({ id: 'stale-hash', timestamp: 1_700_000_100_000 });
    const global = buildGlobal([stale]);
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'ton:native': [stale.id] };
    global.byAccountId[ACCOUNT_ID].activities!.isHistoryEndReachedByTokenId = { 'ton:native': true };
    setGlobal(global);
    mockReconcileBridge();

    // More than a page came while the subscription was away: the page ends above what the account holds
    const page = [
      makeRawReceive({ id: 'newer-hash', timestamp: 1_700_000_300_000 }),
      makeRawReceive({ id: 'new-hash', timestamp: 1_700_000_200_000 }),
    ];
    await applySnapshot(page, true);

    const activities = getAccountActivities();
    expect(Object.keys(activities.byId).sort()).toEqual(['new-hash', 'newer-hash']);
    expect(activities.idsMain).toEqual(['newer-hash', 'new-hash']);
    expect(activities.idsByTokenId?.['ton:native']).toBeUndefined();
    expect(activities.isHistoryEndReachedByTokenId?.['ton:native']).toBeUndefined();
  });

  it('keeps the history below a snapshot that is the whole history', async () => {
    const held = makeRawReceive({ id: 'held-hash', timestamp: 1_700_000_100_000 });
    setGlobal(buildGlobal([held]));
    mockReconcileBridge();

    // A chain that failed to answer leaves its activities out of the page, and they are not to be lost with it
    const newer = makeRawReceive({ id: 'newer-hash', timestamp: 1_700_000_300_000 });
    await applySnapshot([newer], false);

    expect(getAccountActivities().idsMain).toEqual([newer.id, held.id]);
  });

  it('preloads the histories of the top tokens of the account the user has open, and of no other', async () => {
    const OTHER_ACCOUNT_ID = 'account-2';
    const global = buildGlobal([]);
    global.accounts!.byId[OTHER_ACCOUNT_ID] = global.accounts!.byId[ACCOUNT_ID];
    global.byAccountId[OTHER_ACCOUNT_ID] = { balances: { byTokenId: { 'ton:native': 1n } } };
    global.byAccountId[ACCOUNT_ID].balances = { byTokenId: { 'ton:native': 1n } };
    setGlobal(global);
    mockReconcileBridge();

    // The snapshots of the inactive accounts come in their turn
    await (getActions().apiUpdate({
      type: 'initialAccountActivities', accountId: OTHER_ACCOUNT_ID, activities: [], hasMore: false,
    }) as unknown as Promise<void>);
    await applySnapshot([]);

    expect(mockFetchPastActivities.mock.calls).toEqual([[{ accountId: ACCOUNT_ID, tokenId: 'ton:native' }]]);
  });

  it('names the pending rows it holds that the snapshot lacks, for the backend to settle them', async () => {
    const heldSwap = makePendingCexSwap();
    const settledSwap = makePendingCexSwap({ id: 'settled-swap-id::backend-swap', status: 'completed' });
    setGlobal(buildGlobal([heldSwap, settledSwap]));
    mockReconcileBridge();

    await applySnapshot([settledTransfer]);

    expect(callApi).toHaveBeenCalledWith('refreshHeldActivities', ACCOUNT_ID, [heldSwap]);
  });

  it('names only the swaps and the perps operations, the rows the backend owns', async () => {
    const heldSwap = makePendingCexSwap();
    const heldOperation = {
      kind: 'perps',
      id: 'journal-1::backend-perps',
      timestamp: 1_699_999_000_000,
      status: 'pendingTrusted',
      direction: 'deposit',
      stage: 'pending',
      tokenId: 'ton:native',
      amount: '5',
      hashes: [],
    } as unknown as ApiFuturesActivity;
    // The perps row of a Futures deposit through Near Intents follows it, not the swap the backend keeps for it,
    // which the transport never sends: its transfer names that swap only on a wallet without the transport
    const depositTransfer = makeRawReceive({
      id: 'deposit-transfer-hash',
      isIncoming: false,
      extra: {
        perpsDeposit: {
          swapId: 'quote-1',
          depositAddress: 'deposit-address',
          backendSwapId: 'deposit-swap',
          status: 'pending',
        },
      },
    });
    const unsentTransfer = makeRawReceive({
      id: 'other-message-hash::local',
      externalMsgHashNorm: 'other-message-hash',
      isIncoming: false,
      status: 'pendingTrusted',
    });
    setGlobal(buildGlobal([heldSwap, heldOperation, depositTransfer, unsentTransfer]));
    mockReconcileBridge();

    await applySnapshot([settledTransfer]);

    const named = (callApi as jest.Mock).mock.calls
      .find(([method]) => method === 'refreshHeldActivities')?.[2] as ApiActivity[];
    expect(named.map(({ id }) => id).sort()).toEqual([heldSwap.id, heldOperation.id].sort());
  });

  it('names the local swap and perps rows too, which only the backend rows they stand for replace', async () => {
    const localSwap = makePendingCexSwap({ id: 'backend-swap-id::local' });
    // A withdrawal on its way is left to the backend row (`settleLocalFuturesActivity`)
    const localWithdrawal = {
      kind: 'perps',
      id: 'journal-2::local',
      timestamp: 1_699_999_000_000,
      status: 'pending',
      direction: 'withdraw',
      stage: 'pending',
      tokenId: 'ton:native',
      amount: '5',
      hashes: [],
    } as unknown as ApiFuturesActivity;
    setGlobal(buildGlobal([localSwap, localWithdrawal]));
    mockReconcileBridge();

    await applySnapshot([settledTransfer]);

    const named = (callApi as jest.Mock).mock.calls
      .find(([method]) => method === 'refreshHeldActivities')?.[2] as ApiActivity[] | undefined;
    expect(named?.map(({ id }) => id).sort()).toEqual([localSwap.id, localWithdrawal.id].sort());
  });

  it('drops the history beyond the snapshot instead of naming more rows than the backend reads', async () => {
    const heldSwaps = Array.from({ length: 101 }, (_, index) => makePendingCexSwap({
      id: `stale-swap-${index}::backend-swap`,
      timestamp: 1_600_000_000_000 + index,
    }));
    const oldTransfer = makeRawReceive({ id: 'old-transfer-hash', timestamp: 1_600_000_000_000 - 1 });
    const unsentTransfer = makeRawReceive({
      id: 'other-message-hash::local',
      externalMsgHashNorm: 'other-message-hash',
      isIncoming: false,
      status: 'pendingTrusted',
      timestamp: settledTransfer.timestamp + 1,
    });
    // Hidden under its swap, so it is in no list of the account
    const hiddenUnsentTransfer = makeRawReceive({ id: 'hidden-message-hash::local', shouldHide: true });
    // The snapshot reaches the history the account holds, so nothing but the count of stale rows drops it
    const global = buildGlobal([unsentTransfer, settledTransfer, ...heldSwaps, oldTransfer, hiddenUnsentTransfer]);
    global.byAccountId[ACCOUNT_ID].activities!.idsMain = global.byAccountId[ACCOUNT_ID].activities!.idsMain!
      .filter((id) => id !== hiddenUnsentTransfer.id);
    global.byAccountId[ACCOUNT_ID].activities!.localActivityIds = [unsentTransfer.id];
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'ton:native': [oldTransfer.id] };
    global.byAccountId[ACCOUNT_ID].activities!.isHistoryEndReachedByTokenId = { 'ton:native': true };
    setGlobal(global);
    mockReconcileBridge();

    await (getActions().apiUpdate({
      type: 'initialAccountActivities',
      accountId: ACCOUNT_ID,
      activities: [settledTransfer],
      hasMore: true,
    }) as unknown as Promise<void>);

    const activities = getAccountActivities();
    expect(Object.keys(activities.byId).sort())
      .toEqual([settledTransfer.id, unsentTransfer.id, hiddenUnsentTransfer.id].sort());
    expect(activities.idsMain).toEqual([unsentTransfer.id, settledTransfer.id]);
    expect(activities.isMainHistoryEndReached).toBeUndefined();
    // The token history keeps what the snapshot brought of it, and is read on from there: it was not told it had
    // reached its end
    expect(activities.idsByTokenId?.['ton:native']).toEqual([settledTransfer.id]);
    expect(activities.isHistoryEndReachedByTokenId?.['ton:native']).toBeUndefined();
    expect(callApi).not.toHaveBeenCalledWith('refreshHeldActivities', expect.anything(), expect.anything());
  });

  it('updates a row the account lists where it is, adding it to no history it was not in', async () => {
    const recent = makeRawReceive({ id: 'recent-hash', timestamp: 1_700_000_300_000 });
    const middle = makeRawReceive({ id: 'middle-hash', timestamp: 1_700_000_200_000 });
    const heldSwap = makePendingCexSwap({ timestamp: 1_700_000_100_000 });
    const global = buildGlobal([recent, middle, heldSwap]);
    // The token history is loaded for its first page only, and the main one past the swap
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'ton:native': [recent.id] };
    setGlobal(global);
    mockReconcileBridge();

    // What the backend sends for a held row: the row as it is now
    await pushActivities([{ ...heldSwap, status: 'completed' }]);

    const activities = getAccountActivities();
    expect(activities.byId[heldSwap.id]).toEqual(expect.objectContaining({ status: 'completed' }));
    expect(activities.idsMain).toEqual([recent.id, middle.id, heldSwap.id]);
    // A history holding the old swap alone would be paged from the swap, never reaching what came after it
    expect(activities.idsByTokenId).toEqual({ 'ton:native': [recent.id] });
  });

  it('keeps a row only a token history lists out of the main history', async () => {
    const recent = makeRawReceive({ id: 'recent-hash', timestamp: 1_700_000_300_000 });
    const heldSwap = makePendingCexSwap({ timestamp: 1_700_000_100_000 });
    const global = buildGlobal([recent, heldSwap]);
    global.byAccountId[ACCOUNT_ID].activities!.idsMain = [recent.id];
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'tron:native': [heldSwap.id] };
    setGlobal(global);
    mockReconcileBridge();

    await pushActivities([{ ...heldSwap, status: 'completed' }]);

    const activities = getAccountActivities();
    expect(activities.byId[heldSwap.id]).toEqual(expect.objectContaining({ status: 'completed' }));
    expect(activities.idsMain).toEqual([recent.id]);
    expect(activities.idsByTokenId).toEqual({ 'tron:native': [heldSwap.id] });
  });

  it('adds an activity the account does not list to its main and token histories', async () => {
    const recent = makeRawReceive({ id: 'recent-hash', timestamp: 1_700_000_300_000 });
    const global = buildGlobal([recent]);
    global.byAccountId[ACCOUNT_ID].activities!.idsByTokenId = { 'ton:native': [recent.id] };
    setGlobal(global);
    mockReconcileBridge();

    const created = makeRawReceive({ id: 'created-hash', timestamp: 1_700_000_400_000 });
    await pushActivities([created]);

    const activities = getAccountActivities();
    expect(activities.idsMain).toEqual([created.id, recent.id]);
    expect(activities.idsByTokenId).toEqual({ 'ton:native': [created.id, recent.id] });
  });

  it('names nothing when the snapshot carries every pending row it holds', async () => {
    const heldSwap = makePendingCexSwap();
    setGlobal(buildGlobal([heldSwap]));
    mockReconcileBridge();

    // Still pending there: the backend follows the rows of its snapshot itself
    await applySnapshot([heldSwap, settledTransfer]);

    expect(callApi).not.toHaveBeenCalledWith('refreshHeldActivities', expect.anything(), expect.anything());
  });

  it('keeps a pending activity the snapshot carries under the same id', async () => {
    const solanaPending = makeRawReceive({ id: 'solana-signature', tokenId: 'solana:native', status: 'pending' });
    const global = buildGlobal([solanaPending]);
    global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { solana: [solanaPending.id] };
    setGlobal(global);

    await applySnapshot([solanaPending]);

    // The snapshot updates it in place, so there is nothing to reconcile
    expect(callApi).not.toHaveBeenCalled();
    expect(getAccountActivities().idsMain).toEqual([solanaPending.id]);
    expect(getAccountActivities().pendingActivityIds).toEqual({ solana: [solanaPending.id] });
  });

  it('drops a pending activity the snapshot lacks even when the SDK bridge is unavailable', async () => {
    const localTransfer = makeRawReceive({
      id: 'other-message-hash::local',
      externalMsgHashNorm: 'other-message-hash',
      isIncoming: false,
      status: 'pendingTrusted',
    });
    const global = buildGlobalWithPending(pendingTransfer);
    const accountActivities = global.byAccountId[ACCOUNT_ID].activities!;
    accountActivities.byId[localTransfer.id] = localTransfer;
    accountActivities.idsMain!.unshift(localTransfer.id);
    accountActivities.localActivityIds = [localTransfer.id];
    setGlobal(global);
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await applySnapshot([settledTransfer]);

    const activities = getAccountActivities();
    expect(activities.byId[pendingTransfer.id]).toBeUndefined();
    // No replacement is inferred without the SDK
    expect(activities.localActivityIds).toEqual([localTransfer.id]);
    expect(activities.idsMain).toEqual([localTransfer.id, settledTransfer.id]);
  });

  describe('of the chains the transport serves, while the wallet reads the others itself', () => {
    const evmPending = makeRawReceive({
      id: 'evm-pending-hash', tokenId: 'ethereum:native', status: 'pending', timestamp: 1_700_000_300_000,
    });
    const tonRow = makeRawReceive({ id: 'ton-hash', timestamp: 1_700_000_200_000 });
    const evmRow = makeRawReceive({ id: 'evm-hash', tokenId: 'ethereum:native', timestamp: 1_700_000_100_000 });

    function buildTestnetGlobal(activities: ApiActivity[]) {
      const global = buildGlobal(activities);
      global.accounts!.byId[ACCOUNT_ID] = {
        type: 'mnemonic',
        byChain: { ton: { address: 'EQ-account' }, ethereum: { address: '0xAccount' } },
      } as Account;
      return global;
    }

    function reportEvmHistory() {
      return getActions().apiUpdate({
        type: 'initialActivities',
        accountId: ACCOUNT_ID,
        chain: 'ethereum',
        mainActivities: [evmRow],
        mainHistoryHasMore: true,
        byTokenId: {},
      }) as unknown as Promise<void>;
    }

    it('leaves the pending rows and the first page of the other chains to them', async () => {
      const global = buildTestnetGlobal([evmPending]);
      global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { ethereum: [evmPending.id] };
      setGlobal(global);
      mockReconcileBridge();

      await applySnapshot([tonRow], false, ['ton']);

      expect(getAccountActivities().pendingActivityIds).toEqual({ ethereum: [evmPending.id] });
      expect(getAccountActivities().areInitialActivitiesLoaded).toEqual({ ton: true });

      await reportEvmHistory();

      expect(getAccountActivities().idsMain).toEqual([evmPending.id, tonRow.id, evmRow.id]);
    });

    it('keeps reading the history of the other chains after a page that is the whole history of its own', async () => {
      setGlobal(buildTestnetGlobal([]));
      mockReconcileBridge();

      await reportEvmHistory();
      await applySnapshot([tonRow], false, ['ton']);

      expect(getAccountActivities().idsMain).toEqual([tonRow.id, evmRow.id]);
      expect(getAccountActivities().isMainHistoryEndReached).toBeUndefined();
    });

    it('shows the whole history of a chain that the page holds beside a chain that has more', async () => {
      const global = buildTestnetGlobal([]);
      global.accounts!.byId[ACCOUNT_ID].byChain.tron = { address: 'T-account' };
      setGlobal(global);
      mockReconcileBridge();
      const tonRows = [1000, 900, 700, 500, 300]
        .map((time) => makeRawReceive({ id: `ton-${time}`, timestamp: 1_700_000_000_000 + time }));
      // The only activity of the TRON wallet
      const tronRow = makeRawReceive({ id: 'tron-800', tokenId: 'tron:native', timestamp: 1_700_000_000_800 });

      await (getActions().apiUpdate({
        type: 'initialActivities',
        accountId: ACCOUNT_ID,
        chain: 'ethereum',
        mainActivities: [],
        mainHistoryHasMore: false,
        byTokenId: {},
      }) as unknown as Promise<void>);
      await applySnapshot([tonRows[0], tonRows[1], tronRow, ...tonRows.slice(2)], true, ['ton', 'tron']);

      expect(getAccountActivities().idsMain)
        .toEqual(['ton-1000', 'ton-900', 'tron-800', 'ton-700', 'ton-500', 'ton-300']);
    });

    it('keeps the history restored from the cache of a chain that reports no first page', async () => {
      // The wallet reads such a chain from its newest cached activity on, and sends no first page of it
      const global = buildTestnetGlobal([tonRow, evmRow]);
      global.byAccountId[ACCOUNT_ID].activities!.newestActivitiesByTokenId = {
        'ton:native': tonRow,
        'ethereum:native': evmRow,
      };
      setGlobal(global);
      mockReconcileBridge();

      const newTonRow = makeRawReceive({ id: 'new-ton-hash', timestamp: 1_700_000_300_000 });
      await applySnapshot([newTonRow, tonRow], true, ['ton']);

      expect(getAccountActivities().idsMain).toEqual([newTonRow.id, tonRow.id, evmRow.id]);
    });

    it('forgets only the history of its own chains a page does not reach', async () => {
      const staleTonRow = makeRawReceive({ id: 'stale-ton-hash', timestamp: 1_700_000_000_000 });
      setGlobal(buildTestnetGlobal([staleTonRow]));
      mockReconcileBridge();

      await reportEvmHistory();
      await applySnapshot([tonRow], true, ['ton']);

      expect(Object.keys(getAccountActivities().byId).sort()).toEqual([evmRow.id, tonRow.id]);
    });

    it('takes a swap that touches one of its chains for its row, though it is listed under another', async () => {
      // An EVM to TON swap is a row of the TON page, although it starts on the EVM chain and is listed under it
      function makeCrossChainSwap(id: string, timestamp: number) {
        return makePendingCexSwap({
          id, timestamp, from: 'ethereum:native', to: 'ton:native', status: 'pending', cex: undefined,
        });
      }
      const goneSwap = makeCrossChainSwap('0xswap-gone', 1_700_000_400_000);
      const newSwap = makeCrossChainSwap('0xswap-new', 1_700_000_500_000);
      const global = buildTestnetGlobal([goneSwap, evmPending]);
      global.byAccountId[ACCOUNT_ID].activities!.pendingActivityIds = { ethereum: [goneSwap.id, evmPending.id] };
      setGlobal(global);
      mockReconcileBridge();

      await applySnapshot([newSwap, tonRow], false, ['ton']);

      expect(getAccountActivities().byId[goneSwap.id]).toBeUndefined();
      expect(getAccountActivities().pendingActivityIds).toEqual({ ethereum: [evmPending.id, newSwap.id] });
    });
  });

  it('applies the snapshot after a push that is still being reconciled', async () => {
    setGlobal(buildGlobal([]));
    mockReconcileBridge();
    let resolvePush!: (result: undefined) => void;
    (callApi as jest.Mock).mockReturnValueOnce(new Promise<undefined>((resolve) => {
      resolvePush = resolve;
    }));

    const push = getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      chain: 'ton',
      activities: [],
      pendingActivities: [pendingTransfer],
    }) as unknown as Promise<void>;
    const snapshot = applySnapshot([settledTransfer]);
    resolvePush(undefined);
    await Promise.all([push, snapshot]);

    const activities = getAccountActivities();
    expect(activities.byId[pendingTransfer.id]).toBeUndefined();
    expect(activities.idsMain).toEqual([settledTransfer.id]);
    expect(activities.pendingActivityIds).toEqual({});
  });
});

describe('activities that came while the subscription was away', () => {
  const OTHER_ACCOUNT_ID = 'account-2';
  const held = makeRawReceive({ id: 'held-hash', timestamp: 1_700_000_000_000 });

  function buildGlobalWithHistory(heldActivities: ApiActivity[] = [held]) {
    const global = buildGlobal(heldActivities);
    global.settings = { ...INITIAL_STATE.settings, canPlaySounds: true, areTinyTransfersHidden: false };
    global.accounts!.byId[OTHER_ACCOUNT_ID] = global.accounts!.byId[ACCOUNT_ID];
    global.byAccountId[OTHER_ACCOUNT_ID] = { activities: { byId: { [held.id]: held }, idsMain: [held.id] } };
    return global;
  }

  function applySnapshot(activities: ApiActivity[], accountId = ACCOUNT_ID) {
    return getActions().apiUpdate({
      type: 'initialAccountActivities', accountId, activities, hasMore: false,
    }) as unknown as Promise<void>;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (callApi as jest.Mock).mockResolvedValue(undefined);
  });

  it('announces a transfer received meanwhile', async () => {
    setGlobal(buildGlobalWithHistory());

    await applySnapshot([makeRawReceive({ id: 'fresh-hash', timestamp: Date.now() }), held]);

    expect(playIncomingTransactionSound).toHaveBeenCalledTimes(1);
  });

  it('announces nothing on the first load of the history', async () => {
    const global = buildGlobalWithHistory();
    global.byAccountId[ACCOUNT_ID] = {};
    setGlobal(global);

    await applySnapshot([makeRawReceive({ id: 'fresh-hash', timestamp: Date.now() }), held]);

    expect(playIncomingTransactionSound).not.toHaveBeenCalled();
  });

  it('announces nothing the account held before', async () => {
    const fresh = makeRawReceive({ id: 'fresh-hash', timestamp: Date.now() });
    setGlobal(buildGlobalWithHistory([fresh, held]));

    await applySnapshot([fresh, held]);

    expect(playIncomingTransactionSound).not.toHaveBeenCalled();
  });

  it('announces nothing to an account that is not open', async () => {
    setGlobal(buildGlobalWithHistory());

    await applySnapshot([makeRawReceive({ id: 'fresh-hash', timestamp: Date.now() }), held], OTHER_ACCOUNT_ID);
    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: OTHER_ACCOUNT_ID,
      activities: [makeRawReceive({ id: 'pushed-hash', timestamp: Date.now() })],
    }) as unknown as Promise<void>);

    expect(playIncomingTransactionSound).not.toHaveBeenCalled();
  });

  it('whitelists an NFT bought meanwhile, so that an unverified collection does not hide it', async () => {
    setGlobal(buildGlobalWithHistory());
    const nft: ApiNft = {
      chain: 'ton', interface: 'default', index: 0, address: 'EQ-bought-nft', isOnSale: false, isUnverified: true,
      metadata: {},
    };

    // For `nftTrade` the `isIncoming` flag shows the TONCOIN direction, so a purchase looks like an outgoing transfer
    await applySnapshot([makeRawReceive({ id: 'trade-hash', type: 'nftTrade', isIncoming: false, nft }), held]);

    expect(getGlobal().byAccountId[ACCOUNT_ID].whitelistedNftAddresses).toEqual([nft.address]);
  });

  it('keeps an NFT that a pending transfer of the snapshot sends', async () => {
    const nft: ApiNft = {
      chain: 'ton', interface: 'default', index: 0, address: 'EQ-sent-nft', isOnSale: false, metadata: {},
    };
    const global = buildGlobalWithHistory();
    global.byAccountId[ACCOUNT_ID].nfts = { byAddress: { [nft.address]: nft }, orderedAddresses: [nft.address] };
    setGlobal(global);

    await applySnapshot([makeRawReceive({ id: 'send-hash', isIncoming: false, status: 'pending', nft }), held]);

    expect(getGlobal().byAccountId[ACCOUNT_ID].nfts?.byAddress?.[nft.address]).toEqual(nft);
  });

  it('installs the card minted while the app was closed over the current one', async () => {
    const currentCard: ApiNft = {
      chain: 'ton', interface: 'default', index: 0, address: 'EQ-current-card', isOnSale: false,
      collectionAddress: MW_CARDS_COLLECTION, metadata: { mtwCardType: 'black' },
    };
    const card: ApiNft = {
      chain: 'ton', interface: 'default', index: 0, address: 'EQ-minted-card', isOnSale: false,
      collectionAddress: MW_CARDS_COLLECTION, metadata: { mtwCardType: 'silver' },
    };
    // The payment was sent a second after the held activity, and the card came a minute later
    const global = buildGlobalWithHistory();
    global.byAccountId[ACCOUNT_ID].cardMintSubmittedAt = 1_700_000_001_500;
    global.settings.byAccountId = { [ACCOUNT_ID]: { cardBackgroundNft: currentCard } };
    setGlobal(global);
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_700_000_100_000);

    await applySnapshot([makeRawReceive({ id: 'card-hash', nft: card, timestamp: 1_700_000_061_000 }), held]);
    now.mockRestore();

    expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(card);
  });
});

describe('address poisoning check', () => {
  const OTHER_ACCOUNT_ID = 'account-2';
  // The list shows only the first and the last characters of an address, which these two share
  const COUNTERPARTY_ADDRESS = 'EQCounterparty-real-address-WXYZ';
  const LOOKALIKE_ADDRESS = 'EQCounterparty-fake-address-WXYZ';

  beforeEach(() => {
    jest.clearAllMocks();
    clearPoisoningCache();
    (callApi as jest.Mock).mockResolvedValue(undefined);
    const global = buildGlobal([]);
    global.accounts!.byId[OTHER_ACCOUNT_ID] = global.accounts!.byId[ACCOUNT_ID];
    global.byAccountId[OTHER_ACCOUNT_ID] = {};
    setGlobal(global);
  });

  it.each(['initialAccountActivities', 'newActivities'] as const)(
    'learns no address from the %s of an account that is not open',
    async (type) => {
      // Dust from a lookalike, sent to the other account before the open one first dealt with the real address
      const dust = makeRawReceive({ id: 'dust-hash', fromAddress: LOOKALIKE_ADDRESS, timestamp: 1_700_000_000_000 });
      await (getActions().apiUpdate(type === 'initialAccountActivities'
        ? { type, accountId: OTHER_ACCOUNT_ID, activities: [dust], hasMore: false }
        : { type, accountId: OTHER_ACCOUNT_ID, activities: [dust] }) as unknown as Promise<void>);

      await (getActions().apiUpdate({
        type: 'newActivities',
        accountId: ACCOUNT_ID,
        activities: [makeRawReceive({
          id: 'payment-hash',
          isIncoming: false,
          toAddress: COUNTERPARTY_ADDRESS,
          timestamp: 1_700_000_100_000,
        })],
      }) as unknown as Promise<void>);

      expect(getIsTransactionWithPoisoning(makeRawReceive({ fromAddress: COUNTERPARTY_ADDRESS }))).toBe(false);
      expect(getIsTransactionWithPoisoning(makeRawReceive({ fromAddress: LOOKALIKE_ADDRESS }))).toBe(true);
    },
  );

  it('learns the history an account got before it was opened, as an imported wallet does', async () => {
    await (getActions().apiUpdate({
      type: 'initialActivities',
      accountId: OTHER_ACCOUNT_ID,
      chain: 'ton',
      mainActivities: [makeRawReceive({
        id: 'payment-hash',
        isIncoming: false,
        toAddress: COUNTERPARTY_ADDRESS,
        timestamp: 1_700_000_100_000,
      })],
      byTokenId: {},
    }) as unknown as Promise<void>);

    // An import opens the wallet without switching to it
    setGlobal({ ...getGlobal(), currentAccountId: OTHER_ACCOUNT_ID });
    await Promise.resolve();

    expect(getIsTransactionWithPoisoning(makeRawReceive({ fromAddress: LOOKALIKE_ADDRESS }))).toBe(true);
  });
});

describe('EVM NFT activity metadata', () => {
  it.each([
    { gallerySpam: true, activitySpam: undefined, provider: 'alchemy' },
    { gallerySpam: true, activitySpam: false, provider: 'alchemy' },
    { gallerySpam: false, activitySpam: true, provider: 'zerion' },
  ])('preserves gallery metadata and positive verdicts: %j', async ({ gallerySpam, activitySpam, provider }) => {
    const galleryNft: ApiNft = {
      chain: 'base', address: '0x000000000000888741b254d37e1b27128afeaabc/42', index: 1,
      interface: 'ERC1155', name: 'Gallery name', image: 'image', thumbnail: 'thumbnail',
      description: 'Gallery description', collectionAddress: 'collection', isOnSale: false,
      metadata: { attributes: [{ trait_type: 'Color', value: 'Blue' }] },
      isHidden: gallerySpam,
      spamInfo: { provider: 'alchemy', isSpam: gallerySpam, classifications: ['SpammyMetadata'] },
    };
    const global = buildGlobal([]);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [galleryNft.address]: galleryNft }, orderedAddresses: [galleryNft.address],
    };
    setGlobal(global);
    (callApi as jest.Mock).mockResolvedValue(undefined);

    await (getActions().apiUpdate({
      type: 'newActivities', accountId: ACCOUNT_ID, chain: 'base', pendingActivities: [],
      activities: [makeRawReceive({
        nft: {
          chain: 'base', address: galleryNft.address, index: 0, interface: 'ERC1155',
          name: 'Activity name', image: '', thumbnail: '', description: '', metadata: {}, isOnSale: false,
          isHidden: activitySpam === true, spamInfo: { provider: 'zerion', isSpam: activitySpam },
        },
      })],
    }) as unknown as Promise<void>);

    const storedNft = getGlobal().byAccountId[ACCOUNT_ID].nfts?.byAddress?.[galleryNft.address];
    expect(storedNft).toEqual({
      ...galleryNft, isHidden: true,
      spamInfo: provider === 'alchemy' ? galleryNft.spamInfo : { provider: 'zerion', isSpam: true },
    });
  });
});

describe('NFT trade visibility', () => {
  // For `nftTrade` the `isIncoming` flag shows the TONCOIN direction, so a purchase looks like an outgoing transfer
  function makeNftTrade(isBuying: boolean): ApiTransactionActivity {
    return makeRawReceive({
      id: 'nft-trade-hash',
      type: 'nftTrade',
      isIncoming: !isBuying,
      nft: {
        chain: 'ton',
        interface: 'default',
        index: 0,
        address: 'EQAglL_g6q2AhMK_BT9jN1F-8jBlv2pOI30vRkPluU9kcXgV',
        thumbnail: '',
        image: '',
        isOnSale: false,
        isUnverified: true,
        metadata: {},
      },
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (callApi as jest.Mock).mockResolvedValue(undefined);
    setGlobal(buildGlobal([]));
  });

  it('whitelists a bought NFT so an unverified collection does not hide it', async () => {
    const trade = makeNftTrade(true);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [trade],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    const accountState = getGlobal().byAccountId[ACCOUNT_ID];
    expect(accountState.nfts?.byAddress?.[trade.nft!.address]).toBeDefined();
    expect(accountState.whitelistedNftAddresses).toEqual([trade.nft!.address]);
  });

  it('does not whitelist a sold NFT', async () => {
    const trade = makeNftTrade(false);

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [trade],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    const accountState = getGlobal().byAccountId[ACCOUNT_ID];
    expect(accountState.nfts?.byAddress?.[trade.nft!.address]).toBeUndefined();
    expect(accountState.whitelistedNftAddresses).toBeUndefined();
  });
});

describe('My Wallet card auto-install', () => {
  function makeCard(address: string): ApiNft {
    return {
      chain: 'ton',
      interface: 'default',
      index: 0,
      address,
      thumbnail: '',
      image: '',
      isOnSale: false,
      collectionAddress: MW_CARDS_COLLECTION,
      metadata: { mtwCardType: 'silver' },
    };
  }

  async function receiveCard(card: ApiNft) {
    const activity = makeRawReceive({ id: `${card.address}-hash`, nft: card });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [activity],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    return activity;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (callApi as jest.Mock).mockResolvedValue(undefined);
    setGlobal(buildGlobal([]));
  });

  it('installs a received card on an account without a card and keeps the received activity', async () => {
    const card = makeCard('EQ-received-card');

    const activity = await receiveCard(card);

    expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(card);
    expect(getAccountActivities().byId[activity.id]).toBeDefined();
  });

  it('does not install a card that was received and then sent within the same batch', async () => {
    const card = makeCard('EQ-sent-card');
    const receive = makeRawReceive({ id: 'card-receive-hash', nft: card });
    const send = makeRawReceive({
      id: 'card-send-hash',
      isIncoming: false,
      nft: card,
      timestamp: receive.timestamp + 1,
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [send, receive],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toBeUndefined();
    expect(getGlobal().byAccountId[ACCOUNT_ID].nfts?.byAddress?.[card.address]).toBeUndefined();
  });

  it('installs a still owned card when a newer card from the same batch was sent', async () => {
    const ownedCard = makeCard('EQ-owned-card');
    const sentCard = makeCard('EQ-sent-card');
    const ownedCardReceive = makeRawReceive({ id: 'owned-card-receive-hash', nft: ownedCard });
    const sentCardReceive = makeRawReceive({
      id: 'sent-card-receive-hash',
      nft: sentCard,
      timestamp: ownedCardReceive.timestamp + 1,
    });
    const sentCardSend = makeRawReceive({
      id: 'sent-card-send-hash',
      isIncoming: false,
      nft: sentCard,
      timestamp: ownedCardReceive.timestamp + 2,
    });

    await (getActions().apiUpdate({
      type: 'newActivities',
      accountId: ACCOUNT_ID,
      activities: [sentCardSend, sentCardReceive, ownedCardReceive],
      pendingActivities: [],
      chain: 'ton',
    }) as unknown as Promise<void>);

    expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(ownedCard);
  });

  describe('with a card being minted', () => {
    const SUBMITTED_AT = 1_700_000_001_500;
    const currentCard = makeCard('EQ-current-card');

    beforeEach(() => {
      const global = getGlobal();
      setGlobal({
        ...global,
        settings: { ...global.settings, byAccountId: { [ACCOUNT_ID]: { cardBackgroundNft: currentCard } } },
        byAccountId: { [ACCOUNT_ID]: { ...global.byAccountId[ACCOUNT_ID], cardMintSubmittedAt: SUBMITTED_AT } },
      });
      jest.spyOn(Date, 'now').mockReturnValue(SUBMITTED_AT + 60 * 60 * 1000);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    function receive(activity: Partial<ApiTransactionActivity>) {
      return getActions().apiUpdate({
        type: 'newActivities',
        accountId: ACCOUNT_ID,
        activities: [makeRawReceive(activity)],
        pendingActivities: [],
        chain: 'ton',
      }) as unknown as Promise<void>;
    }

    it.each(['refund', 'delivery'])('waits for a visible delivery after a hidden %s on restart', async (kind) => {
      const hidden = makeRawReceive({
        id: 'hidden-copy',
        shouldHide: true,
        ...(kind === 'refund'
          ? { fromAddress: MINT_CARD_ADDRESS, comment: 'Refund' }
          : { nft: makeCard('EQ-hidden-card') }),
      });

      await restartWithStoredHistory([hidden]);

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(SUBMITTED_AT);
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);

      const mintedCard = makeCard('EQ-minted-card');
      await receiveCard(mintedCard);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('installs the minted card over the current one', async () => {
      const mintedCard = makeCard('EQ-minted-card');

      await receiveCard(mintedCard);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('ends the minting and keeps the current card when the minted card leaves in the same batch', async () => {
      const mintedCard = makeCard('EQ-minted-card');
      const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard });
      const send = makeRawReceive({
        id: 'minted-card-send-hash', isIncoming: false, nft: mintedCard, timestamp: delivery.timestamp + 1,
      });

      await (getActions().apiUpdate({
        type: 'newActivities',
        accountId: ACCOUNT_ID,
        activities: [send, delivery],
        pendingActivities: [],
        chain: 'ton',
      }) as unknown as Promise<void>);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('keeps waiting while the minted card is still on its way', async () => {
      await receive({ id: 'minted-card-hash', nft: makeCard('EQ-minted-card'), status: 'pending' });

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(SUBMITTED_AT);
    });

    it('keeps the current card when a card sent before the payment comes', async () => {
      // Ten minutes before the payment, beyond what a clock running ahead explains
      await receive({ id: 'old-card-hash', nft: makeCard('EQ-old-card'), timestamp: SUBMITTED_AT - 10 * 60 * 1000 });

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(SUBMITTED_AT);
    });

    function loadHistory(activities: ApiActivity[]) {
      return getActions().apiUpdate({
        type: 'initialAccountActivities',
        accountId: ACCOUNT_ID,
        activities,
        hasMore: false,
      }) as unknown as Promise<void>;
    }

    function setCardMintSubmittedAt(cardMintSubmittedAt: number | undefined) {
      const global = getGlobal();
      setGlobal({
        ...global,
        byAccountId: { [ACCOUNT_ID]: { ...global.byAccountId[ACCOUNT_ID], cardMintSubmittedAt } },
      });
    }

    // The app was closed while the activities came, and the cache restores the mint with them already stored
    async function restartWithStoredHistory(activities: ApiActivity[]) {
      setCardMintSubmittedAt(undefined);
      await loadHistory(activities);
      setCardMintSubmittedAt(SUBMITTED_AT);
      await loadHistory(activities);
    }

    it('installs the minted card that the history stored before a restart already holds', async () => {
      const mintedCard = makeCard('EQ-minted-card');

      await restartWithStoredHistory([makeRawReceive({ id: 'minted-card-hash', nft: mintedCard })]);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it.each(['nftAuctionStart', 'nftAuctionCancel'] as const)(
      'installs the minted card that the history shows in an %s after it came',
      async (type) => {
        const mintedCard = makeCard('EQ-minted-card');
        const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard });
        const auction = makeRawReceive({
          id: 'minted-card-auction-hash', isIncoming: false, nft: mintedCard, timestamp: delivery.timestamp + 1, type,
        });

        await restartWithStoredHistory([delivery, auction]);

        expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
        expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      },
    );

    it('installs the minted card that the history shows listed, with the hidden copy of its transfer', async () => {
      const mintedCard = makeCard('EQ-minted-card');
      const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard });
      const listing = makeRawReceive({
        id: 'minted-card-listing-hash',
        isIncoming: false,
        nft: mintedCard,
        timestamp: delivery.timestamp + 1,
        type: 'nftAuctionStart',
      });
      const hiddenCopy = makeRawReceive({
        id: 'minted-card-listing-copy-hash',
        isIncoming: false,
        nft: mintedCard,
        timestamp: delivery.timestamp + 1,
        shouldHide: true,
      });

      await restartWithStoredHistory([delivery, listing, hiddenCopy]);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('ends the minting and keeps the current card when the history shows the minted card sent away', async () => {
      const mintedCard = makeCard('EQ-minted-card');
      const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard });
      const send = makeRawReceive({
        id: 'minted-card-send-hash', isIncoming: false, nft: mintedCard, timestamp: delivery.timestamp + 1,
      });

      await restartWithStoredHistory([send, delivery]);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('installs the minted card that the history shows sent away before it came back', async () => {
      const mintedCard = makeCard('EQ-minted-card');
      const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard });
      const earlierSend = makeRawReceive({
        id: 'minted-card-earlier-send-hash', isIncoming: false, nft: mintedCard, timestamp: delivery.timestamp - 1,
      });

      await restartWithStoredHistory([delivery, earlierSend]);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('keeps the minting when the stored history holds no card or refund', async () => {
      await restartWithStoredHistory([makeRawReceive({ id: 'ton-hash' })]);

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(SUBMITTED_AT);
    });

    it('installs the minted card stamped minutes before the payment by a device clock running ahead', async () => {
      const mintedCard = makeCard('EQ-minted-card');

      await receive({ id: 'minted-card-hash', nft: mintedCard, timestamp: SUBMITTED_AT - 3 * 60 * 1000 });

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it.each([
      ['bought on a marketplace', { type: 'nftTrade' as const }],
      ['of a failed transfer', { status: 'failed' as const }],
    ])('keeps the current card when a card %s comes', async (_, overrides) => {
      await receive({ id: 'other-card-hash', nft: makeCard('EQ-other-card'), ...overrides });

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(SUBMITTED_AT);
    });

    it('stops waiting 24 hours after the payment and keeps the current card', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(SUBMITTED_AT + 24 * 60 * 60 * 1000);

      await receiveCard(makeCard('EQ-late-card'));

      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it.each([
      ['ends the minting when the mint address refunds', MINT_CARD_ADDRESS, undefined],
      ['keeps the minting when another address sends', 'EQ-another-sender', SUBMITTED_AT],
    ])('%s a USD₮ payment', async (_, fromAddress, cardMintSubmittedAt) => {
      await receive({
        id: 'refund-hash',
        fromAddress,
        normalizedAddress: fromAddress,
        tokenId: USDT_TOKEN_ID,
        amount: 19_940_000n,
        comment: 'Refund',
      });

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(cardMintSubmittedAt);
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
    });
  });
  describe('with a card paid for again soon after an earlier mint ended', () => {
    const PAID_AT = 1_700_000_100_000;
    const MINUTE = 60 * 1000;
    const currentCard = makeCard('EQ-current-card');
    const earlierCard = makeCard('EQ-earlier-card');
    const mintedCard = makeCard('EQ-minted-card');
    const earlierRefund = makeRefund('earlier-refund-hash', PAID_AT - 90 * 1000);
    const earlierDelivery = makeRawReceive({ id: 'earlier-card-hash', nft: earlierCard, timestamp: PAID_AT - MINUTE });

    let submitTransfer: jest.Mock;

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(PAID_AT);
      submitTransfer = jest.fn().mockResolvedValue({ activityId: 'payment' });
      (callApi as jest.Mock).mockImplementation((name: string, ...args: unknown[]) => {
        return name === 'submitTransfer' ? submitTransfer(...args) : Promise.resolve(undefined);
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    function makeRefund(id: string, timestamp: number) {
      return makeRawReceive({
        id,
        timestamp,
        fromAddress: MINT_CARD_ADDRESS,
        normalizedAddress: MINT_CARD_ADDRESS,
        tokenId: USDT_TOKEN_ID,
        amount: 19_940_000n,
        comment: 'Refund',
      });
    }

    function setUpWallet(history: ApiActivity[]) {
      const global = buildGlobal(history);
      setGlobal({
        ...global,
        currentMintCard: { state: MintCardState.Initial },
        settings: { ...global.settings, byAccountId: { [ACCOUNT_ID]: { cardBackgroundNft: currentCard } } },
        byAccountId: {
          [ACCOUNT_ID]: {
            ...global.byAccountId[ACCOUNT_ID],
            config: {
              cardsInfo: { gold: { all: 100, notMinted: 10, price: 19.99, tokenAddress: USDT_TOKEN_ID.slice(4) } },
            } as GlobalState['byAccountId'][string]['config'],
          },
        },
      });
    }

    async function pay() {
      getActions().startCardMinting({ type: 'gold', tokenId: USDT_TOKEN_ID, amount: 19_990_000n });
      await (getActions().submitMintCard(undefined) as unknown as Promise<void>);
    }

    function pushActivities(activities: ApiActivity[], pendingActivities: ApiActivity[] = []) {
      return getActions().apiUpdate({
        type: 'newActivities',
        accountId: ACCOUNT_ID,
        activities,
        pendingActivities,
        chain: 'ton',
      }) as unknown as Promise<void>;
    }

    function loadHistory(activities: ApiActivity[]) {
      return getActions().apiUpdate({
        type: 'initialAccountActivities',
        accountId: ACCOUNT_ID,
        activities,
        hasMore: false,
      }) as unknown as Promise<void>;
    }

    function expectMintPending() {
      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(PAID_AT);
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
    }

    it.each(['push', 'snapshot'])('installs a card finalized by %s after a confirmed preview', async (source) => {
      setUpWallet([earlierDelivery]);
      await pay();
      const delivery = makeRawReceive({ id: 'delivery', timestamp: PAID_AT + 3000, nft: mintedCard });
      await pushActivities([], [{ ...delivery, status: 'confirmed' }]);
      expectMintPending();

      if (source === 'push') {
        await pushActivities([delivery]);
      } else {
        await loadHistory([delivery, earlierDelivery]);
      }

      const global = getGlobal();
      expect(global.settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
      expect(global.byAccountId[ACCOUNT_ID].nfts?.byAddress?.[mintedCard.address]).toEqual(mintedCard);
      expect(global.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it.each(['batch', 'push', 'snapshot'])('keeps a later send when delivery finalizes by %s', async (source) => {
      setUpWallet([earlierDelivery]);
      await pay();
      const delivery = makeRawReceive({ id: 'delivery', timestamp: PAID_AT + 3000, nft: mintedCard });
      const send = makeRawReceive({ id: 'send', timestamp: PAID_AT + 4000, nft: mintedCard, isIncoming: false });
      const confirmed = { ...delivery, status: 'confirmed' as const };
      await pushActivities([], [confirmed]);

      if (source === 'batch') {
        await pushActivities([send, delivery]);
      } else {
        await pushActivities([send], [confirmed]);
        if (source === 'push') await pushActivities([delivery]);
        else await loadHistory([send, delivery, earlierDelivery]);
      }
      await pushActivities([delivery]);

      const global = getGlobal();
      expect(global.settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
      expect(global.byAccountId[ACCOUNT_ID].nfts?.byAddress?.[mintedCard.address]).toBeUndefined();
      expect(global.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('waits for its own refund after a refund of the earlier payment', async () => {
      setUpWallet([earlierRefund]);

      await pay();

      expect(submitTransfer).toHaveBeenCalledTimes(1);
      expectMintPending();

      // The stream repeats confirmed activities, for example after an account switch
      await pushActivities([earlierRefund]);

      expectMintPending();

      await pushActivities([makeRefund('refund-hash', PAID_AT + MINUTE)]);

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);
    });

    it('waits past an earlier refund that was pending at the payment and confirmed under another id', async () => {
      const earlierPaymentHash = 'earlier-payment-hash';
      const pendingRefund: ApiTransactionActivity = {
        ...makeRefund('pending-refund-id', PAID_AT - MINUTE),
        status: 'pending',
        externalMsgHashNorm: earlierPaymentHash,
      };
      setUpWallet([pendingRefund]);

      await pay();
      const confirmedRefund = makeRefund('confirmed-refund-id', PAID_AT - MINUTE);
      await pushActivities([{ ...confirmedRefund, externalMsgHashNorm: earlierPaymentHash }]);

      expectMintPending();

      await pushActivities([makeRefund('refund-hash', PAID_AT + MINUTE)]);

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('waits past an earlier pending refund stamped long before the payment and confirmed later', async () => {
      const earlierPaymentHash = 'earlier-payment-hash';
      const pendingRefund: ApiTransactionActivity = {
        ...makeRefund('pending-refund-id', PAID_AT - 10 * MINUTE),
        status: 'pending',
        externalMsgHashNorm: earlierPaymentHash,
      };
      setUpWallet([pendingRefund]);

      await pay();
      const confirmedRefund = makeRefund('confirmed-refund-id', PAID_AT - MINUTE);
      await pushActivities([{ ...confirmedRefund, externalMsgHashNorm: earlierPaymentHash }]);

      expectMintPending();
    });

    it('installs the card of a second tier, not the card of the first one delivered just before', async () => {
      setUpWallet([earlierDelivery]);

      await pay();
      await pushActivities([earlierDelivery]);

      expectMintPending();

      await pushActivities([makeRawReceive({ id: 'minted-card-hash', nft: mintedCard, timestamp: PAID_AT + MINUTE })]);

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
    });

    it('waits after a restart past the card and refund of earlier payments that the history holds', async () => {
      setUpWallet([earlierDelivery, earlierRefund]);
      await pay();

      // The cache restores the mint with the history stored before the restart
      await loadHistory([earlierDelivery, earlierRefund]);

      expectMintPending();

      const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard, timestamp: PAID_AT + MINUTE });
      await loadHistory([delivery, earlierDelivery, earlierRefund]);

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
    });

    it('installs the minted card that comes while the payment is sent', async () => {
      setUpWallet([earlierRefund]);
      const sent = new Deferred<{ activityId: string }>();
      submitTransfer.mockReturnValueOnce(sent.promise);

      getActions().startCardMinting({ type: 'gold', tokenId: USDT_TOKEN_ID, amount: 19_990_000n });
      const submitted = getActions().submitMintCard(undefined) as unknown as Promise<void>;
      await pushActivities([makeRawReceive({ id: 'minted-card-hash', nft: mintedCard, timestamp: PAID_AT + MINUTE })]);

      // Without a mint waiting, the card is no more than received, and the current card stays
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(currentCard);

      sent.resolve({ activityId: 'payment' });
      await submitted;

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
    });

    it('installs the minted card stamped minutes before the payment by a device clock running ahead', async () => {
      setUpWallet([earlierRefund]);

      await pay();
      // Not in the history when the payment was sent
      const delivery = makeRawReceive({ id: 'minted-card-hash', nft: mintedCard, timestamp: PAID_AT - 3 * MINUTE });
      await pushActivities([delivery]);

      expect(getGlobal().byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      expect(getGlobal().settings.byAccountId[ACCOUNT_ID]?.cardBackgroundNft).toEqual(mintedCard);
    });
  });
});

describe('Outgoing NFT activity', () => {
  const NFT: ApiNft = {
    chain: 'ton',
    interface: 'default',
    index: 0,
    address: 'EQAglL_g6q2AhMK_BT9jN1F-8jBlv2pOI30vRkPluU9kcXgV',
    isOnSale: false,
    metadata: {},
  };

  function applyActivities(activities: ApiTransactionActivity[]) {
    return getActions().apiUpdate({
      type: 'newActivities', accountId: ACCOUNT_ID, activities, pendingActivities: [], chain: 'ton',
    }) as unknown as Promise<void>;
  }

  function selectStoredNft() {
    return getGlobal().byAccountId[ACCOUNT_ID].nfts?.byAddress?.[NFT.address];
  }

  async function applyOutgoingNft(isStoredOnSale: boolean, type?: ApiTransactionActivity['type']) {
    const global = buildGlobal([]);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT.address]: { ...NFT, isOnSale: isStoredOnSale } },
      orderedAddresses: [NFT.address],
    };
    setGlobal(global);

    // `isIncoming` of `nftTrade` shows the TONCOIN direction, so a sale is incoming
    await applyActivities([makeRawReceive({ id: 'nft-out-hash', type, isIncoming: type === 'nftTrade', nft: NFT })]);

    return selectStoredNft();
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (callApi as jest.Mock).mockResolvedValue(undefined);
  });

  it('removes a sent NFT', async () => {
    expect(await applyOutgoingNft(false)).toBeUndefined();
  });

  it('keeps an NFT after a failed outgoing transfer', async () => {
    const global = buildGlobal([]);
    global.byAccountId[ACCOUNT_ID].nfts = {
      byAddress: { [NFT.address]: NFT },
      orderedAddresses: [NFT.address],
    };
    setGlobal(global);

    await applyActivities([makeRawReceive({
      id: 'failed-nft-out-hash', status: 'failed', isIncoming: false, nft: NFT,
    })]);

    expect(selectStoredNft()).toBe(NFT);
  });

  it('keeps an NFT that `nftPutUpForSale` has already marked as listed', async () => {
    expect(await applyOutgoingNft(true)).toMatchObject({ isOnSale: true });
  });

  it('removes a sold NFT even though it is on sale', async () => {
    expect(await applyOutgoingNft(true, 'nftTrade')).toBeUndefined();
  });

  it('lets the newest transfer decide and ignores a repeated old one', async () => {
    const sent = makeRawReceive({ id: 'nft-sent-hash', timestamp: 1, isIncoming: false, nft: NFT });
    const received = makeRawReceive({ id: 'nft-received-hash', timestamp: 2, isIncoming: true, nft: NFT });
    setGlobal(buildGlobal([]));

    // A sent NFT that has come back within one batch, which lists the newest activity first
    await applyActivities([received, sent]);
    expect(selectStoredNft()).toBeDefined();

    await applyActivities([sent]);
    expect(selectStoredNft()).toBeDefined();
  });

  it('keeps a domain after its renewal', async () => {
    expect(await applyOutgoingNft(false, 'dnsRenew')).toBeDefined();
  });

  it('keeps an NFT put up for auction and updates its sale state', async () => {
    expect(await applyOutgoingNft(false, 'nftAuctionStart')).toMatchObject({ isOnSale: true });

    await applyActivities([makeRawReceive({
      id: 'nft-auction-cancel-hash', type: 'nftAuctionCancel', isIncoming: false, nft: NFT,
    })]);
    expect(selectStoredNft()).toMatchObject({ isOnSale: false });
  });
});
