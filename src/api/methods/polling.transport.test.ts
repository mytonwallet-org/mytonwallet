import type { ApiAccountAny, ApiActivity, ApiActivityTimestamps, ApiUpdate } from '../types';

const mockSetupActivePolling = jest.fn((
  _accountId: string,
  _account?: ApiAccountAny,
  _onUpdate?: (update: ApiUpdate) => void,
  _onUpdatingStatusChange?: unknown,
  _newestActivityTimestamps?: ApiActivityTimestamps,
) => jest.fn());
const mockSetupInactivePolling = jest.fn((_accountId: string) => jest.fn());
const mockSetupTransportConnection = jest.fn((_accountId: string) => jest.fn());
const mockDisconnectBackendTransport = jest.fn();
const mockCallBackendGet = jest.fn();
const mockGetItem = jest.fn();

jest.mock('../../config', () => ({
  ...jest.requireActual('../../config'), NO_EXTRA_FEATURES: true,
}));
jest.mock('../chains', () => ({
  __esModule: true,
  default: { ton: { setupActivePolling: mockSetupActivePolling, setupInactivePolling: mockSetupInactivePolling } },
}));
jest.mock('../common/addresses', () => ({ tryUpdateKnownAddresses: jest.fn() }));
jest.mock('../common/backend', () => ({
  callBackendGet: (...args: unknown[]) => mockCallBackendGet(...args), callBackendPost: jest.fn(),
}));
jest.mock('../common/polling/utils', () => ({ pollingLoop: () => ({ poll: jest.fn(), stop: jest.fn() }) }));
jest.mock('../common/tokens', () => ({
  fetchNonBackendTokenDetails: jest.fn().mockResolvedValue([]), loadTokensCache: jest.fn(),
  pauseTokenUpdates: jest.fn(), resumeTokenUpdates: jest.fn(), sendUpdateTokens: jest.fn(),
  tokensPreload: { promise: Promise.resolve() }, updateTokens: jest.fn(), updateTokensFromBackend: jest.fn(),
}));
jest.mock('../storages', () => ({
  storage: {
    getItem: (...args: unknown[]) => mockGetItem(...args),
  },
}));
jest.mock('../transport', () => ({
  ...jest.requireActual('../transport'),
  setupTransportConnection: mockSetupTransportConnection,
  disconnectBackendTransport: mockDisconnectBackendTransport,
}));
jest.mock('./preload', () => ({ resolveDataPreloadPromise: jest.fn() }));

const ACTIVE_ID = '0-ton-mainnet';
const OTHER_ID = '1-ton-mainnet';
const account: ApiAccountAny = {
  type: 'mnemonic',
  byChain: { ton: { address: 'EQwallet' } },
} as unknown as ApiAccountAny;

type Polling = typeof import('./polling');
let polling: Polling;

beforeEach(async () => {
  jest.resetModules();
  jest.clearAllMocks();
  // `initPolling` asks for the config itself, and must not get the one of the previous test
  mockCallBackendGet.mockReset();
  mockGetItem.mockImplementation((key: string) => Promise.resolve(
    key === 'accounts' ? { [ACTIVE_ID]: account, [OTHER_ID]: account } : undefined,
  ));

  polling = await import('./polling');
  polling.initPolling(jest.fn());
});

function getSetupAccountIds(setup: jest.Mock) {
  return setup.mock.calls.map(([accountId]) => accountId as string);
}

function countStops(setup: jest.Mock) {
  return setup.mock.results.map(({ value }) => (value as jest.Mock).mock.calls.length);
}

it('sets every account up again, through the transport, once the transport is turned on', async () => {
  await polling.setActivePollingAccount(ACTIVE_ID, {});
  expect(mockSetupTransportConnection).not.toHaveBeenCalled();

  await polling.setIsTransportEnabled(true);

  expect(getSetupAccountIds(mockSetupActivePolling)).toEqual([ACTIVE_ID, ACTIVE_ID]);
  expect(countStops(mockSetupActivePolling)).toEqual([1, 0]);
  expect(getSetupAccountIds(mockSetupInactivePolling)).toEqual([OTHER_ID, OTHER_ID]);
  expect(countStops(mockSetupInactivePolling)).toEqual([1, 0]);
  expect(getSetupAccountIds(mockSetupTransportConnection).sort()).toEqual([ACTIVE_ID, OTHER_ID]);
  expect(mockDisconnectBackendTransport).not.toHaveBeenCalled();
});

it('closes the transport and sets every account up without it once the transport is turned off', async () => {
  await polling.setIsTransportEnabled(true);
  await polling.setActivePollingAccount(ACTIVE_ID, {});

  await polling.setIsTransportEnabled(false);

  expect(countStops(mockSetupTransportConnection)).toEqual([1, 1]);
  expect(mockDisconnectBackendTransport).toHaveBeenCalledTimes(1);
  expect(getSetupAccountIds(mockSetupActivePolling)).toEqual([ACTIVE_ID, ACTIVE_ID]);
  expect(getSetupAccountIds(mockSetupInactivePolling)).toEqual([OTHER_ID, OTHER_ID]);
});

