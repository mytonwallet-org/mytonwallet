import { useEffect, useState } from '../lib/teact/teact';

import useTimeout from './useTimeout';

/**
 * Holds the previous value while its content leaves the screen. `getExitDuration` tells how long the leave from one
 * value to another takes, and a change it gives no duration for applies at once.
 */
export default function useValueAfterExit<T>(value: T, getExitDuration: (from: T, to: T) => number | undefined) {
  const [state, setState] = useState<{ shown: T; exited?: T; hasExited?: true }>({ shown: value });
  const exitDuration = state.shown !== value ? getExitDuration(state.shown, value) : undefined;
  const isLeaving = exitDuration !== undefined;

  useTimeout(() => setState({ shown: value, exited: state.shown, hasExited: true }), exitDuration, [value]);

  useEffect(() => {
    if (!isLeaving && state.shown !== value) setState({ shown: value });
  }, [isLeaving, state.shown, value]);

  const hasEntered = Boolean(state.hasExited) && state.shown === value;

  return {
    shown: isLeaving ? state.shown : value,
    isLeaving,
    /** The value came after the leave of `exited`, so its content enters rather than just stands there */
    hasEntered,
    exited: hasEntered ? state.exited : undefined,
  };
}
