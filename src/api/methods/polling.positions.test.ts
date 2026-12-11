import type { ApiAccountAny } from '../types';

const mockSetupPerpsPositionsPolling = jest.fn((_accountId: string) => ({ stop: jest.fn() }));
let mockIsFuturesAvailable = false;
// A view account polls neither its MFA nor the staking it has elsewhere
const mockAccount = { type: 'view', byChain: { ton: { address: 'EQwallet' } } } as unknown as ApiAccountAny;

jest.mock('../../config', () => ({
  ...jest.requireActual('../../config'), NO_EXTRA_FEATURES: false,
}));
jest.mock('../chains', () => ({
  __esModule: true,
  default: { ton: { setupActivePolling: jest.fn(() => jest.fn()), setupInactivePolling: jest.fn(() => jest.fn()) } },
}));
jest.mock('../common/accounts', () => ({
  fetchStoredAccount: () => Promise.resolve(mockAccount),
  fetchStoredAccounts: () => Promise.resolve({ '0-ton-mainnet': mockAccount }),
  doesAccountHaveChain: (account: ApiAccountAny, chain: keyof ApiAccountAny['byChain']) => (
    Boolean(account.byChain[chain])
  ),
}));
jest.mock('../common/cache', () => ({
  ...jest.requireActual('../common/cache'),
  getIsFuturesAvailable: () => mockIsFuturesAvailable,
}));
jest.mock('../common/polling/utils', () => ({ pollingLoop: () => ({ poll: jest.fn(), stop: jest.fn() }) }));
jest.mock('./optional', () => ({
  requirePerpsPositions: () => ({ setupPerpsPositionsPolling: mockSetupPerpsPositionsPolling }),
}));

const ACCOUNT_ID = '0-ton-mainnet';

type Polling = typeof import('./polling');
let polling: Polling;

beforeEach(async () => {
  jest.resetModules();
  jest.clearAllMocks();
  polling = await import('./polling');
});

it('polls the Futures positions of the active account once while Futures is available', async () => {
  mockIsFuturesAvailable = true;

  await polling.setActivePollingAccount(ACCOUNT_ID, {});

  expect(mockSetupPerpsPositionsPolling.mock.calls.map(([accountId]) => accountId)).toEqual([ACCOUNT_ID]);
});

it('polls no Futures positions while Futures is unavailable', async () => {
  mockIsFuturesAvailable = false;

  await polling.setActivePollingAccount(ACCOUNT_ID, {});

  expect(mockSetupPerpsPositionsPolling).not.toHaveBeenCalled();
});
