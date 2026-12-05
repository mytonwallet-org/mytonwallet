import './initial';

import type { GlobalState } from '../../types';

import * as config from '../../../config';
import { initApi } from '../../../api';
import { loadStartupExploreCatalog } from '../../helpers/exploreCatalog';
import { addActionHandler, getGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';

jest.mock('../../../api', () => ({ callApi: jest.fn(), initApi: jest.fn() }));
jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));
jest.mock('../../helpers/exploreCatalog', () => ({ loadStartupExploreCatalog: jest.fn() }));
jest.mock('../../../util/captureWebFunnel', () => ({
  captureBrowserWebFunnel: jest.fn(() => Promise.resolve(undefined)),
  setupWebFunnelRetry: jest.fn(),
}));
jest.mock('../../../util/indexedDbLoss', () => ({ reportIndexedDbLoss: jest.fn() }));

type InitApiHandler = (global: GlobalState, actions: object) => Promise<void>;

const initApiHandler = jest.mocked(addActionHandler).mock.calls
  .find(([name]) => name === 'initApi')![1] as InitApiHandler;

describe('initApi', () => {
  function buildGlobal(accounts?: GlobalState['accounts']): GlobalState {
    return { ...INITIAL_STATE, accounts };
  }

  beforeEach(() => {
    jest.mocked(initApi).mockReset();
    jest.mocked(loadStartupExploreCatalog).mockReset();
  });

  it.each([
    ['with an account', { byId: { '0-mainnet': { type: 'mnemonic', byChain: {} } } }],
    ['without accounts', undefined],
  ])('loads the Explore catalog once the API connector exists, %s', async (_name, accounts) => {
    const global = buildGlobal(accounts as unknown as GlobalState['accounts']);
    jest.mocked(getGlobal).mockReturnValue(global);
    jest.mocked(initApi).mockImplementation(() => {
      expect(loadStartupExploreCatalog).not.toHaveBeenCalled();
    });

    await initApiHandler(global, { apiUpdate: jest.fn() });

    expect(initApi).toHaveBeenCalledTimes(1);
    expect(loadStartupExploreCatalog).toHaveBeenCalledTimes(1);
  });

  it('does not load the Explore catalog in the explorer mode', async () => {
    const explorer = jest.replaceProperty(config, 'IS_EXPLORER', true);
    try {
      const global = buildGlobal();
      jest.mocked(getGlobal).mockReturnValue(global);

      await initApiHandler(global, { apiUpdate: jest.fn() });

      expect(initApi).toHaveBeenCalledTimes(1);
      expect(loadStartupExploreCatalog).not.toHaveBeenCalled();
    } finally {
      explorer.restore();
    }
  });
});
