import type { GlobalState } from '../types';

import { callApi, callApiWithThrow } from '../../api';
import { getActions, getGlobal, setGlobal } from '../index';
import { INITIAL_STATE } from '../initialState';
import { finalizeAccountCreation, handleStandardMode } from './auth';

jest.mock('../index', () => ({
  getActions: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));

jest.mock('../../api', () => ({
  callApi: jest.fn(),
  callApiWithThrow: jest.fn(),
}));

const CREATED_ACCOUNT_ID = '1-mainnet';

function createActions() {
  return { closeSettings: jest.fn(), switchToWallet: jest.fn(), showTokenActivity: jest.fn() } as any;
}

function setCurrentAccountId(accountId: string) {
  (getGlobal as jest.Mock).mockReturnValue({ currentTemporaryViewAccountId: accountId } as Partial<GlobalState>);
}

describe('finalizeAccountCreation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens the token in the created account', () => {
    const actions = createActions();
    setCurrentAccountId(CREATED_ACCOUNT_ID);

    finalizeAccountCreation(actions, CREATED_ACCOUNT_ID, true, 300, 'ton:native');
    jest.runAllTimers();

    expect(actions.switchToWallet).toHaveBeenCalled();
    expect(actions.showTokenActivity).toHaveBeenCalledWith({ tokenId: 'ton:native' });
  });

  it('leaves another account that became current during the delay', () => {
    const actions = createActions();
    setCurrentAccountId(CREATED_ACCOUNT_ID);

    finalizeAccountCreation(actions, CREATED_ACCOUNT_ID, true, 300, 'ton:native');
    setCurrentAccountId('2-mainnet');
    jest.runAllTimers();

    expect(actions.switchToWallet).not.toHaveBeenCalled();
    expect(actions.showTokenActivity).not.toHaveBeenCalled();
  });
});

describe('handleStandardMode', () => {
  const PREVIEW_ACCOUNT_ID = '2-mainnet';
  const CURRENT_ACCOUNT_ID = '1-mainnet';
  // The import succeeds, so the rollback alone decides what happens to the preview
  const IMPORT_RESULT = { accountId: PREVIEW_ACCOUNT_ID, byChain: {}, isTemporary: true as const };

  const callApiMock = jest.mocked(callApi);
  const callApiWithThrowMock = jest.mocked(callApiWithThrow);

  let store: GlobalState;

  function makeStore() {
    return {
      ...INITIAL_STATE,
      currentAccountId: CURRENT_ACCOUNT_ID,
    } satisfies GlobalState;
  }

  function makeActions() {
    return { showError: jest.fn(), resumeSearch: jest.fn() } as any;
  }

  beforeEach(() => {
    store = makeStore();
    (getGlobal as jest.Mock).mockImplementation(() => store);
    (setGlobal as jest.Mock).mockImplementation((updated: GlobalState) => {
      store = updated;
    });
    (getActions as jest.Mock).mockReturnValue({ showError: jest.fn() });
    callApiMock.mockReset();
    callApiMock.mockResolvedValue(IMPORT_RESULT);
    callApiWithThrowMock.mockReset();
  });

  it('keeps the imported preview when restoring the current account fails', async () => {
    const actions = makeActions();
    // Both the preview activation and the restore fail at the transport boundary
    callApiWithThrowMock.mockRejectedValue(new Error('transport is down'));

    await handleStandardMode(store, actions, 'mainnet', { ton: '0:preview' }, 300, () => false);

    // The worker may still run on the preview, so removing it could delete the active account's storage
    expect(callApiWithThrowMock).not.toHaveBeenCalledWith('removeAccount', PREVIEW_ACCOUNT_ID, undefined);
    expect(callApiWithThrowMock).toHaveBeenCalledWith(
      'activateAccount', CURRENT_ACCOUNT_ID, undefined, undefined, PREVIEW_ACCOUNT_ID,
    );
    expect(actions.showError).toHaveBeenCalledWith({ error: undefined });
    expect(actions.resumeSearch).toHaveBeenCalled();
  });

  it('discards the imported preview once the current account is restored', async () => {
    const actions = makeActions();
    callApiWithThrowMock
      .mockRejectedValueOnce(new Error('activation failed'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue(undefined);

    await handleStandardMode(store, actions, 'mainnet', { ton: '0:preview' }, 300, () => false);

    expect(callApiWithThrowMock).toHaveBeenCalledWith('removeAccount', PREVIEW_ACCOUNT_ID, undefined);
    expect(actions.showError).toHaveBeenCalledWith({ error: undefined });
    expect(actions.resumeSearch).toHaveBeenCalled();
  });
});