it('leaves the polling running when the transport is set to what it already is', async () => {
  await polling.setActivePollingAccount(ACTIVE_ID, {});

  await polling.setIsTransportEnabled(false);

  expect(countStops(mockSetupActivePolling)).toEqual([0]);
  expect(countStops(mockSetupInactivePolling)).toEqual([0]);
  expect(mockDisconnectBackendTransport).not.toHaveBeenCalled();
});

it.each([
  ['turned on', true],
  ['turned off', false],
])('reads the tokens and their prices again from their new source once the transport is %s', async (_, isEnabled) => {
  const { updateTokensFromBackend } = jest.requireMock<typeof import('../common/tokens')>('../common/tokens');
  await polling.setIsTransportEnabled(!isEnabled);
  const readsBefore = (updateTokensFromBackend as jest.Mock).mock.calls.length;

  // A read of the source the switch closes fails with it, and the next poll of the tokens comes a minute later
  await polling.setIsTransportEnabled(isEnabled);

  expect((updateTokensFromBackend as jest.Mock).mock.calls.length).toBe(readsBefore + 1);
});

it('starts no polling when no account is active, and the next active account uses the transport', async () => {
  await polling.setIsTransportEnabled(true);

  expect(mockSetupActivePolling).not.toHaveBeenCalled();
  expect(mockSetupTransportConnection).not.toHaveBeenCalled();

  await polling.setActivePollingAccount(ACTIVE_ID, {});

  expect(getSetupAccountIds(mockSetupTransportConnection).sort()).toEqual([ACTIVE_ID, OTHER_ID]);
});

it('leaves the account that became active during the switch active', async () => {
  await polling.setActivePollingAccount(ACTIVE_ID, {});

  const switching = polling.setIsTransportEnabled(true);
  const activation = polling.setActivePollingAccount(OTHER_ID, {});
  await Promise.all([switching, activation]);

  expect(getSetupAccountIds(mockSetupActivePolling)).toEqual([ACTIVE_ID, OTHER_ID]);
  expect(countStops(mockSetupActivePolling)).toEqual([1, 0]);
  expect(getSetupAccountIds(mockSetupTransportConnection).sort()).toEqual([ACTIVE_ID, OTHER_ID]);
});

describe('the activities a switch restarts the account from', () => {
  const makeTransfer = (id: string, timestamp: number, status: ApiActivity['status'] = 'completed') => ({
    id, kind: 'transaction', tokenId: 'ton:native', timestamp, status,
  }) as ApiActivity;

  function deliver(update: ApiUpdate) {
    const [, , onChainUpdate] = mockSetupActivePolling.mock.calls.at(-1)!;
    onChainUpdate!(update);
  }

  const getRestartTimestamps = () => mockSetupActivePolling.mock.calls.at(-1)![4];

  it('takes the newest confirmed activity of each token delivered since the activation', async () => {
    await polling.setActivePollingAccount(ACTIVE_ID, { 'ton:native': 1_000 });
    deliver({
      type: 'newActivities',
      accountId: ACTIVE_ID,
      chain: 'ton',
      activities: [makeTransfer('confirmed', 2_000)],
      pendingActivities: [makeTransfer('pending', 3_000, 'pending')],
    });
    deliver({
      type: 'newActivities',
      accountId: OTHER_ID,
      chain: 'ton',
      activities: [makeTransfer('ofAnotherAccount', 4_000)],
    });

    await polling.setIsTransportEnabled(true);

    expect(getRestartTimestamps()).toEqual({ 'ton:native': 2_000 });
  });

  it('takes the newest activity of a transport snapshot', async () => {
    await polling.setIsTransportEnabled(true);
    await polling.setActivePollingAccount(ACTIVE_ID, {});
    deliver({
      type: 'initialAccountActivities',
      accountId: ACTIVE_ID,
      activities: [makeTransfer('newest', 5_000), makeTransfer('older', 4_000)],
      hasMore: true,
    });

    await polling.setIsTransportEnabled(false);

    expect(getRestartTimestamps()).toEqual({ 'ton:native': 5_000 });
  });
});

describe('the backend config', () => {
  async function receiveConfig(isTransportEnabled?: boolean) {
    mockCallBackendGet.mockResolvedValue({ isLimited: false, isUpdateRequired: false, isTransportEnabled });
    await polling.tryUpdateConfig();
    // A switch it started would not be awaited by the config update
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }

  it('leaves the transport off in an SDK that no app switched, as the headless runtime is', async () => {
    await polling.setActivePollingAccount(ACTIVE_ID, {});

    await receiveConfig(true);

    expect(countStops(mockSetupActivePolling)).toEqual([0]);
    expect(mockSetupTransportConnection).not.toHaveBeenCalled();
  });

  it('leaves the transport the app switched on', async () => {
    await polling.setIsTransportEnabled(true);
    await polling.setActivePollingAccount(ACTIVE_ID, {});

    await receiveConfig(undefined);

    expect(countStops(mockSetupTransportConnection)).toEqual([0, 0]);
    expect(mockDisconnectBackendTransport).not.toHaveBeenCalled();
  });

  it('tells the app that a config without the field turns the transport off', async () => {
    const onUpdate = jest.fn();
    polling.initPolling(onUpdate);

    await receiveConfig(undefined);

    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ type: 'updateConfig', isTransportEnabled: false }));
  });
});
