import type { ApiUpdate } from '../types';
import type { AccountInitData, TransportAccountSubscription } from './types';

import { BackendTransportSdk } from './BackendTransportSdk';

type Listener = (...args: any[]) => void;
type Ack = (err: Error | undefined, response?: unknown) => void;
type ServerHandler = (event: string, payload: any) => unknown;

/**
 * Stands for socket.io-client. A socket the app connected stays `active` and comes back by itself when the network
 * does, as the real one reconnects; it emits `connect_error` while the network is down. An emit made while the
 * socket is down is buffered and sent once it is up again, and its acknowledgement times out as the real one does.
 */
class MockNetwork {
  isUp = true;
  sockets: MockSocket[] = [];
  /** What the backend received, in order */
  received: string[] = [];
  handle: ServerHandler = defaultServer;

  drop() {
    this.isUp = false;
    for (const socket of this.sockets) socket.lose();
  }

  restore() {
    this.isUp = true;
    for (const socket of this.sockets) socket.reconnectIfActive();
  }
}

class MockSocket {
  connected = false;
  active = false;
  #listeners = new Map<string, Set<Listener>>();
  #buffer: { event: string; payload: unknown; ack: Ack }[] = [];

  constructor(private network: MockNetwork) {
    network.sockets.push(this);
  }

