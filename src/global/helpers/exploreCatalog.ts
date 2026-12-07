import type { GlobalState } from '../types';

import { IS_EXPLORER } from '../../config';
import { areDeepEqual } from '../../util/areDeepEqual';
import Deferred from '../../util/Deferred';
import { pause } from '../../util/schedulers';
import { USER_AGENT_LANG_CODE } from '../../util/windowEnvironment';
import { callApi } from '../../api';
import { getGlobal, setGlobal } from '../index';

import { PORTRAIT_SCREEN_QUERY } from '../../hooks/useDeviceScreen';

type ExploreCatalog = GlobalState['exploreData'];

// Covers the API start, which runs the startup load. A tab that never starts the API loads the catalog after it.
const STARTUP_LOAD_WAIT = 5000;

const pendingRequests = new Map<string, Promise<ExploreCatalog>>();
const startupLoad = new Deferred<ExploreCatalog>();
let isStartupLoadStarted = false;
let latestKey: string | undefined;

/**
 * Loads the catalog the app starts with. Runs once the API connector exists: a request made before that brings nothing.
 * A later API start loads the catalog again while none is stored.
 */
export function loadStartupExploreCatalog() {
  if (!isStartupLoadStarted) {
    isStartupLoadStarted = true;
    loadExploreCatalog(getIsLandscapeScreen()).then(startupLoad.resolve, () => startupLoad.resolve(undefined));
  } else if (!getGlobal().exploreData) {
    void loadExploreCatalog(getIsLandscapeScreen()).catch(() => undefined);
  }
  return startupLoad.promise;
}

/**
 * Loads the catalog again. Before the API starts, waits for the catalog the app starts with, which the explorer mode
 * skips. Returns the catalog that arrived, which the store may not keep when a newer request replaces it.
 */
export async function reloadExploreCatalog() {
  if (isStartupLoadStarted || IS_EXPLORER) return loadExploreCatalog(getIsLandscapeScreen());

  const catalog = await Promise.race([startupLoad.promise, pause(STARTUP_LOAD_WAIT)]);
  return catalog ?? loadExploreCatalog(getIsLandscapeScreen());
}

/**
 * Requests the Explore catalog and stores it unless a newer request or another language replaced it.
 * Returns the catalog that arrived: on a failure it is `undefined` and the stored copy stays.
 */
export async function loadExploreCatalog(isLandscape: boolean): Promise<ExploreCatalog> {
  const langCode = getGlobal().settings.langCode ?? USER_AGENT_LANG_CODE;
  const key = `${langCode}:${isLandscape}`;
  latestKey = key;
  const pending = pendingRequests.get(key);
  if (pending) return pending;

  const request = callApi('loadExploreSites', { isLandscape, langCode });
  pendingRequests.set(key, request);
  try {
    const exploreData = await request;
    if (!exploreData) return undefined;

    const global = getGlobal();
    if (latestKey === key && (global.settings.langCode ?? USER_AGENT_LANG_CODE) === langCode
      && !areDeepEqual(exploreData, global.exploreData)) {
      setGlobal({ ...global, exploreData });
    }
    return exploreData;
  } finally {
    pendingRequests.delete(key);
  }
}

// The same value Explore keys its catalog by, readable before any component has mounted
function getIsLandscapeScreen() {
  return !window.matchMedia(PORTRAIT_SCREEN_QUERY).matches;
}
