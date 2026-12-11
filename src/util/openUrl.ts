import { getActions, getGlobal } from '../global';

import { IS_PRODUCTION, SUBPROJECT_URL_MASK } from '../config';
import { closeAllOverlays } from '../global/helpers/misc';
import { selectCurrentAccount } from '../global/selectors';
import { isInIframeWhitelist, isTelegramUrl, safeParseUrl } from './url';
import { IS_ELECTRON } from './windowEnvironment';

const [, SUBPROJECT_HOST_ENDING] = SUBPROJECT_URL_MASK.split('*');
// Desktop shells pass every `window.open` URL to the system, which opens other schemes with local programs
const ELECTRON_EXTERNAL_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export type OpenUrlOptions = {
  isExternal?: boolean;
  title?: string;
  subtitle?: string;
  /** Trace id of the TON transaction the explorer page shows, which lets the in-app browser switch it to any explorer */
  traceId?: string;
  shouldSkipOverlayClose?: boolean;
  reservedTab?: ReservedTab;
};

export type ReservedTab = {
  navigate: (url: string) => void;
  release: NoneToVoidFunction;
};

export async function openUrl(url: string, options?: OpenUrlOptions) {
  if (isSubproject(url)) {
    url = `${url}#${buildSubprojectContext()}`;
  }

  if (getIsInAppBrowserUrl(url, options?.isExternal)) {
    if (!options?.shouldSkipOverlayClose) {
      await closeAllOverlays();
    }

    getActions().openBrowser({
      url,
      title: options?.title,
      subtitle: options?.subtitle,
      traceId: options?.traceId,
    });
  } else {
    if (IS_ELECTRON && !ELECTRON_EXTERNAL_URL_PROTOCOLS.has(safeParseUrl(url)?.protocol ?? '')) {
      return;
    }

    if (options?.reservedTab) {
      options.reservedTab.navigate(url);
      return;
    }

    window.open(url, '_blank', 'noopener');
  }
}

/** Opens an empty tab while the click still allows it, for a page that opens after a request */
export function reserveTab(): ReservedTab | undefined {
  // `noopener` leaves no handle to the tab, so the opener is cleared before the page loads instead
  const tab = window.open('', '_blank');
  if (!tab) return undefined;

  let isSettled = false;
  return {
    navigate(url) {
      isSettled = true;
      if (tab.closed) {
        window.open(url, '_blank', 'noopener');
        return;
      }
      // eslint-disable-next-line no-null/no-null
      tab.opener = null;
      tab.location.href = url;
    },
    release() {
      if (isSettled) return;
      isSettled = true;
      tab.close();
    },
  };
}

/** The page opens in the in-app browser, not in a new tab or another app */
export function getIsInAppBrowserUrl(url: string, isExternal?: boolean) {
  return !isExternal
    && url.startsWith('http')
    && (isSubproject(url) || isInIframeWhitelist(url))
    && !isTelegramUrl(url);
}

function buildSubprojectContext() {
  const global = getGlobal();
  const { theme, langCode, baseCurrency } = global.settings;
  const account = selectCurrentAccount(global);

  const addresses = Object.entries(account?.byChain ?? {})
    .map(([chain, wallet]) => (wallet?.address ? `${chain}:${wallet.address}` : undefined))
    .filter(Boolean)
    .join(',');

  return new URLSearchParams({
    theme,
    lang: langCode,
    baseCurrency,
    ...(addresses && { addresses }),
  });
}

export function isSubproject(url: string) {
  const { host } = new URL(url);
  return host.endsWith(SUBPROJECT_HOST_ENDING) || (!IS_PRODUCTION && host.startsWith('localhost:432'));
}

export function handleUrlClick(
  e: React.MouseEvent<HTMLAnchorElement, MouseEvent>,
  options?: OpenUrlOptions,
) {
  e.preventDefault();
  void openUrl(e.currentTarget.href, {
    ...options,
    isExternal: e.shiftKey || e.ctrlKey || e.metaKey,
  });
}
