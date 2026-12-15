import { getIsPageHidden } from '../util/backgroundMode';
import useDerivedState from './useDerivedState';

/** Unlike `useIsInForeground`, stays `true` while the window is only unfocused, e.g. behind DevTools or another app */
export default function useIsPageVisible() {
  return !useDerivedState(getIsPageHidden);
}
