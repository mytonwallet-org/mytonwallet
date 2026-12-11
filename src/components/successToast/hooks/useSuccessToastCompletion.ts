import { useEffect } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { SuccessToastType } from '../../../global/types';

import useCurrentOrPrev from '../../../hooks/useCurrentOrPrev';
import useLastCallback from '../../../hooks/useLastCallback';
import useTimeout from '../../../hooks/useTimeout';

// By then the success toast veil covers the confirmation
const CLOSE_DELAY = 150;

/** Returns the last screen before `isComplete`, as the success toast copies it while the flow closes under its veil */
export default function useSuccessToastCompletion<Screen>(
  screen: Screen,
  isComplete: boolean,
  getToast: () => SuccessToastType,
  onClose: NoneToVoidFunction,
) {
  const shownScreen = useCurrentOrPrev(isComplete ? undefined : screen, true) ?? screen;
  const getLastToast = useLastCallback(getToast);

  useEffect(() => {
    if (isComplete) getActions().showSuccessToast(getLastToast());
  }, [isComplete, getLastToast]);

  useTimeout(onClose, isComplete ? CLOSE_DELAY : undefined);

  return shownScreen;
}
