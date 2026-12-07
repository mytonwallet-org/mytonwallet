import { useEffect, useMemo } from '../../../lib/teact/teact';

import type { UiAddonSearchItem } from '../../../addons';
import type { StoredDappConnection } from '../../../api/dappProtocols/storage';
import type {
  ApiNetwork,
  ApiNft,
  ApiPerpsAccountPosition,
  ApiPerpsMarketAsset,
  ApiSite,
  ApiWalletWithVersionInfo,
} from '../../../api/types';
import type {
  Account, AccountState, SearchEmptySection, SearchEmptySectionMode, UserSwapToken, UserToken,
} from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { SearchActionAvailability } from '../helpers/sources';
import type { SearchResult } from '../types';

import memoize from '../../../util/memoize';
import { prepareDocumentsWhenIdle, searchDocuments } from '../../../util/search/searchEngine';
import useAgentSuggestions from '../../agentV2/useAgentSuggestions';
import { getLookupAddress } from '../helpers/addressLookup';
import { buildSearchEmptySections } from '../helpers/emptySections';
import { buildSearchSections } from '../helpers/sections';
import {
  buildActionDocuments,
  buildAddonItemDocuments,
  buildAppDocuments,
  buildChatDocuments,
  buildCollectibleDocuments,
  buildExternalWalletDocument,
  buildFoundAddonItemDocuments,
  buildFuturesMarketDocuments,
  buildRecentSearchDocuments,
  buildSettingDocuments,
  buildSiteDocuments,
  buildTokenDocuments,
  buildWalletDocuments,
  compareResultHits,
  getHasHiddenNfts,
} from '../helpers/sources';
import useAddonSearchFound from './useAddonSearchFound';
import useAddressLookup from './useAddressLookup';
import useSearchChats from './useSearchChats';

import useDebouncedValue from '../../../hooks/useDebouncedValue';

export interface SearchData extends SearchActionAvailability {
  account?: Account;
  catalogTokens?: UserToken[];
  swapTokens?: UserSwapToken[];
  trackedTokenIds?: string[];
  nftsByAddress?: Record<string, ApiNft>;
  blacklistedNftAddresses?: string[];
  whitelistedNftAddresses?: string[];
  areUnverifiedNftsHidden?: boolean;
  catalogSites?: ApiSite[];
  dapps?: StoredDappConnection[];
  /** Present only while the current account can read Futures */
  perpsAssets?: ApiPerpsMarketAsset[];
  perpsPositions?: ApiPerpsAccountPosition[];
  isAddonEnabled: boolean;
  /** The items the addon shows at once, which match as soon as a query is typed */
  addonFeaturedItems?: UiAddonSearchItem[];
  accounts: Array<[string, Account]>;
  hasPassword: boolean;
  isMultichain: boolean;
  walletVersions?: ApiWalletWithVersionInfo[];
  browserHistory?: string[];
  browserHistoryDatesByUrl?: Record<string, number>;
  searchHistory?: AccountState['searchHistory'];
  network: ApiNetwork;
  recentTokenIds?: string[];
  hasSupport?: boolean;
  searchEmptySectionModes?: Partial<Record<SearchEmptySection, SearchEmptySectionMode>>;
}

const LOCAL_SEARCH_DEBOUNCE_MS = 40;

// The panel mounts anew with each opening of the search, while the token catalog rarely changes in between
const buildCachedTokenDocuments = memoize(buildTokenDocuments);

/**
 * The result sections for the query. The search runs once the typing pauses for 40 ms, and the previous sections
 * stay on the screen until then. `searchedQuery` is the query the sections belong to. The empty query has sections
 * of its own, which show recent and suggested items. `isLoading` lasts while the typed address or domain is looked up,
 * and `areFoundChatsLoading` while the Agent searches its chats for the typed query.
 * `documentIdsByResult` gives the id of the document that each result comes from.
 *
 * The documents of each source are built once per change of its data, so the search engine keeps the prepared
 * fields cached between keystrokes.
 */
