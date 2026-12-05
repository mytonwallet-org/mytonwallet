import { getActions } from '../global';

import type { ApiSite } from '../api/types';
import type { ReservedTab } from './openUrl';

import { getIsInAppBrowserUrl, openUrl } from './openUrl';
import { getHostnameFromUrl, isValidUrl, normalizeUrl } from './url';

const GOOGLE_SEARCH_URL = 'https://www.google.com/search?q=';

export function findSiteByUrl(sites?: ApiSite[], targetUrl?: string): ApiSite | undefined {
  return sites?.find(({ url }) => url === targetUrl);
}

/** Returns whether the site opens in the in-app browser */
export function openSite(originalUrl: string, isExternal?: boolean, title?: string, reservedTab?: ReservedTab) {
  let url = normalizeUrl(originalUrl);
  if (!isValidUrl(url)) {
    url = buildWebSearchUrl(originalUrl);
  } else {
    getActions().addSiteToBrowserHistory({ url });
  }

  void openUrl(url, { isExternal, title, subtitle: getHostnameFromUrl(url), reservedTab });

  return getIsInAppBrowserUrl(url, isExternal);
}

/** Searches the web for the text, also one that looks like a site. Returns whether the results open in the in-app browser. */
export function openWebSearch(query: string) {
  const url = buildWebSearchUrl(query);
  void openUrl(url, { subtitle: getHostnameFromUrl(url) });

  return getIsInAppBrowserUrl(url);
}

function buildWebSearchUrl(query: string) {
  return `${GOOGLE_SEARCH_URL}${encodeURIComponent(query)}`;
}
