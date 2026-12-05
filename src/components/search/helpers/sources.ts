import type { UiAddonSearchItem } from '../../../addons';
import type { AgentThreadListItemV2 } from '../../../api/agentV2/protocol/types';
import type { StoredDappConnection } from '../../../api/dappProtocols/storage';
import type {
  ApiNft,
  ApiPerpsAccountPosition,
  ApiPerpsMarketAsset,
  ApiSite,
  ApiWalletWithVersionInfo,
} from '../../../api/types';
import type { Account, AccountState, UserSwapToken, UserToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { SearchDocument, SearchFieldValue, SearchHit } from '../../../util/search/searchEngine';
import type { TokenType } from '../../../util/tokenSearch';
import type { SettingsAvailability } from '../../settings/helpers/settingsAvailability';
import type { SearchActionEntry, SearchAppEntry, SearchResult, SearchSettingEntry } from '../types';

import { buildNftCollectionIndex, getIsNftHideable, getIsNftVisible } from '../../../global/helpers/nfts';
import { getAccountTitle } from '../../../util/account';
import isViewAccount from '../../../util/isViewAccount';
import { buildCollectionByKey } from '../../../util/iteratees';
import { buildSearchFields } from '../../../util/search/searchEngine';
import { findSiteByUrl } from '../../../util/sites';
import { buildTokenSearchDocument, compareTokenHits } from '../../../util/tokenSearch';
import { getHostnameFromUrl, safeParseUrl } from '../../../util/url';
import { getAgentThreadTitle } from '../../agentV2/agentThreadListSections';
import { isListedAsset } from '../../futures/helpers/buildPerpsSections';
import { getIsSettingAvailable, getIsWalletVersionListed } from '../../settings/helpers/settingsAvailability';
import { SEARCH_ACTION_ENTRIES, SEARCH_SETTING_ENTRIES } from './appEntries';

export type SearchResultDocument = SearchDocument<SearchResult>;

export interface SearchActionAvailability {
  isViewMode: boolean;
  isSwapDisabled?: boolean;
  isStakingDisabled: boolean;
  canBuyWithCard: boolean;
}

export interface SearchSettingAvailability {
  account?: Account;
  isViewMode: boolean;
  isMultichain: boolean;
  hasPassword: boolean;
  hasConnectedApps: boolean;
  hasHiddenNfts: boolean;
  walletVersions?: ApiWalletWithVersionInfo[];
}

// Type priorities of the iOS universal search. The token ones come from `buildTokenSearchDocument`.
const EXTERNAL_WALLET_PRIORITY = 1600;
const CONNECTED_APP_PRIORITY = 1500;
const NFT_PRIORITY = 1200;
const COLLECTION_PRIORITY = 1100;
const OWN_WALLET_PRIORITY = 1000;
const VIEW_WALLET_PRIORITY = 900;
const ACTION_PRIORITY = 800;
const SETTING_PRIORITY = 700;
const CATALOG_APP_PRIORITY = 500;
const SITE_PRIORITY = 400;
const RECENT_SEARCH_PRIORITY = 300;
const CHAT_PRIORITY = 200;
// Below every token, so a token that shares the name or the ticker of a market ranks above it
const HELD_FUTURES_MARKET_PRIORITY = -100;
const FUTURES_MARKET_PRIORITY = -200;
const ADDON_ITEM_PRIORITY = -300;

const WALLET_ADDRESS_MIN_SUBSTRING_LENGTH = 4;
const TELEGRAM_HOSTS = new Set(['t.me', 'telegram.me']);
const WWW_PREFIX_REGEX = /^www\./;

/** The token catalog with the swap tokens it lacks, limited to the networks of the account */
export function buildTokenDocuments(
  lang: LangFn,
  accountChains: Account['byChain'],
  catalogTokens?: UserToken[],
  swapTokens?: UserSwapToken[],
  trackedTokenIds?: string[],
): SearchResultDocument[] {
  const documents: SearchResultDocument[] = [];
  const addedTokenIds = new Set<string>();

  function addToken(token: TokenType) {
    if (addedTokenIds.has(token.tokenId) || !(token.chain in accountChains)) return;

    addedTokenIds.add(token.tokenId);
    const payload: SearchResult = { kind: 'token', token };
    documents.push(buildTokenSearchDocument(lang, token, `token:${token.tokenId}`, payload, trackedTokenIds));
  }

  catalogTokens?.forEach(addToken);
  swapTokens?.forEach(addToken);

  return documents;
}

/** Ranks the results with the token rules of the token search, so a look-alike never outranks trusted USDT */
export function compareResultHits(a: SearchHit<SearchResult>, b: SearchHit<SearchResult>) {
  return compareTokenHits(a, b, getResultToken(a.document.payload), getResultToken(b.document.payload));
}

/** The visible NFTs of the account and the collections they belong to */
export function buildCollectibleDocuments(
  nftsByAddress: Record<string, ApiNft>,
  blacklistedAddresses?: string[],
  whitelistedAddresses?: string[],
  areUnverifiedNftsHidden?: boolean,
): SearchResultDocument[] {
  const blacklistedSet = new Set(blacklistedAddresses);
  const whitelistedSet = new Set(whitelistedAddresses);
  const documents: SearchResultDocument[] = [];

  for (const nft of Object.values(nftsByAddress)) {
    if (!getIsNftVisible(nft, blacklistedSet, whitelistedSet, areUnverifiedNftsHidden)) continue;

    documents.push({
      id: `nft:${nft.chain}_${nft.address}`,
      typePriority: NFT_PRIORITY,
      fields: buildSearchFields([
        [nft.name, 'title'],
        [nft.collectionName, 'alias'],
        [nft.address, 'address'],
        [nft.description, 'description'],
      ]),
      payload: { kind: 'nft', nft },
    });
  }

  const { byKey } = buildNftCollectionIndex(
    nftsByAddress, blacklistedAddresses, whitelistedAddresses, areUnverifiedNftsHidden,
  );
  for (const [key, collection] of byKey) {
    const { name } = collection;
    if (!name) continue;

    documents.push({
      id: `collection:${key}`,
      typePriority: COLLECTION_PRIORITY,
      fields: buildSearchFields([[name, 'title'], [collection.address, 'address']]),
      payload: { kind: 'collection', collection: { ...collection, name } },
    });
  }

  return documents;
}

/** Whether the Hidden NFTs settings screen has anything to show, as in `SettingsAssets` */
export function getHasHiddenNfts(
  nftsByAddress: Record<string, ApiNft>,
  blacklistedAddresses?: string[],
  areUnverifiedNftsHidden?: boolean,
) {
  const blacklistedSet = new Set(blacklistedAddresses);

  return Object.values(nftsByAddress).some((nft) => getIsNftHideable(nft, blacklistedSet, areUnverifiedNftsHidden));
}

/**
 * The Explore catalog and the connected apps. A catalog app connected to the account ranks as a connected one,
 * and a connected app missing from the catalog gets a document of its own. A catalog app and a connected app are the
 * same app when `getAppIdentity` of their links is the same.
 */
export function buildAppDocuments(catalogSites?: ApiSite[], dapps?: StoredDappConnection[]): SearchResultDocument[] {
  const connectedIdentities = new Set(dapps?.map(({ url }) => getAppIdentity(url)));
  const catalogIdentities = new Set<string>();
  const addedUrls = new Set<string>();
  const documents: SearchResultDocument[] = [];

  catalogSites?.forEach(({ url, name, description, icon, isExternal }) => {
    if (addedUrls.has(url)) return;

    const identity = getAppIdentity(url);
    addedUrls.add(url);
    catalogIdentities.add(identity);
    documents.push(buildAppDocument(
      { kind: 'app', url, name, description, iconUrl: icon, isExternal },
      connectedIdentities.has(identity),
    ));
  });

  dapps?.forEach(({ url, name, iconUrl }) => {
    if (catalogIdentities.has(getAppIdentity(url)) || addedUrls.has(url)) return;

    addedUrls.add(url);
    documents.push(buildAppDocument({ kind: 'app', url, name, iconUrl }, true));
  });

  return documents;
}

/**
 * The Futures markets of the catalog, by their names, tickers, labels and keywords. A delisted market is left out,
 * unless the account holds a position in it, so the position can still be found and closed.
 */
export function buildFuturesMarketDocuments(
  assets: ApiPerpsMarketAsset[],
  positions: ApiPerpsAccountPosition[] = [],
): SearchResultDocument[] {
  const positionsByAssetId = buildCollectionByKey(positions, 'assetId');
  const documents: SearchResultDocument[] = [];

  for (const asset of assets) {
    const position = positionsByAssetId[asset.id];
    if (!position && !isListedAsset(asset)) continue;

    const values: SearchFieldValue[] = [[asset.displayName, 'title'], [asset.symbol, 'symbol'], [asset.label, 'alias']];
    for (const keyword of asset.keywords ?? []) {
      values.push([keyword, 'keyword']);
    }

    documents.push({
      id: `futuresMarket:${asset.id}`,
      typePriority: position ? HELD_FUTURES_MARKET_PRIORITY : FUTURES_MARKET_PRIORITY,
      fields: buildSearchFields(values),
      payload: { kind: 'futuresMarket', asset, position },
    });
  }

  return documents;
}

/** The items the addon shows at once, by their titles. Several of its sections can show one item. */
export function buildAddonItemDocuments(items: UiAddonSearchItem[]): SearchResultDocument[] {
  const documentsById = new Map<string, SearchResultDocument>();
  for (const item of items) {
    const document = buildAddonItemDocument(item, true);
    if (!documentsById.has(document.id)) documentsById.set(document.id, document);
  }

  return [...documentsById.values()];
}

/**
 * The items the addon found, in its order. They are never searched, and one that the addon shows at once too keeps its
 * document among `featuredDocuments`, so it shows once.
 */
export function buildFoundAddonItemDocuments(
  items: UiAddonSearchItem[], featuredDocuments: SearchResultDocument[],
): SearchResultDocument[] {
  const featuredById = buildCollectionByKey(featuredDocuments, 'id');

  return items.map((item) => {
    const document = buildAddonItemDocument(item);

    return featuredById[document.id] ?? document;
  });
}

/** Every wallet of the network: by its name and domains, and by any part of its address from 4 characters */
export function buildWalletDocuments(accounts: Array<[string, Account]>): SearchResultDocument[] {
  return accounts.map(([accountId, account]) => {
    const fields = buildSearchFields([[getAccountTitle(account), 'title']]);
    for (const { address, domain } of Object.values(account.byChain)) {
      if (domain) fields.push({ kind: 'domain', value: domain });
      fields.push({ kind: 'address', value: address, minSubstringLength: WALLET_ADDRESS_MIN_SUBSTRING_LENGTH });
    }

    return {
      id: `wallet:${accountId}`,
      typePriority: isViewAccount(account.type) ? VIEW_WALLET_PRIORITY : OWN_WALLET_PRIORITY,
      fields,
      payload: { kind: 'wallet', accountId, account },
    };
  });
}

/** A wallet found by its typed address or domain. Only the same address or domain matches it. */
export function buildExternalWalletDocument(
  wallet: Extract<SearchResult, { kind: 'externalWallet' }>,
): SearchResultDocument {
  const { chain, address, domain } = wallet;

  return {
    id: `externalWallet:${chain}:${address}`,
    typePriority: EXTERNAL_WALLET_PRIORITY,
    fields: [domain ? { kind: 'domain', value: domain } : { kind: 'address', value: address }],
    payload: wallet,
  };
}

/** The actions of the home screen buttons. A view-only wallet has none. */
export function buildActionDocuments(
  lang: LangFn,
  { isViewMode, isSwapDisabled, isStakingDisabled, canBuyWithCard }: SearchActionAvailability,
): SearchResultDocument[] {
  if (isViewMode) return [];

  return SEARCH_ACTION_ENTRIES
    .filter(({ id }) => {
      switch (id) {
        case 'swap':
          return !isSwapDisabled;
        case 'earn':
          return !isStakingDisabled;
        case 'buyWithCard':
          return canBuyWithCard;
        default:
          return true;
      }
    })
    .map((entry) => buildActionDocument(lang, entry));
}

/** The settings screens, each available under the same conditions as its item in Settings */
export function buildSettingDocuments(
  lang: LangFn,
  { account, walletVersions, ...availability }: SearchSettingAvailability,
): SearchResultDocument[] {
  const settingsAvailability: SettingsAvailability = {
    ...availability,
    accountType: account?.type,
    isTemporaryAccount: account?.isTemporary,
    hasWalletVersions: Boolean(walletVersions?.some(getIsWalletVersionListed)),
  };

  return SEARCH_SETTING_ENTRIES
    .filter(({ state }) => getIsSettingAvailable(state, settingsAvailability))
    .map((entry) => buildSettingDocument(lang, entry));
}

/** The browser history, titled from the Explore catalog or by the host */
export function buildSiteDocuments(
  urls: string[],
  visitDatesByUrl?: Record<string, number>,
  catalogSites?: ApiSite[],
): SearchResultDocument[] {
  return urls.map((url) => {
    const site = findSiteByUrl(catalogSites, url);
    const title = site?.name ?? getHostnameFromUrl(url);

    return {
      id: `site:${url}`,
      typePriority: SITE_PRIORITY,
      fields: buildSearchFields([[title, 'title'], [url, 'url']]),
      payload: { kind: 'site', url, title, isExternal: site?.isExternal, visitedAt: visitDatesByUrl?.[url] },
    };
  });
}

export function buildRecentSearchDocuments(
  searchHistory: NonNullable<AccountState['searchHistory']>,
): SearchResultDocument[] {
  return searchHistory.map(({ query, date }) => ({
    id: `recentSearch:${query.toLowerCase()}`,
    typePriority: RECENT_SEARCH_PRIORITY,
    fields: buildSearchFields([[query, 'title']]),
    payload: { kind: 'recentSearch', query, searchedAt: date },
  }));
}

/** The Agent's chats that its own search found, by their titles and previews */
export function buildChatDocuments(lang: LangFn, items: AgentThreadListItemV2[]): SearchResultDocument[] {
  return items.map((item) => ({
    id: `chat:${item.thread.id}`,
    typePriority: CHAT_PRIORITY,
    fields: buildSearchFields([[getAgentThreadTitle(lang, item), 'title'], [item.preview, 'description']]),
    payload: { kind: 'chat', item },
  }));
}

function getResultToken(result: SearchResult) {
  return result.kind === 'token' ? result.token : undefined;
}

function buildAppDocument(app: Extract<SearchResult, { kind: 'app' }>, isConnected: boolean): SearchResultDocument {
  return {
    id: `app:${app.url}`,
    typePriority: isConnected ? CONNECTED_APP_PRIORITY : CATALOG_APP_PRIORITY,
    fields: buildSearchFields([
      [app.name, 'title'],
      [app.description, 'description'],
      [app.url, 'url'],
      [getHostnameFromUrl(app.url), 'domain'],
    ]),
    payload: app,
  };
}

/**
 * The app behind a link, identified as on iOS: by the host without `www.`. Every Telegram mini app is on the same
 * host, so a Telegram link is identified by its bot.
 */
export function getAppIdentity(url: string) {
  const parsedUrl = safeParseUrl(url);
  if (!parsedUrl) return url;

  const host = parsedUrl.hostname.replace(WWW_PREFIX_REGEX, '');
  const bot = TELEGRAM_HOSTS.has(host) ? parsedUrl.pathname.split('/').find(Boolean) : undefined;

  return bot ? `t.me/${bot.toLowerCase()}` : host;
}

function buildAddonItemDocument(item: UiAddonSearchItem, isFeatured?: boolean): SearchResultDocument {
  return {
    id: `addonItem:${item.key}`,
    typePriority: ADDON_ITEM_PRIORITY,
    fields: buildSearchFields([[item.title, 'title']]),
    payload: { kind: 'addonItem', item, isFeatured },
  };
}

function buildActionDocument(lang: LangFn, entry: SearchActionEntry): SearchResultDocument {
  return {
    id: `action:${entry.id}`,
    typePriority: ACTION_PRIORITY,
    fields: buildAppEntryFields(lang, entry),
    payload: { kind: 'action', entry },
  };
}

function buildSettingDocument(lang: LangFn, entry: SearchSettingEntry): SearchResultDocument {
  return {
    id: `setting:${entry.state}`,
    typePriority: SETTING_PRIORITY,
    fields: buildAppEntryFields(lang, entry, entry.subtitleKey),
    payload: { kind: 'setting', entry },
  };
}

/** The fields of the iOS `UniversalSearchAppEntries`: the title, then each key and alias in English and translated */
function buildAppEntryFields(
  lang: LangFn,
  { titleKey, aliasKeys = [], keywords = [] }: SearchAppEntry,
  subtitleKey?: string,
) {
  const values: SearchFieldValue[] = [[lang(titleKey), 'title']];
  for (const key of [titleKey, ...aliasKeys]) {
    values.push([key, 'alias'], [lang(key), 'alias']);
  }
  for (const keyword of keywords) {
    values.push([keyword, 'keyword']);
  }
  if (subtitleKey) values.push([lang(subtitleKey), 'description']);

  return buildSearchFields(values);
}