  on(event: string, listener: Listener) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event)!.add(listener);
    return this;
  }

  off(event: string, listener: Listener) {
    this.#listeners.get(event)?.delete(listener);
    return this;
  }

  removeAllListeners() {
    this.#listeners.clear();
    return this;
  }

  connect() {
    this.active = true;
    setTimeout(() => {
      if (this.network.isUp) this.#open();
      else this.#fire('connect_error', new Error('xhr poll error'));
    }, 0);
    return this;
  }

  disconnect() {
    this.active = false;
    if (this.connected) {
      this.connected = false;
      this.#fire('disconnect', 'io client disconnect');
    }
    return this;
  }

  timeout(timeoutMs: number) {
    return {
      emitWithAck: (event: string, payload: unknown) => new Promise((resolve, reject) => {
        let isSettled = false;
        const settle: Ack = (err, response) => {
          if (isSettled) return;
          isSettled = true;
          if (err) reject(err);
          else resolve(response);
        };
        setTimeout(() => settle(new Error('operation has timed out')), timeoutMs);
        if (this.connected) this.#send(event, payload, settle);
        else this.#buffer.push({ event, payload, ack: settle });
      }),
    };
  }

  /** Pushes an event from the backend */
  push(event: string, payload: unknown) {
    if (this.connected) this.#fire(event, payload);
  }

  lose() {
    if (!this.connected) return;
    this.connected = false;
    this.#fire('disconnect', 'transport close');
  }

  reconnectIfActive() {
    if (this.active && !this.connected) setTimeout(() => this.#open(), 0);
  }

  #open() {
    if (this.connected || !this.active || !this.network.isUp) return;
    this.connected = true;
    for (const { event, payload, ack } of this.#buffer.splice(0)) this.#send(event, payload, ack);
    this.#fire('connect');
  }

  #send(event: string, payload: any, ack: Ack) {
    this.network.received.push(event === 'rpc' ? `rpc:${payload.method}` : event);
    void Promise.resolve(this.network.handle(event, payload)).then((response) => {
      if (this.connected) ack(undefined, response);
    });
  }

  #fire(event: string, ...args: unknown[]) {
    for (const listener of [...(this.#listeners.get(event) ?? [])]) listener(...args);
  }
}

const mockNetwork = new MockNetwork();

jest.mock('socket.io-client', () => ({
  io: () => new MockSocket(mockNetwork),
}));

// The app headers come from the environment the app sets up at start
jest.mock('../common/backend', () => ({
  addBackendHeadersToSocketUrl: () => undefined,
}));

// The sidecars are applied by a module that loads the whole token cache
jest.mock('./sidecar', () => ({
  applyBalancesPush: (update: ApiUpdate, onUpdate: (update: ApiUpdate) => void) => onUpdate(update),
  applyActivitiesPush: (update: ApiUpdate, onUpdate: (update: ApiUpdate) => void) => onUpdate(update),
}));

const ACCOUNT_ID = '0-mainnet';
const SCOPE: TransportAccountSubscription = {
  accountId: ACCOUNT_ID,
  wallets: [{ chain: 'ton', address: 'UQTonWallet' }],
};
const INIT_DATA: AccountInitData = {
  accountId: ACCOUNT_ID,
  balancesByChain: {},
  nftsByChain: {},
  activities: { activities: [], hasMore: false },
};

function defaultServer(event: string) {
  if (event === 'subscribe') return { ok: true, initData: INIT_DATA };
  return { ok: true, result: undefined };
}

function createGate() {
  let open!: NoneToVoidFunction;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const pushBalances = () => {
  for (const socket of mockNetwork.sockets) {
    socket.push('balances', { type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ton', balances: {} });
  }
};

describe('BackendTransportSdk connection', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();
  const onInit = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Object.assign(mockNetwork, { isUp: true, sockets: [], received: [], handle: defaultServer });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps the subscription of an account through a request made while the connection is down', async () => {
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate, onInit });
    await jest.advanceTimersByTimeAsync(0);
    expect(onInit).toHaveBeenCalledTimes(1);

    mockNetwork.drop();
    const request = sdk.getAssetsPrices();
    await jest.advanceTimersByTimeAsync(1_000);
    mockNetwork.restore();
    await jest.advanceTimersByTimeAsync(1_000);
    await request;

    expect(onInit).toHaveBeenCalledTimes(2);
    pushBalances();
    await jest.advanceTimersByTimeAsync(0);
    expect(onUpdate.mock.calls.map(([update]) => update.type)).toEqual(['updateBalances']);
  });

  it('applies the snapshot of a wallet the backend takes 45 seconds to build, subscribing it once', async () => {
    mockNetwork.handle = async (event) => {
      if (event === 'subscribe') await new Promise((resolve) => setTimeout(resolve, 45_000));
      return defaultServer(event);
    };
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate, onInit });
    await jest.advanceTimersByTimeAsync(50_000);

    expect(onInit).toHaveBeenCalledTimes(1);
    expect(mockNetwork.received.filter((event) => event === 'subscribe')).toHaveLength(1);
  });

  it('subscribes an account once the connection comes up when it started without one', async () => {
    mockNetwork.isUp = false;
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate, onInit });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(onInit).not.toHaveBeenCalled();

    mockNetwork.restore();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(onInit).toHaveBeenCalledTimes(1);
  });

  it('subscribes an account again when the backend did not acknowledge its resubscribe', async () => {
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate, onInit });
    await jest.advanceTimersByTimeAsync(0);

    let isRefusing = true;
    mockNetwork.handle = (event, payload) => {
      if (event === 'subscribe' && isRefusing) {
        isRefusing = false;
        return { ok: false, error: 'snapshot failed' };
      }
      return defaultServer(event);
    };
    mockNetwork.drop();
    mockNetwork.restore();
    await jest.advanceTimersByTimeAsync(60_000);

    expect(mockNetwork.received.filter((event) => event === 'subscribe')).toHaveLength(3);
    expect(onInit).toHaveBeenCalledTimes(2);
  });

  it('sends a request of an account after the account is subscribed again on a new connection', async () => {
    const sdk = new BackendTransportSdk('mainnet');
    sdk.subscribe(SCOPE, { onUpdate, onInit });
    await jest.advanceTimersByTimeAsync(0);

    const subscribed = createGate();
    mockNetwork.handle = async (event) => {
      if (event === 'subscribe') await subscribed.promise;
      return event === 'subscribe' ? defaultServer(event) : { ok: true, result: { activities: [], hasMore: false } };
    };
    mockNetwork.drop();
    mockNetwork.restore();
    await jest.advanceTimersByTimeAsync(0);
    mockNetwork.received.length = 0;

    const request = sdk.fetchActivitySlice({ accountId: ACCOUNT_ID, limit: 10 });
    await jest.advanceTimersByTimeAsync(1_000);
    // The backend knows the wallets of the account only from its subscription on this connection
    expect(mockNetwork.received).toEqual([]);

    subscribed.open();
    await jest.advanceTimersByTimeAsync(0);
    await request;

    expect(mockNetwork.received).toEqual(['rpc:fetchActivitySlice']);
  });
});

describe('BackendTransportSdk disconnect', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Object.assign(mockNetwork, { isUp: false, sockets: [], received: [], handle: defaultServer });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('fails at once a request that waits for a connection never made, once the transport is closed', async () => {
    const sdk = new BackendTransportSdk('mainnet');
    const request = sdk.getAssetsPrices();
    const onSettled = jest.fn();
    request.catch(onSettled);
    await jest.advanceTimersByTimeAsync(1_000);

    sdk.disconnect();
    await jest.advanceTimersByTimeAsync(0);

    expect(onSettled).toHaveBeenCalledTimes(1);
    await expect(request).rejects.toThrow();
  });
});
