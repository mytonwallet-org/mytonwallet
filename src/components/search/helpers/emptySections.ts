import type { ApiNetwork, ApiSite } from '../../../api/types';
import type { SearchEmptySection, SearchEmptySectionMode } from '../../../global/types';
import type { AgentV2StarterHintsView } from '../../agentV2/useAgentSuggestions';
import type { SearchResult, SearchSection } from '../types';
import type { SearchResultDocument } from './sources';

import { MYCOIN_MAINNET } from '../../../config';
import { getChainConfig, getDisplayOrderedChains } from '../../../util/chain';
import withCache from '../../../util/withCache';
import { MAX_SECTION_RESULTS } from './sections';
import { getAppIdentity } from './sources';

export interface SearchEmptyData {
  /** The tokens of the account's networks, so the lists below leave out the networks the account lacks */
  tokenDocuments: SearchResultDocument[];
  appDocuments: SearchResultDocument[];
  catalogSites?: ApiSite[];
  network: ApiNetwork;
  recentTokenIds?: string[];
  browserHistory?: string[];
  /** The Agent's chats, pinned first, then by their last activity */
  chats: SearchResult[];
  suggestions?: AgentV2StarterHintsView;
  hasSupport?: boolean;
  chosenModes?: Partial<Record<SearchEmptySection, SearchEmptySectionMode>>;
}

const START_CHAT_RESULT: SearchResult = { kind: 'askAgent' };
const MAX_CHAT_SUGGESTIONS = 6;

// Android's Trending list: MY on the mainnet, then the native coins and the stablecoins of every network
const getTrendingTokenIds = withCache((network: ApiNetwork) => {
  const chains = getDisplayOrderedChains();

  return [
    network === 'mainnet' ? MYCOIN_MAINNET.tokenId : undefined,
    ...chains.map((chain) => getChainConfig(chain).nativeToken.tokenId),
    ...chains.flatMap((chain) => {
      const { usdtTokenId, usdcTokenId } = getChainConfig(chain);
      return [usdtTokenId[network], usdcTokenId?.[network]];
    }),
  ];
});

/**
 * The sections of the empty query: Chats, Tokens and Stocks, Apps. Each shows its Recent list or a second one -
 * the Agent's suggestions for the chats, a fixed Trending list for the tokens and the apps.
 *
 * The mode the user chose wins while it has something to show; before any choice, Recent does when it has.
 * A section with nothing in either mode is left out, except Chats, whose Recent list offers to start a chat.
 */
export function buildSearchEmptySections(data: SearchEmptyData): SearchSection[] {
  const sections = [buildChatsSection(data)];

  const tokensSection = buildTokensSection(data);
  if (tokensSection) sections.push(tokensSection);

  const appsSection = buildAppsSection(data);
  if (appsSection) sections.push(appsSection);

  return sections;
}

// Suggestions need a switch of their own, while Recent always has a row: the chats, or the one that starts a chat
function buildChatsSection({ chats, suggestions, hasSupport, chosenModes }: SearchEmptyData): SearchSection {
  const hasChats = chats.length > 0;
  const recent = hasChats ? chats.slice(0, MAX_SECTION_RESULTS) : [START_CHAT_RESULT];

  if (!suggestions || (!suggestions.hints.length && !hasSupport)) {
    return {
      key: 'chats',
      results: recent,
      emptyMode: { section: 'chats', mode: 'recent', modes: hasChats ? ['recent'] : [] },
    };
  }

  const mode = chosenModes?.chats ?? (hasChats ? 'recent' : 'suggested');
  const hintLimit = hasSupport ? MAX_CHAT_SUGGESTIONS - 1 : MAX_CHAT_SUGGESTIONS;

  return {
    key: 'chats',
    results: mode === 'recent' ? recent : [],
    suggestions: mode === 'suggested' ? {
      starterHints: suggestions.starterHints,
      hints: suggestions.hints.slice(0, hintLimit),
      hasSupport,
    } : undefined,
    emptyMode: { section: 'chats', mode, modes: ['recent', 'suggested'] },
  };
}

function buildTokensSection({
  tokenDocuments, network, recentTokenIds = [], chosenModes,
}: SearchEmptyData) {
  const tokensByTokenId = new Map<string, SearchResult>();
  for (const { payload } of tokenDocuments) {
    if (payload.kind === 'token') tokensByTokenId.set(payload.token.tokenId, payload);
  }

  return buildRecentOrTrendingSection(
    'tokens',
    pickResults(recentTokenIds, tokensByTokenId),
    pickResults(getTrendingTokenIds(network), tokensByTokenId),
    chosenModes?.tokens,
  );
}

// A visited site stands for its app (`getAppIdentity`), and the apps it brings come newest first, each once
function buildAppsSection({
  appDocuments, catalogSites = [], browserHistory = [], chosenModes,
}: SearchEmptyData) {
  const appsByUrl = new Map<string, SearchResult>();
  const appsByIdentity = new Map<string, SearchResult>();
  for (const { payload } of appDocuments) {
    if (payload.kind !== 'app') continue;

    const identity = getAppIdentity(payload.url);
    appsByUrl.set(payload.url, payload);
    if (!appsByIdentity.has(identity)) appsByIdentity.set(identity, payload);
  }

  const featuredUrls = catalogSites.filter(({ isFeatured }) => isFeatured).map(({ url }) => url);

  return buildRecentOrTrendingSection(
    'apps',
    pickResults(browserHistory.map(getAppIdentity), appsByIdentity),
    pickResults(featuredUrls, appsByUrl),
    chosenModes?.apps,
  );
}

function buildRecentOrTrendingSection(
  section: Exclude<SearchEmptySection, 'chats'>,
  recent: SearchResult[],
  trending: SearchResult[],
  chosenMode?: SearchEmptySectionMode,
): SearchSection | undefined {
  const modes: SearchEmptySectionMode[] = [];
  if (recent.length) modes.push('recent');
  if (trending.length) modes.push('suggested');
  if (!modes.length) return undefined;

  const mode = chosenMode && modes.includes(chosenMode) ? chosenMode : modes[0];

  return {
    key: section,
    results: mode === 'recent' ? recent : trending,
    emptyMode: { section, mode, modes },
  };
}

/** The results found by the keys, in their order, each once, up to a section's limit */
function pickResults(keys: (string | undefined)[], resultsByKey: Map<string, SearchResult>) {
  const results: SearchResult[] = [];
  for (const key of keys) {
    const result = key && resultsByKey.get(key);
    if (result && !results.includes(result)) results.push(result);
    if (results.length === MAX_SECTION_RESULTS) break;
  }

  return results;
}
