import type { getActions } from '../../index';
import type { OpenableSection } from '../../types';

import { SHOULD_RENDER_TEST_IDS } from '../../../config';
import { getIsSupportedChain } from '../../../util/chain';
import { SECOND } from '../../../util/dateFormat';
import { getUiAddon, selectIsAddonEnabled } from '../../../addons';
import { addActionHandler, getGlobal } from '../../index';
import { addSearchHistoryQuery, clearSearchHistory, updateSettings } from '../../reducers';
import { updateTokenInfo } from '../../reducers/tokens';
import { selectCanReadPerps, selectIsPerpsMarketStale, selectOpenSection } from '../../selectors';

import { getIsPortrait } from '../../../hooks/useDeviceScreen';

// A return to the search within this time shows it again with the same query
let searchResumeTimeoutMs = 10 * SECOND;

let closeSuspendedSearchTimeout: number | undefined;

// Do not remove: E2E tests set the time so that a slow runner neither closes the search nor has to wait for it
if (SHOULD_RENDER_TEST_IDS) {
  (window as any).TEST_setSearchResumeTimeout = (ms: number) => {
    searchResumeTimeoutMs = ms;
  };
}

addActionHandler('openSearch', (global, actions, payload) => {
  clearCloseSuspendedSearchTimeout();

  const addonSearch = getUiAddon()?.search;
  if (selectIsAddonEnabled(global)) addonSearch?.onOpen?.(global);
  // In the addon the search finds its items alone, as on iOS
  if (selectOpenSection(global) === 'addon' && addonSearch) {
    return { ...global, search: { isOpen: true, isAddonSearch: true, query: payload?.query } };
  }

  // Only the Futures screen polls the market catalog, so the search loads it once for its Futures results
  if (selectCanReadPerps(global) && selectIsPerpsMarketStale(global)) actions.loadPerpsMarket();
  // The app loads the Explore catalog on start, and the search asks again when that request brought nothing
  if (!global.exploreData) {
    actions.loadExploreSites({ isLandscape: !getIsPortrait() });
  }

  return { ...global, search: { isOpen: true, query: payload?.query } };
});

addActionHandler('closeSearch', (global) => {
  clearCloseSuspendedSearchTimeout();

  return { ...global, search: undefined };
});

addActionHandler('suspendSearch', (global, actions, {
  query, resultScreen, originSection, shouldRestoreFocus,
}) => {
  if (!global.search?.isOpen) return undefined;

  const { isAddonSearch } = global.search;
  const suspendedAt = Date.now();
  clearCloseSuspendedSearchTimeout();
  // Back from an addon item leads to the matches it was picked from, however long it was read
  if (!isAddonSearch) {
    closeSuspendedSearchTimeout = window.setTimeout(() => {
      // An account switch drops the search without this action, so by now another search may be open or suspended
      if (getGlobal().search?.suspendedAt === suspendedAt) actions.closeSearch();
    }, searchResumeTimeoutMs);
  }

  return {
    ...global,
    search: {
      isOpen: false,
      isAddonSearch,
      query,
      suspendedAt,
      resultScreen,
      section: selectOpenSection(global),
      originSection,
      shouldRestoreFocus,
    },
  };
});

addActionHandler('resumeSearch', (global, actions) => {
  const {
    isAddonSearch, query, suspendedAt, section, originSection, shouldRestoreFocus,
  } = global.search ?? {};
  if (suspendedAt === undefined) return undefined;

  clearCloseSuspendedSearchTimeout();

  // A background tab may run the closing timer late, so the time is checked here as well
  const isExpired = !isAddonSearch && Date.now() - suspendedAt >= searchResumeTimeoutMs;
  // The result was left for another section, as through the bottom bar, so the search stays behind
  const isSectionChanged = section !== selectOpenSection(global);
  if (isExpired || isSectionChanged) return { ...global, search: undefined };

  // The search shows again in the section it was opened in, as on iOS. The switch runs after this action, so it finds
  // the search open.
  if (originSection !== section) switchToSection(actions, originSection);

  return {
    ...global,
    search: {
      isOpen: true, isAddonSearch, query, shouldRestoreFocus, isResumed: true,
    },
  };
});

addActionHandler('addSearchHistoryQuery', (global, actions, { query }) => {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return undefined;

  return addSearchHistoryQuery(global, trimmedQuery, Date.now());
});

addActionHandler('clearSearchHistory', (global) => {
  return clearSearchHistory(global);
});

// A token known only to the swap has no info for its screen, so it gets the swap's data, as on mobile, where the screen
// takes the token found. The wallet does not get the token.
addActionHandler('addSwapTokenInfo', (global, actions, { tokenId }) => {
  const asset = global.swapTokenInfo.byTokenId[tokenId];
  if (global.tokenInfo.byTokenId[tokenId] || !asset || !getIsSupportedChain(asset.chain)) return undefined;

  return updateTokenInfo(global, { [tokenId]: { ...asset, chain: asset.chain, percentChange24h: 0 } });
});

addActionHandler('setSearchEmptySectionMode', (global, actions, { section, mode }) => {
  return updateSettings(global, {
    searchEmptySectionModes: { ...global.settings.searchEmptySectionModes, [section]: mode },
  });
});

// Each section opens as it does from the bottom bar
function switchToSection(actions: ReturnType<typeof getActions>, section?: OpenableSection) {
  switch (section) {
    case undefined:
      actions.switchToWallet();
      break;
    case 'agent':
      actions.switchToAgent();
      break;
    case 'news':
      actions.switchToNews();
      break;
    case 'explore':
      actions.switchToExplore();
      break;
    case 'market':
      actions.switchToMarket();
      break;
    case 'futures':
      actions.switchToFutures();
      break;
    case 'settings':
      actions.switchToSettings();
      break;
    case 'portfolio':
      actions.switchToPortfolio();
      break;
  }
}

function clearCloseSuspendedSearchTimeout() {
  window.clearTimeout(closeSuspendedSearchTimeout);
  closeSuspendedSearchTimeout = undefined;
}
