import type { SearchResult } from '../types';

import { isSelfDeeplink } from '../../../util/deeplink';
import { getHasSentSecret, WEB_SCHEME_REGEX } from '../../../util/secretPhrase';
import { isValidUrl, normalizeUrl, safeParseUrl } from '../../../util/url';
import { getAddressChains } from './addressLookup';

export type SearchLinkResult = Extract<SearchResult, { kind: 'openWebsite' | 'openInApp' }>;

const WHITESPACE_REGEX = /\s/;

/**
 * The link that a query without spaces stands for: a deeplink of the app, or else a website. A website needs an
 * `http(s)` scheme or a dot in a bare host. A domain of a network, such as `wallet.ton` or `name.t.me`, names a wallet
 * rather than a website, while a page under it, with a path, a query or a fragment, is a website.
 *
 * Text with a secret, as `getHasSentSecret` finds it, is no link, even with the words joined by dots, slashes or URL
 * escapes: opening it would send the secret in a request and keep it in the browser history.
 */
export function buildLinkResult(query: string): SearchLinkResult | undefined {
  if (WHITESPACE_REGEX.test(query) || getHasSentSecret(query)) return undefined;
  if (isSelfDeeplink(query)) return { kind: 'openInApp', url: query };

  const url = normalizeUrl(query);
  if (isSelfDeeplink(url)) return { kind: 'openInApp', url };

  const isWebsite = (WEB_SCHEME_REGEX.test(query) || query.includes('.'))
    && isValidUrl(url)
    && !getIsWalletDomain(new URL(url));

  // The URL is kept in its parsed form, which `getIsOpeningLink` compares
  return isWebsite ? { kind: 'openWebsite', url: new URL(url).href, title: query } : undefined;
}

/**
 * Whether the result opens the page of the website link. The scheme and the host ignore case, and a default port or
 * an empty path make no difference, while another path, query or fragment is another page.
 */
export function getIsOpeningLink(result: SearchResult, link: SearchLinkResult) {
  return link.kind === 'openWebsite'
    && (result.kind === 'app' || result.kind === 'site')
    && safeParseUrl(result.url)?.href === link.url;
}

function getIsWalletDomain({ hostname, pathname, search, hash }: URL) {
  return pathname === '/' && !search && !hash && getAddressChains(hostname).length > 0;
}
