import type { ApiUpdate } from '../types';
import type {
  AccountInitData,
  BackendTransportPushEventMap,
  TransportAccountSubscription,
  TransportToken,
} from './types';

import { updateTokens } from '../common/tokens';

import { BackendTransportSdk } from './BackendTransportSdk';

type PushListeners = {
  [E in keyof BackendTransportPushEventMap]?: (update: BackendTransportPushEventMap[E]) => void;
};

/** The last listener of each event, to push to one subscription */
const mockPushListeners: PushListeners = {};
const mockListenersByEvent = new Map<string, Set<(update: any) => void>>();
const mockConnectListeners = new Set<NoneToVoidFunction>();

/** Pushes an event from the backend to every listener of it */
function pushFromBackend<E extends keyof BackendTransportPushEventMap>(
  event: E,
  update: BackendTransportPushEventMap[E],
) {
  for (const listener of mockListenersByEvent.get(event) ?? []) listener(update);
}

const mockSocket = {
  ensureConnected: jest.fn().mockResolvedValue(undefined),
  onPush: jest.fn((event: keyof PushListeners, listener: (update: any) => void) => {
    mockPushListeners[event] = listener;
    if (!mockListenersByEvent.has(event)) mockListenersByEvent.set(event, new Set());
    mockListenersByEvent.get(event)!.add(listener);
    return () => {
      mockListenersByEvent.get(event)!.delete(listener);
    };
  }),
  onConnect: jest.fn((listener: NoneToVoidFunction) => {
    mockConnectListeners.add(listener);
    return () => {
      mockConnectListeners.delete(listener);
    };
  }),
  onDisconnect: jest.fn(() => () => {}),
  subscribe: jest.fn().mockResolvedValue({}),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
  request: jest.fn().mockResolvedValue(undefined),
};

jest.mock('./socket', () => ({
  BackendTransportSocket: jest.fn(() => mockSocket),
}));

// The whole token cache is loaded by the module, and no push of these tests names a token it holds
jest.mock('../common/tokens', () => ({
  getTokenById: jest.fn(),
  sendUpdateTokens: jest.fn(),
  updateTokens: jest.fn().mockResolvedValue(undefined),
}));

const ACCOUNT_ID = '0-mainnet';
const SCOPE: TransportAccountSubscription = {
  accountId: ACCOUNT_ID,
  wallets: [{ chain: 'ton', address: 'UQTonWallet' }],
};

const ACTIVITIES_PUSH: BackendTransportPushEventMap['activities'] = {
  type: 'newActivities',
  accountId: ACCOUNT_ID,
  chain: 'ton',
  activities: [],
};
const BALANCES_PUSH: BackendTransportPushEventMap['balances'] = {
  type: 'updateBalances',
  accountId: ACCOUNT_ID,
  chain: 'ton',
  balances: {},
};
const NFTS_PUSH: BackendTransportPushEventMap['nfts'] = {
  accountId: ACCOUNT_ID,
  chain: 'ton',
  nfts: [],
  removedAddresses: ['EQGivenAwayNft'],
};

const OFF_CATALOG_TOKEN: TransportToken = {
  name: 'Jetton',
  symbol: 'JET',
  tokenId: 'ton-eqjetton',
  decimals: 9,
  chain: 'ton',
};

const SNAPSHOT: AccountInitData = {
  accountId: ACCOUNT_ID,
  balancesByChain: {},
  nftsByChain: {},
  activities: { activities: [], hasMore: false },
};

const flushAsyncWork = () => new Promise<void>((resolve) => {
  setTimeout(resolve, 0);
});

/** The connection to the backend comes back, as after a network outage */
function reconnect() {
  for (const listener of mockConnectListeners) listener();
}

