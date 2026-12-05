import { useEffect, useState } from '../../../lib/teact/teact';

import type { UiAddonSearchItem } from '../../../addons';
import type { LangCode } from '../../../global/types';

import { logDebugError } from '../../../util/logs';
import { getUiAddon } from '../../../addons';

import useLang from '../../../hooks/useLang';
import { useStateRef } from '../../../hooks/useStateRef';

const FIND_DELAY_MS = 250;

/**
 * The items of the addon that it finds for the query, best first, read once typing rests.
 *
 * The matches stay while the next query is typed, until its answer replaces them, so their section doesn't empty and
 * fill again with each key. A query too short to search, a read that fails and the addon turned off leave none.
 */
export default function useAddonSearchFound(query: string, isEnabled: boolean) {
  const { code: langCode } = useLang();
  const [items, setItems] = useState<UiAddonSearchItem[]>();
  const queryRef = useStateRef(query);
  const addonSearch = getUiAddon()?.search;
  const searchedQuery = isEnabled && addonSearch ? addonSearch.normalizeQuery(query) : '';

  useEffect(() => {
    if (!searchedQuery) {
      setItems(undefined);
      return undefined;
    }

    let isCurrent = true;
    const timeout = window.setTimeout(async () => {
      const result = await findAddonItems(queryRef.current, langCode);
      if (isCurrent) setItems(result);
    }, FIND_DELAY_MS);

    return () => {
      isCurrent = false;
      window.clearTimeout(timeout);
    };
  }, [searchedQuery, langCode, queryRef]);

  return searchedQuery ? items : undefined;
}

// The addon's search code loads with its first query, so a failed chunk load is a failed read
async function findAddonItems(text: string, langCode?: LangCode) {
  try {
    return await getUiAddon()?.search?.find(text, langCode);
  } catch (err) {
    logDebugError('useAddonSearchFound', err);
    return undefined;
  }
}
