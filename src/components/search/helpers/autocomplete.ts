import type { LangFn } from '../../../util/langProvider';
import type { SearchAutocomplete, SearchResult } from '../types';

import { getAccountTitle } from '../../../util/account';
import { normalizeSearchText } from '../../../util/search/searchEngine';
import { shortenAddress } from '../../../util/shortenAddress';
import { getTokenName } from '../../../util/tokens';
import { getHostnameFromUrl } from '../../../util/url';
import { getAgentThreadTitle } from '../../agentV2/agentThreadListSections';
import { getPerpsAssetName } from '../../futures/helpers/formatPerps';

interface AutocompleteTarget {
  /** The text that the typed query completes to */
  title?: string;
  label?: string;
}

/**
 * The completion of the query by its best match, as on iOS and Android: the rest of the best match title and the
 * label of what `Enter` does with it. The title must start with the query, ignoring case and diacritics.
 */
export function buildSearchAutocomplete(
  lang: LangFn,
  result: SearchResult,
  query: string,
  areTokenNamesLocalized?: boolean,
): SearchAutocomplete | undefined {
  const { title, label } = getAutocompleteTarget(lang, result, query, areTokenNamesLocalized);
  if (!title || !label) return undefined;

  const rest = getTitleRest(title, query);
  if (rest === undefined) return undefined;

  return { query, rest, label, isAgent: result.kind === 'askAgent' };
}

// The Agent and the typed links complete to the query itself, so only their labels follow it
function getAutocompleteTarget(
  lang: LangFn,
  result: SearchResult,
  query: string,
  areTokenNamesLocalized?: boolean,
): AutocompleteTarget {
  switch (result.kind) {
    case 'token':
      return { title: getTokenName(lang, result.token, areTokenNamesLocalized), label: lang('Open Token') };
    case 'nft':
      return { title: result.nft.name, label: lang('Open Collectible') };
    case 'collection':
      return { title: result.collection.name, label: lang('Open Collection') };
    case 'app':
      return { title: result.name, label: lang('Open App') };
    case 'futuresMarket':
      return { title: getPerpsAssetName(result.asset), label: lang('Open') };
    case 'wallet':
      return { title: getAccountTitle(result.account), label: lang('Open Wallet') };
    case 'externalWallet': {
      // The shortened title cannot complete the full address, but Enter still opens the wallet
      const isExactAddress = normalizeSearchText(query) === normalizeSearchText(result.address);
      return {
        title: result.addressName ?? result.domain ?? (isExactAddress ? query : shortenAddress(result.address)),
        label: lang('Open Wallet'),
      };
    }
    case 'action':
    case 'setting':
      return { title: lang(result.entry.titleKey), label: lang('Open') };
    case 'site': {
      const host = getHostnameFromUrl(result.url);

      // A site missing from the Explore catalog is titled by its host, which the completion already shows
      return { title: host, label: result.title !== host ? result.title : lang('Open Website') };
    }
    case 'recentSearch':
      return { title: result.query, label: lang('Search in Google') };
    case 'chat':
      return { title: getAgentThreadTitle(lang, result.item), label: lang('Open Chat') };
    case 'askAgent':
      return { title: query, label: lang('Ask Agent') };
    case 'openWebsite':
      return { title: query, label: lang('Open Website') };
    case 'openInApp':
      return { title: query, label: lang('Open in App') };
    // Never the best match
    case 'addonItem':
    case 'addonSearch':
    case 'searchWeb':
      return {};
  }
}

/**
 * Normalization can change the length of the text: `ﬁ` becomes `fi`, and a decomposed `é` loses its accent mark.
 * So the typed part of the title is its longest start that normalizes to the normalized query.
 */
function getTitleRest(title: string, query: string) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizeSearchText(title).startsWith(normalizedQuery)) return undefined;

  for (let end = title.length; end > 0; end--) {
    const normalizedStart = normalizeSearchText(title.slice(0, end));
    if (normalizedStart === normalizedQuery) return title.slice(end);
    if (normalizedStart.length < normalizedQuery.length) return undefined;
  }

  return undefined;
}