function createGate() {
  let open!: NoneToVoidFunction;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

beforeEach(() => {
  mockConnectListeners.clear();
  mockListenersByEvent.clear();
});

describe('BackendTransportSdk.subscribe', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();

  const getUpdateTypes = () => onUpdate.mock.calls.map(([update]) => update.type);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('applies an activity push, and the pushes that came after it, once the subscriber lets it through', async () => {
    const gate = createGate();
    new BackendTransportSdk('mainnet').subscribe(SCOPE, {
      onUpdate,
      onBeforeActivitiesPush: () => gate.promise,
    });
    await flushAsyncWork();

    mockPushListeners.activities!(ACTIVITIES_PUSH);
    mockPushListeners.balances!(BALANCES_PUSH);
    await flushAsyncWork();

    expect(onUpdate).not.toHaveBeenCalled();

    gate.open();
    await flushAsyncWork();

    expect(getUpdateTypes()).toEqual(['newActivities', 'updateBalances']);
  });

  it('tells the subscriber when each subscribe starts, after the snapshot of the one before', async () => {
    const applied: string[] = [];
    new BackendTransportSdk('mainnet').subscribe(SCOPE, {
      onUpdate,
      onSubscribe: () => applied.push('subscribe'),
      onInit: () => {
        applied.push('snapshot');
      },
    });
    await flushAsyncWork();

    reconnect();
    await flushAsyncWork();

    expect(applied).toEqual(['subscribe', 'snapshot', 'subscribe', 'snapshot']);
  });

  it('hands the subscriber the NFT pushes of its account, after the snapshot they follow', async () => {
    const snapshot = createGate();
    const onNftsPush = jest.fn();
    new BackendTransportSdk('mainnet').subscribe(SCOPE, {
      onUpdate,
      onInit: () => snapshot.promise,
      onNftsPush,
    });
    await flushAsyncWork();

    pushFromBackend('nfts', NFTS_PUSH);
    pushFromBackend('nfts', { ...NFTS_PUSH, accountId: '1-mainnet' });
    await flushAsyncWork();

    expect(onNftsPush).not.toHaveBeenCalled();

    snapshot.open();
    await flushAsyncWork();

    expect(onNftsPush.mock.calls).toEqual([[NFTS_PUSH]]);
  });

  it.each([
    ['balances', BALANCES_PUSH],
    ['activities', ACTIVITIES_PUSH],
  ] as const)('drops the %s of a push whose new tokens were being cached when the subscription was destroyed', async (
    event,
    push,
  ) => {
    const caching = createGate();
    jest.mocked(updateTokens).mockReturnValueOnce(caching.promise);
    const subscription = new BackendTransportSdk('mainnet').subscribe(SCOPE, { onUpdate });
    await flushAsyncWork();

    pushFromBackend(event, { ...push, tokens: { [OFF_CATALOG_TOKEN.tokenId]: OFF_CATALOG_TOKEN } });
    await flushAsyncWork();
    subscription.destroy();
    caching.open();
    await flushAsyncWork();

    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('drops an activity push the subscription was destroyed while holding', async () => {
    const gate = createGate();
    const subscription = new BackendTransportSdk('mainnet').subscribe(SCOPE, {
      onUpdate,
      onBeforeActivitiesPush: () => gate.promise,
    });
    await flushAsyncWork();

    mockPushListeners.activities!(ACTIVITIES_PUSH);
    await flushAsyncWork();
    subscription.destroy();
    gate.open();
    await flushAsyncWork();

    expect(onUpdate).not.toHaveBeenCalled();
  });
});

describe('BackendTransportSdk.refreshHeldActivities', () => {
  const PARAMS = { accountId: ACCOUNT_ID, activityIds: ['2078::backend-swap', 'journal-1::backend-perps'] };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('names the held activities to the backend only once the account is subscribed there', async () => {
    const subscribed = createGate();
    mockSocket.subscribe.mockReturnValueOnce(subscribed.promise.then(() => ({})));
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate: jest.fn() });

    const request = sdk.refreshHeldActivities(PARAMS);
    await flushAsyncWork();
    // The backend has no feed of the account to push the rows through yet
    expect(mockSocket.request).not.toHaveBeenCalled();

    subscribed.open();
    await request;

    expect(mockSocket.request).toHaveBeenCalledWith('refreshHeldActivities', PARAMS);
  });
});

describe('BackendTransportSdk.refreshWallet', () => {
  const PARAMS = { accountId: ACCOUNT_ID, chain: 'ton' as const };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('asks the backend to read the wallet again only once the account is subscribed there', async () => {
    const subscribed = createGate();
    mockSocket.subscribe.mockReturnValueOnce(subscribed.promise.then(() => SNAPSHOT));
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate: jest.fn() });

    const request = sdk.refreshWallet(PARAMS);
    await flushAsyncWork();
    // The backend knows the wallets of the account from its subscription only
    expect(mockSocket.request).not.toHaveBeenCalled();

    subscribed.open();
    await request;

    expect(mockSocket.request).toHaveBeenCalledWith('refreshWallet', PARAMS);
  });
});

