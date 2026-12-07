import { useEffect } from '../lib/teact/teact';

import useInterval from './useInterval';
import useIsInForeground from './useIsInForeground';
import useLastCallback from './useLastCallback';

/**
 * Calls `callback` when a screen shows its data, then every `interval` while the screen stays active and the app is
 * in the foreground. Without `interval` the screen loads the data only when it shows.
 *
 * A change of `dependencies`, such as another market or language, loads the data again right away.
 */
export default function usePolling(
  callback: NoneToVoidFunction,
  isActive?: boolean,
  interval?: number,
  dependencies: readonly unknown[] = [],
) {
  const isInForeground = useIsInForeground();
  const isEnabled = Boolean(isActive && isInForeground);
  const refresh = useLastCallback(callback);

  useEffect(() => {
    if (isEnabled) refresh();
    // eslint-disable-next-line react-hooks-static-deps/exhaustive-deps
  }, [isEnabled, refresh, ...dependencies]);

  useInterval(refresh, isEnabled ? interval : undefined, true);
}
