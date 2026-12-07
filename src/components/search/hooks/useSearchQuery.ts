import { useEffect, useRef } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { GlobalState } from '../../../global/types';

import { getIsPortrait } from '../../../hooks/useDeviceScreen';
import useForceUpdate from '../../../hooks/useForceUpdate';
import useLastCallback from '../../../hooks/useLastCallback';
import useSyncEffect from '../../../hooks/useSyncEffect';

/**
 * The query typed in the search field. It stays in the state of the toolbar that shows the field and reaches
 * `global.search.query` only when the search is suspended and when this toolbar unmounts.
 *
 * The field is empty unless the search is open. While a result is open, the suspended search keeps the query in the
 * global state alone, and the field takes it back when the search resumes, as on iOS. The query changes in the same
 * render as the search, so the results of a resumed search never see an empty one.
 *
 * The portrait and landscape layouts have toolbars of their own. Across the phone breakpoint one unmounts and the
 * other mounts, in either order, so a query written to the global state later replaces the local one. A toolbar
 * that unmounts in the same layout leaves with its screen, e.g. `Main` with the landscape one, and closes the search.
 */
export default function useSearchQuery(isPortrait: boolean, search?: GlobalState['search']) {
  const { openSearch, closeSearch } = getActions();

  const isOpen = Boolean(search?.isOpen);
  const savedQuery = search?.query;
  const queryRef = useRef('');
  const forceUpdate = useForceUpdate();

  useSyncEffect(() => {
    if (!isOpen) {
      queryRef.current = '';
    } else if (savedQuery !== undefined) {
      queryRef.current = savedQuery;
    }
  }, [isOpen, savedQuery]);

  const setQuery = useLastCallback((query: string) => {
    queryRef.current = query;
    forceUpdate();
  });

  const handleUnmount = useLastCallback(() => {
    if (!search) return;

    if (Boolean(getIsPortrait()) === isPortrait) {
      closeSearch();
    } else if (search.isOpen) {
      openSearch({ query: queryRef.current });
    }
  });

  useEffect(() => handleUnmount, [handleUnmount]);

  return [queryRef.current, setQuery] as const;
}
