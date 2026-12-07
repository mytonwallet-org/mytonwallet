import './mfa';

import type { ApiMfaRecoveryState } from '../../../api/types';
import type { GlobalState } from '../../types';

import { callApi } from '../../../api';
import { addActionHandler, getGlobal, setGlobal } from '../../index';

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
  getActions: jest.fn(() => ({})),
}));

jest.mock('../../../api', () => ({
  callApi: jest.fn(),
}));

jest.mock('../../../components/explore/helpers/utils', () => ({
  openSite: jest.fn(),
}));

type ActionHandler = (global: GlobalState, actions: AnyLiteral, payload?: AnyLiteral) => unknown;

function getHandler(name: string): ActionHandler {
  const call = (addActionHandler as jest.Mock).mock.calls.find(([actionName]) => actionName === name);
  return call![1] as ActionHandler;
}

const ACCOUNT_A = '0-ton-mainnet';
const ACCOUNT_B = '1-ton-mainnet';

const RUNNING_RECOVERY: ApiMfaRecoveryState = {
  phase: 'inProgress',
  extensionAddress: 'extension-address',
  blockedUntil: 1_800_000_000,
  isGasSufficient: true,
};

function makeGlobal(currentAccountId: string): GlobalState {
  return {
    currentAccountId,
    settings: {},
    accounts: {
      byId: {
        [ACCOUNT_A]: { title: 'A', type: 'mnemonic', byChain: { ton: { address: 'a' } } },
        [ACCOUNT_B]: { title: 'B', type: 'mnemonic', byChain: { ton: { address: 'b' } } },
      },
    },
    byAccountId: {
      [ACCOUNT_A]: {},
      [ACCOUNT_B]: {},
    },
  } as unknown as GlobalState;
}

// Recovery operations settle on the account they started on, regardless of the currently selected account
describe('MFA recovery flow flags', () => {
  let store: GlobalState;

  beforeEach(() => {
    (setGlobal as jest.Mock).mockClear();
    (callApi as jest.Mock).mockReset();
    (getGlobal as jest.Mock).mockImplementation(() => store);
    (setGlobal as jest.Mock).mockImplementation((next: GlobalState) => {
      store = next;
    });
  });

  async function run(name: string, global: GlobalState, payload?: AnyLiteral) {
    store = global;
    await getHandler(name)(store, { releaseEnclaveSession: jest.fn() }, payload);
    return store;
  }

  it.each([
    ['startMfaRecoveryProcess', 'startOrFinishMfaRecovery'],
    ['cancelMfaRecoveryProcess', 'cancelMfaRecovery'],
  ])('settles %s on the originating account after an account switch', async (action, apiMethod) => {
    (callApi as jest.Mock).mockImplementation(() => {
      // The user switches accounts while the request is in flight.
      store = { ...store, currentAccountId: ACCOUNT_B };
      return Promise.resolve(RUNNING_RECOVERY);
    });

    const result = await run(action, makeGlobal(ACCOUNT_A), { enclaveToken: 'passcode:aa' });

    // The second column is the wiring under test, not decoration: dispatching the wrong API method would otherwise
    // produce exactly the same global state and pass unnoticed.
    expect(callApi).toHaveBeenCalledWith(
      apiMethod, ACCOUNT_A, 'passcode:aa', ...(apiMethod === 'startOrFinishMfaRecovery' ? [false] : []),
    );
    expect(result.byAccountId[ACCOUNT_A].mfaRecoveryFlow?.isLoading).toBe(false);
    expect(result.byAccountId[ACCOUNT_A].mfaRecovery).toEqual(RUNNING_RECOVERY);
    expect(result.byAccountId[ACCOUNT_B].mfaRecoveryFlow).toBeUndefined();
    expect(result.byAccountId[ACCOUNT_B].mfaRecovery).toBeUndefined();
  });

  it.each([
    ['startMfaRecoveryProcess'],
    ['cancelMfaRecoveryProcess'],
  ])('clears the spinner of %s when the request fails after a switch', async (action) => {
    (callApi as jest.Mock).mockImplementation(() => {
      store = { ...store, currentAccountId: ACCOUNT_B };
      return Promise.resolve({ error: 'MfaRecoveryNotConfirmed' });
    });

    const result = await run(action, makeGlobal(ACCOUNT_A), { enclaveToken: 'passcode:aa' });

    expect(result.byAccountId[ACCOUNT_A].mfaRecoveryFlow).toEqual({
      isLoading: false,
      // The flow keeps what the screen shows, so the API code arrives here already mapped to its message key.
      error: '$mfa_recovery_not_confirmed',
    });
    expect(result.byAccountId[ACCOUNT_B].mfaRecoveryFlow).toBeUndefined();
  });

  it('reports an undefined result as an error rather than leaving the spinner on', async () => {
    (callApi as jest.Mock).mockResolvedValue(undefined);

    const result = await run('startMfaRecoveryProcess', makeGlobal(ACCOUNT_A), { enclaveToken: 'passcode:aa' });

    expect(result.byAccountId[ACCOUNT_A].mfaRecoveryFlow?.isLoading).toBe(false);
    expect(result.byAccountId[ACCOUNT_A].mfaRecoveryFlow?.error).toBe('Unexpected');
  });
});