export default function useSearchSections(lang: LangFn, query: string, {
  account,
  catalogTokens,
  swapTokens,
  trackedTokenIds,
  nftsByAddress,
  blacklistedNftAddresses,
  whitelistedNftAddresses,
  areUnverifiedNftsHidden,
  catalogSites,
  dapps,
  perpsAssets,
  perpsPositions,
  isAddonEnabled,
  addonFeaturedItems,
  accounts,
  isViewMode,
  isSwapDisabled,
  isStakingDisabled,
  canBuyWithCard,
  hasPassword,
  isMultichain,
  walletVersions,
  browserHistory,
  browserHistoryDatesByUrl,
  searchHistory,
  network,
  recentTokenIds,
  hasSupport,
  searchEmptySectionModes,
}: SearchData) {
  const searchedQuery = useDebouncedValue(query, LOCAL_SEARCH_DEBOUNCE_MS);
  const isQueryEmpty = !searchedQuery.trim();
  const accountChains = account?.byChain;
  const { recentChats, foundChats, areFoundChatsLoading } = useSearchChats(query);
  const foundAddonItems = useAddonSearchFound(query, isAddonEnabled);
  // Each showing of the empty query picks the suggestions anew. It counts as a showing even while Chats shows its
  // Recent list, because the switch to the suggestions appears only once they have loaded.
  const suggestions = useAgentSuggestions(lang, isQueryEmpty, true);

  const tokenDocuments = useMemo(
    () => (accountChains
      ? buildCachedTokenDocuments(lang, accountChains, catalogTokens, swapTokens, trackedTokenIds)
      : []),
    [lang, accountChains, catalogTokens, swapTokens, trackedTokenIds],
  );

  const collectibleDocuments = useMemo(
    () => (nftsByAddress ? buildCollectibleDocuments(
      nftsByAddress, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden,
    ) : []),
    [nftsByAddress, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden],
  );

  const hasHiddenNfts = useMemo(
    () => (nftsByAddress ? getHasHiddenNfts(nftsByAddress, blacklistedNftAddresses, areUnverifiedNftsHidden) : false),
    [nftsByAddress, blacklistedNftAddresses, areUnverifiedNftsHidden],
  );

  const appDocuments = useMemo(() => buildAppDocuments(catalogSites, dapps), [catalogSites, dapps]);

  const futuresMarketDocuments = useMemo(
    () => (perpsAssets ? buildFuturesMarketDocuments(perpsAssets, perpsPositions) : []),
    [perpsAssets, perpsPositions],
  );

  // A backend configuration that turns the addon off takes its items out at once
  const addonItemDocuments = useMemo(() => (
    isAddonEnabled && addonFeaturedItems ? buildAddonItemDocuments(addonFeaturedItems) : []
  ), [isAddonEnabled, addonFeaturedItems]);

  const foundAddonItemDocuments = useMemo(
    () => (foundAddonItems ? buildFoundAddonItemDocuments(foundAddonItems, addonItemDocuments) : []),
    [foundAddonItems, addonItemDocuments],
  );
  const foundAddonItemResults = useMemo(
    () => foundAddonItemDocuments.map(({ payload }) => payload),
    [foundAddonItemDocuments],
  );

  const walletDocuments = useMemo(() => buildWalletDocuments(accounts), [accounts]);

  const actionDocuments = useMemo(
    () => buildActionDocuments(lang, { isViewMode, isSwapDisabled, isStakingDisabled, canBuyWithCard }),
    [lang, isViewMode, isSwapDisabled, isStakingDisabled, canBuyWithCard],
  );

  const hasConnectedApps = Boolean(dapps?.length);
  const settingDocuments = useMemo(
    () => buildSettingDocuments(lang, {
      account, isViewMode, isMultichain, hasPassword, hasConnectedApps, hasHiddenNfts, walletVersions,
    }),
    [lang, account, isViewMode, isMultichain, hasPassword, hasConnectedApps, hasHiddenNfts, walletVersions],
  );

  const siteDocuments = useMemo(
    () => (browserHistory ? buildSiteDocuments(browserHistory, browserHistoryDatesByUrl, catalogSites) : []),
    [browserHistory, browserHistoryDatesByUrl, catalogSites],
  );

  const recentSearchDocuments = useMemo(
    () => (searchHistory ? buildRecentSearchDocuments(searchHistory) : []),
    [searchHistory],
  );

  const chatDocuments = useMemo(() => (foundChats ? buildChatDocuments(lang, foundChats) : []), [lang, foundChats]);
  const chatResults = useMemo(() => chatDocuments.map(({ payload }) => payload), [chatDocuments]);

  const lookupAddress = useMemo(
    () => getLookupAddress(searchedQuery, accounts, account, catalogTokens),
    [searchedQuery, accounts, account, catalogTokens],
  );
  const { externalWallet, isLoading, isSlow } = useAddressLookup(network, lookupAddress, accountChains);
  const externalWalletDocuments = useMemo(
    () => (externalWallet ? [buildExternalWalletDocument(externalWallet)] : []),
    [externalWallet],
  );

  const documents = useMemo(() => [
    ...tokenDocuments,
    ...collectibleDocuments,
    ...appDocuments,
    ...futuresMarketDocuments,
    ...addonItemDocuments,
    ...walletDocuments,
    ...externalWalletDocuments,
    ...actionDocuments,
    ...settingDocuments,
    ...siteDocuments,
    ...recentSearchDocuments,
    ...chatDocuments,
  ], [
    tokenDocuments, collectibleDocuments, appDocuments, futuresMarketDocuments, addonItemDocuments,
    walletDocuments, externalWalletDocuments, actionDocuments, settingDocuments, siteDocuments,
    recentSearchDocuments, chatDocuments,
  ]);

  // The first search of a session prepares the fields of the whole token catalog. The panel prepares them while it
  // waits for the typing, so the first keystroke finds them ready.
  useEffect(() => prepareDocumentsWhenIdle(documents), [documents]);

  const sections = useMemo(() => buildSearchSections(
    searchDocuments(documents, searchedQuery, compareResultHits),
    searchedQuery,
    chatResults,
    isLoading,
    !isSlow,
    foundAddonItemResults,
  ), [documents, searchedQuery, chatResults, isLoading, isSlow, foundAddonItemResults]);

  // The recent chats and the found addon items are never searched. Their documents only give their results ids.
  const recentChatDocuments = useMemo(
    () => (recentChats ? buildChatDocuments(lang, recentChats) : []),
    [lang, recentChats],
  );
  const recentChatResults = useMemo(
    () => recentChatDocuments.map(({ payload }) => payload),
    [recentChatDocuments],
  );

  const documentIdsByResult = useMemo(() => {
    const idsByResult = new Map<SearchResult, string>();
    for (const { id, payload } of [...documents, ...recentChatDocuments, ...foundAddonItemDocuments]) {
      idsByResult.set(payload, id);
    }

    return idsByResult;
  }, [documents, recentChatDocuments, foundAddonItemDocuments]);

  const emptySections = useMemo(() => (isQueryEmpty ? buildSearchEmptySections({
    tokenDocuments,
    appDocuments,
    catalogSites,
    network,
    recentTokenIds,
    browserHistory,
    chats: recentChatResults,
    suggestions,
    hasSupport,
    chosenModes: searchEmptySectionModes,
  }) : undefined), [
    isQueryEmpty, tokenDocuments, appDocuments, catalogSites, network, recentTokenIds, browserHistory,
    recentChatResults, suggestions, hasSupport, searchEmptySectionModes,
  ]);

  return {
    sections: emptySections ?? sections, searchedQuery, isLoading, areFoundChatsLoading, documentIdsByResult,
  };
}
