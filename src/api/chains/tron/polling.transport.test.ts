import type { BackendTransportPushEventMap } from '../../transport/types';
import type { ApiAccountWithChain, ApiUpdate } from '../../types';

import { setIsBackendTransportEnabled } from '../../transport/config';
import { setupActivePolling } from './polling';

const mockListenersByEvent = new Map<string, Set<(update: any) => void>>();

/** Stands for the connection to the backend: the tests push the events the backend sends through it */
const mockSocket = {
  onPush: jest.fn((event: string, listener: (update: any) => void) => {
    if (!mockListenersByEvent.has(event)) mockListenersByEvent.set(event, new Set());
    mockListenersByEvent.get(event)!.add(listener);
    return () => {
      mockListenersByEvent.get(event)!.delete(listener);
    };
  }),
  onDisconnect: jest.fn(() => () => {}),
};

jest.mock('../../transport/socket', () => ({
  BackendTransportSocket: jest.fn(() => mockSocket),
}));

const ACCOUNT_ID = '0-tron-mainnet';
const ACCOUNT = {
  type: 'mnemonic',
  byChain: { tron: { address: 'TTronWallet' } },
} as unknown as ApiAccountWithChain<'tron'>;

function pushFromBackend<E extends keyof BackendTransportPushEventMap>(
  event: E,
  update: BackendTransportPushEventMap[E],
) {
  for (const listener of mockListenersByEvent.get(event) ?? []) listener(update);
}

describe('TRON polling under the backend transport', () => {
  const onUpdate = jest.fn<void, [ApiUpdate]>();

  beforeEach(() => {
    jest.clearAllMocks();
    mockListenersByEvent.clear();
    setIsBackendTransportEnabled(true);
  });

  afterEach(() => {
    setIsBackendTransportEnabled(false);
  });

  it('shows whether the wallet is a multisig as the backend sends it, until the polling stops', () => {
    const stop = setupActivePolling(ACCOUNT_ID, ACCOUNT, onUpdate, jest.fn(), {});

    pushFromBackend('tron:account', { accountId: ACCOUNT_ID, isMultisig: true });
    stop();
    pushFromBackend('tron:account', { accountId: ACCOUNT_ID, isMultisig: false });

    expect(onUpdate.mock.calls).toEqual([
      [{ type: 'updateAccount', accountId: ACCOUNT_ID, chain: 'tron', isMultisig: true }],
    ]);
  });
});