describe('BackendTransportSdk chain events', () => {
  const OTHER_ACCOUNT_ID = '1-mainnet';

  beforeEach(() => {
    jest.clearAllMocks();
    mockListenersByEvent.clear();
  });

  it('gives a TON event to the listener of its account, until the listener stops', () => {
    const sdk = new BackendTransportSdk('mainnet');
    const onAccount = jest.fn();
    const stop = sdk.ton.onEvent(ACCOUNT_ID, 'account', onAccount);

    pushFromBackend('ton:account', { accountId: OTHER_ACCOUNT_ID, domain: 'other.ton', isInitialized: true });
    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: 'wallet.ton', isInitialized: true });
    stop();
    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: false, isInitialized: true });

    expect(onAccount.mock.calls).toEqual([
      [{ accountId: ACCOUNT_ID, domain: 'wallet.ton', isInitialized: true }],
    ]);
  });

  it('gives a TON event of a subscribed account after the snapshot it follows', async () => {
    const snapshot = createGate();
    const applied: string[] = [];
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, {
      onUpdate: jest.fn(),
      onInit: () => snapshot.promise.then(() => {
        applied.push('snapshot');
      }),
    });
    sdk.ton.onEvent(ACCOUNT_ID, 'account', ({ domain }) => applied.push(`domain ${domain}`));
    await flushAsyncWork();

    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: 'wallet.ton', isInitialized: true });
    await flushAsyncWork();
    expect(applied).toEqual([]);

    snapshot.open();
    await flushAsyncWork();
    expect(applied).toEqual(['snapshot', 'domain wallet.ton']);
  });

  it('gives no TON event that waited for a snapshot to a listener that stopped meanwhile', async () => {
    const snapshot = createGate();
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate: jest.fn(), onInit: () => snapshot.promise });
    const onAccount = jest.fn();
    const stop = sdk.ton.onEvent(ACCOUNT_ID, 'account', onAccount);
    await flushAsyncWork();

    pushFromBackend('ton:account', { accountId: ACCOUNT_ID, domain: 'wallet.ton', isInitialized: true });
    stop();
    snapshot.open();
    await flushAsyncWork();

    expect(onAccount).not.toHaveBeenCalled();
  });
});

describe('BackendTransportSdk snapshot that a chain failed', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();
  const PARTIAL_SNAPSHOT: AccountInitData = { ...SNAPSHOT, failedChains: ['ton'] };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is applied, and the account subscribed again ever later until a snapshot carries every chain', async () => {
    mockSocket.subscribe
      .mockResolvedValueOnce(PARTIAL_SNAPSHOT)
      .mockResolvedValueOnce(PARTIAL_SNAPSHOT)
      .mockResolvedValueOnce(SNAPSHOT);
    const onInit = jest.fn();
    new BackendTransportSdk('mainnet').subscribe(SCOPE, { onUpdate, onInit });

    await jest.advanceTimersByTimeAsync(1_999);
    expect(onInit.mock.calls).toEqual([[PARTIAL_SNAPSHOT]]);

    await jest.advanceTimersByTimeAsync(1);
    expect(mockSocket.subscribe).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(3_999);
    expect(mockSocket.subscribe).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(1);
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(mockSocket.subscribe).toHaveBeenCalledTimes(3);
    expect(onInit.mock.calls).toEqual([[PARTIAL_SNAPSHOT], [PARTIAL_SNAPSHOT], [SNAPSHOT]]);
  });

  it('is no longer retried once the subscription is destroyed', async () => {
    mockSocket.subscribe.mockResolvedValueOnce(PARTIAL_SNAPSHOT);
    const subscription = new BackendTransportSdk('mainnet').subscribe(SCOPE, { onUpdate });
    await jest.advanceTimersByTimeAsync(0);

    subscription.destroy();
    await jest.advanceTimersByTimeAsync(10 * 60_000);

    expect(mockSocket.subscribe).toHaveBeenCalledTimes(1);
  });
});

describe('BackendTransportSdk subscriptions of one account', () => {
  const ACTIVE_SCOPE: TransportAccountSubscription = { ...SCOPE, isActive: true };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('leave the subscribe to the latest one, as the backend keeps the subscribe that came last', async () => {
    const sdk = new BackendTransportSdk('mainnet');
    // The account the user opens is subscribed as the active one before its inactive subscription is destroyed
    sdk.subscribe(SCOPE, { onUpdate: jest.fn() });
    sdk.subscribe(ACTIVE_SCOPE, { onUpdate: jest.fn() });
    await flushAsyncWork();
    mockSocket.subscribe.mockClear();

    reconnect();
    await flushAsyncWork();

    expect(mockSocket.subscribe.mock.calls).toEqual([[ACTIVE_SCOPE]]);
  });

  it('leave a failed subscribe of an earlier one unretried once a later one exists', async () => {
    jest.useFakeTimers();
    mockSocket.subscribe.mockRejectedValueOnce(new Error('Backend transport subscribe failed'));
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate: jest.fn() });
    await jest.advanceTimersByTimeAsync(0);
    sdk.subscribe(ACTIVE_SCOPE, { onUpdate: jest.fn() });

    await jest.advanceTimersByTimeAsync(60_000);
    jest.useRealTimers();

    expect(mockSocket.subscribe.mock.calls).toEqual([[SCOPE], [ACTIVE_SCOPE]]);
  });
});
