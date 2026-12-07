import type { ElementRef } from '../../../lib/teact/teact';
import { useEffect, useRef } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { GlobalState, OpenableSection } from '../../../global/types';

import useEffectWithPrevDeps from '../../../hooks/useEffectWithPrevDeps';
import { useIsHomeToolbarHidden } from '../../../hooks/useHideHomeToolbar';
import useHistoryBack from '../../../hooks/useHistoryBack';

interface ShownResult {
  otherScreenCount: number;
  section?: OpenableSection;
}

/**
 * The open search of a toolbar, and the suspended one that waits under the screen of an opened result. The search
 * shows again when that screen closes before the search expires, and it closes once another section is opened. A search
 * of the addon also closes when the addon does.
 *
 * `isResultScreenOpen` is `selectIsSearchResultScreenOpen` for the screen of the suspended search,
 * `otherResultScreenCount` is `selectOtherSearchResultScreenCount` for it, and `activeSection` is `selectOpenSection`.
 */
export default function useSearchSuspension(
  isResultScreenOpen: boolean,
  otherResultScreenCount: number,
  inputRef: ElementRef<HTMLInputElement>,
  search?: GlobalState['search'],
  activeSection?: OpenableSection,
) {
  const { closeSearch, resumeSearch } = getActions();

  const isOpen = Boolean(search?.isOpen);
  const isSuspended = search?.suspendedAt !== undefined;
  const shouldRestoreFocus = Boolean(search?.isOpen && search.shouldRestoreFocus);
  const isToolbarHiddenByScreen = useIsHomeToolbarHidden();
  // In the Agent only an open chat hides the toolbar
  const isResultScreenShown = isResultScreenOpen && (search?.resultScreen !== 'agentChat' || isToolbarHiddenByScreen);

  // The other result screens are counted when the result shows, since some may already be open under it: in landscape
  // a token stays under an NFT opened from the search. A higher count later means the result opened a screen in its
  // own place, as an NFT opens its collection, so the result still counts as shown.
  // The section is taken at the same moment rather than when the search is suspended, since some results switch
  // the section to show their screen, as a token switches to the wallet.
  const shownResultRef = useRef<ShownResult>();
  if (!isSuspended) {
    shownResultRef.current = undefined;
  } else if (isResultScreenShown) {
    shownResultRef.current ??= { otherScreenCount: otherResultScreenCount, section: activeSection };
  }
  const shownResult = shownResultRef.current;
  const isResultShown = isResultScreenShown
    || (shownResult !== undefined && otherResultScreenCount > shownResult.otherScreenCount);
  // A section opened over the result, as through the bottom bar, may keep the screen of the result open, as a token
  // stays selected under Explore. A return to the result's section later is not a return to the search.
  const isSectionLeft = (shownResult !== undefined && activeSection !== shownResult.section)
    || Boolean(search?.isAddonSearch && activeSection !== 'addon');

  const hasBeenSuspendedRef = useRef(false);
  if (isSuspended) {
    hasBeenSuspendedRef.current = true;
  } else if (!isOpen) {
    hasBeenSuspendedRef.current = false;
  }

  // The record stays under the screen of the result, so back from that screen does not close the search. When the
  // suspended search expires and its record is not the last one, the record is dropped without going back.
  useHistoryBack({ isActive: isOpen || isSuspended, onBack: closeSearch });
  // A list that shows again when the result closes, as the list of Settings after a setting, pushes its record above
  // the search's record. The search pushes another record each time it resumes, so the first Back closes the search
  // and the list keeps its record. The record left under the list closes with the search, and the Back from the list
  // drops it as well.
  useHistoryBack({ isActive: isOpen && hasBeenSuspendedRef.current, onBack: closeSearch });

  useEffect(() => {
    if (isSectionLeft) closeSearch();
  }, [isSectionLeft]);

  useEffectWithPrevDeps(([wasResultShown]) => {
    if (isSuspended && wasResultShown && !isResultShown) resumeSearch(undefined, { forceOnHeavyAnimation: true });
  }, [isResultShown, isSuspended]);

  useEffect(() => {
    if (shouldRestoreFocus) inputRef.current!.focus();
  }, [inputRef, shouldRestoreFocus]);
}
