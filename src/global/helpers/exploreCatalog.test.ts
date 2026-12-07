import type * as config from '../../config';
import type { GlobalState } from '../types';

import Deferred from '../../util/Deferred';
import { pause } from '../../util/schedulers';
import { callApi } from '../../api';
import { getGlobal, setGlobal } from '../index';
import { INITIAL_STATE } from '../initialState';

jest.mock('../../api', () => ({ callApi: jest.fn() }));
jest.mock('../index', () => ({ getGlobal: jest.fn(), setGlobal: jest.fn() }));

const OLD_CATALOG = { categories: [], sites: [] };
const NEW_CATALOG = {
  categories: [],
  sites: [{
    url: 'https://example.com', name: 'Example', icon: '', manifestUrl: '', description: '',
    canBeRestricted: false, isExternal: false,
  }],
};

type Helpers = typeof import('./exploreCatalog');

describe('Explore catalog', () => {
  let helpers: Helpers;
  let store: GlobalState;

  beforeEach(() => {
    jest.mocked(callApi).mockReset();
    jest.mocked(setGlobal).mockReset().mockImplementation((global) => {
      store = global;
    });
    jest.mocked(getGlobal).mockImplementation(() => store);
    store = { ...INITIAL_STATE, settings: { ...INITIAL_STATE.settings, langCode: 'en' }, exploreData: OLD_CATALOG };
    jest.isolateModules(() => {
      helpers = jest.requireActual<Helpers>('./exploreCatalog');
    });
  });

  it('reports a failed load and keeps the stored catalog', async () => {
    jest.mocked(callApi).mockResolvedValue(undefined);

    await expect(helpers.loadExploreCatalog(true)).resolves.toBeUndefined();

    expect(callApi).toHaveBeenCalledWith('loadExploreSites', { isLandscape: true, langCode: 'en' });
    expect(store.exploreData).toBe(OLD_CATALOG);
  });

  it('reports a load that brings the same catalog as successful', async () => {
    jest.mocked(callApi).mockResolvedValue({ categories: [], sites: [] });

    await expect(helpers.loadExploreCatalog(true)).resolves.toEqual(OLD_CATALOG);

    expect(setGlobal).not.toHaveBeenCalled();
  });

  it('returns the catalog that arrived when the language changed during the load, keeping the stored one', async () => {
    const response = new Deferred<typeof NEW_CATALOG>();
    jest.mocked(callApi).mockReturnValue(response.promise);

    const load = helpers.loadExploreCatalog(true);
    store = { ...store, settings: { ...store.settings, langCode: 'de' } };
    response.resolve(NEW_CATALOG);

    await expect(load).resolves.toBe(NEW_CATALOG);
    expect(store.exploreData).toBe(OLD_CATALOG);
  });

  it('returns the catalog of a request already in flight to the second caller', async () => {
    const response = new Deferred<typeof NEW_CATALOG>();
    jest.mocked(callApi).mockReturnValue(response.promise);

    const first = helpers.loadExploreCatalog(true);
    const second = helpers.loadExploreCatalog(true);
    response.resolve(NEW_CATALOG);

    await expect(first).resolves.toBe(NEW_CATALOG);
    await expect(second).resolves.toBe(NEW_CATALOG);
    expect(callApi).toHaveBeenCalledTimes(1);
  });

  it('waits for the startup load when asked for the catalog before the API starts', async () => {
    const response = new Deferred<typeof NEW_CATALOG>();
    jest.mocked(callApi).mockReturnValue(response.promise);

    const reload = helpers.reloadExploreCatalog();
    expect(callApi).not.toHaveBeenCalled();
    void helpers.loadStartupExploreCatalog();
    response.resolve(NEW_CATALOG);

    await expect(reload).resolves.toEqual(NEW_CATALOG);
    expect(callApi).toHaveBeenCalledTimes(1);
    expect(store.exploreData).toEqual(NEW_CATALOG);
  });

  it('requests the catalog again once the startup load has started', async () => {
    jest.mocked(callApi).mockResolvedValueOnce(undefined).mockResolvedValueOnce(NEW_CATALOG);
    void helpers.loadStartupExploreCatalog();
    await expect(helpers.loadStartupExploreCatalog()).resolves.toBeUndefined();

    await expect(helpers.reloadExploreCatalog()).resolves.toEqual(NEW_CATALOG);

    expect(callApi).toHaveBeenCalledTimes(2);
    expect(store.exploreData).toEqual(NEW_CATALOG);
  });

  it('settles the startup load when it throws', async () => {
    jest.mocked(callApi).mockRejectedValue(new Error('Storage failure'));

    await expect(helpers.loadStartupExploreCatalog()).resolves.toBeUndefined();
  });

  it('loads the catalog again on a later API start while none is stored', async () => {
    store = { ...store, exploreData: undefined };
    jest.mocked(callApi).mockResolvedValueOnce(undefined).mockResolvedValueOnce(NEW_CATALOG);
    await helpers.loadStartupExploreCatalog();

    void helpers.loadStartupExploreCatalog();
    await pause(0);

    expect(callApi).toHaveBeenCalledTimes(2);
    expect(store.exploreData).toEqual(NEW_CATALOG);
  });

  it('does not load the catalog again on a later API start once one is stored', async () => {
    jest.mocked(callApi).mockResolvedValue(NEW_CATALOG);
    await helpers.loadStartupExploreCatalog();

    void helpers.loadStartupExploreCatalog();

    expect(callApi).toHaveBeenCalledTimes(1);
  });

  it('loads the catalog itself when the startup load does not come', async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(callApi).mockResolvedValue(NEW_CATALOG);

      const reload = helpers.reloadExploreCatalog();
      await jest.advanceTimersByTimeAsync(4_999);
      expect(callApi).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);

      await expect(reload).resolves.toEqual(NEW_CATALOG);
      expect(callApi).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('loads the catalog right away in the explorer mode', async () => {
    // The helper reads the flag of its own isolated module registry
    let explorer: jest.ReplaceProperty<boolean>;
    jest.isolateModules(() => {
      explorer = jest.replaceProperty(jest.requireActual<typeof config>('../../config'), 'IS_EXPLORER', true);
      helpers = jest.requireActual<Helpers>('./exploreCatalog');
    });
    try {
      jest.mocked(callApi).mockResolvedValue(NEW_CATALOG);

      await expect(helpers.reloadExploreCatalog()).resolves.toEqual(NEW_CATALOG);
      expect(callApi).toHaveBeenCalledTimes(1);
    } finally {
      explorer!.restore();
    }
  });
  it('keys the startup load by the screen orientation', async () => {
    jest.mocked(callApi).mockResolvedValue(NEW_CATALOG);
    jest.mocked(window.matchMedia).mockReturnValueOnce({ matches: true } as MediaQueryList);

    await expect(helpers.loadStartupExploreCatalog()).resolves.toEqual(NEW_CATALOG);

    expect(callApi).toHaveBeenCalledWith('loadExploreSites', { isLandscape: false, langCode: 'en' });
  });
});
