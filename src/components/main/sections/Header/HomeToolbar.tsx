import type { TeactNode } from '../../../../lib/teact/teact';
import React, {
  memo, useEffect, useRef, useState,
} from '../../../../lib/teact/teact';
import { getActions, getGlobal, withGlobal } from '../../../../global';

import type { Account, GlobalState, OpenableSection } from '../../../../global/types';
import type { HomeToolbarLook } from '../../../../hooks/useHomeToolbarLook';
import type { SearchAutocomplete } from '../../../search/types';

import {
  APP_NAME, IS_EXPLORER, IS_TELEGRAM_APP, SELF_UNIVERSAL_HOST_URL,
} from '../../../../config';
import { requestForcedReflow } from '../../../../lib/fasterdom/fasterdom';
import {
  selectCurrentAccount,
  selectCurrentAccountId,
  selectHasPassword,
  selectIsCurrentAccountReadOnly,
  selectIsSearchResultScreenOpen,
  selectOpenSection,
  selectOtherSearchResultScreenCount,
} from '../../../../global/selectors';
import { getAccountTitle } from '../../../../util/account';
import buildClassName from '../../../../util/buildClassName';
import captureEscKeyListener from '../../../../util/captureEscKeyListener';
import { tryOpenNativeApp } from '../../../../util/deeplink';
import { getTelegramAvatarUrlFromDomain } from '../../../../util/dns';
import getTestId from '../../../../util/getTestId';
import { animateCapsuleEdges, animateCapsuleWidth, animateShift } from '../../../../util/layoutChangeAnimation';
import { REM } from '../../../../util/windowEnvironment';
import { getUiAddon } from '../../../../addons';
import getLandscapeSearchFieldMotion from './helpers/getLandscapeSearchFieldMotion';
import getSearchFieldMotion from './helpers/getSearchFieldMotion';

import useCurrentOrPrev from '../../../../hooks/useCurrentOrPrev';
import { useDeviceScreen } from '../../../../hooks/useDeviceScreen';
import useHideBottomBar from '../../../../hooks/useHideBottomBar';
import { useRequestedHomeToolbarLook } from '../../../../hooks/useHomeToolbarLook';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import useLayoutEffectWithPrevDeps from '../../../../hooks/useLayoutEffectWithPrevDeps';
import useQrScannerSupport from '../../../../hooks/useQrScannerSupport';
import useShowTransition from '../../../../hooks/useShowTransition';
import useToggleClass from '../../../../hooks/useToggleClass';
import useUniqueId from '../../../../hooks/useUniqueId';
import useSearchQuery from '../../../search/hooks/useSearchQuery';
import useSearchSuspension from '../../../search/hooks/useSearchSuspension';

import SearchPanelAsync, { SEARCH_TRANSITION_DURATION_MS } from '../../../search/SearchPanelAsync';
import Button from '../../../ui/Button';
import { DEFAULT_PORTAL_CONTAINER_SELECTOR } from '../../../ui/Portal';
import WalletAvatar from '../../../ui/WalletAvatar';
import AppLockButton from './actionButtons/AppLockButton';
import BackButton from './actionButtons/BackButton';
import QrScannerButton from './actionButtons/QrScannerButton';
import ToggleFullscreenButton from './actionButtons/ToggleFullscreenButton';
import ToggleLayoutButton, { CAN_TOGGLE_APP_LAYOUT } from './actionButtons/ToggleLayoutButton';
import HomeSearchField from './HomeSearchField';

import buttonStyles from './actionButtons/Buttons.module.scss';
import styles from './HomeToolbar.module.scss';

import logoSrc from '../../../../assets/logoMinimalistic.svg';

interface OwnProps {
  isHidden?: boolean;
  isOnFirstBackground?: boolean;
}

interface StateProps {
  currentAccountId?: string;
  currentAccount?: Account;
  isViewMode?: boolean;
  isAppLockEnabled: boolean;
  isFullscreen: boolean;
  isTemporaryAccount: boolean;
  search?: GlobalState['search'];
  isSearchResultScreenOpen: boolean;
  otherSearchResultScreenCount: number;
  activeSection?: OpenableSection;
}

// Must match `agentField.$barInset`
const CIRCLE_INSET = 1.25 * REM;
// The capsules and the results that the search swaps fade with it, and leave only once they have faded out
const SEARCH_SWAP_TRANSITION = {
  withShouldRender: true,
  noMountTransition: true,
  closeDuration: SEARCH_TRANSITION_DURATION_MS,
  className: false,
} as const;

function HomeToolbar({
  isHidden,
  isOnFirstBackground,
  currentAccountId,
  currentAccount,
  isViewMode,
  isAppLockEnabled,
  isFullscreen,
  isTemporaryAccount,
  search,
  isSearchResultScreenOpen,
  otherSearchResultScreenCount,
  activeSection,
}: OwnProps & StateProps) {
  const { switchToSettings, openSearch, closeSearch } = getActions();

  const lang = useLang();
  const { isPortrait } = useDeviceScreen();
  const isQrScannerSupported = useQrScannerSupport() && !isViewMode;

  const rootRef = useRef<HTMLDivElement>();
  const rowRef = useRef<HTMLDivElement>();
  const searchRef = useRef<HTMLDivElement>();
  const searchInputRef = useRef<HTMLInputElement>();
  const searchStartContentRef = useRef<HTMLDivElement>();
  const searchClearAreaRef = useRef<HTMLDivElement>();
  const microphoneRef = useRef<HTMLElement>();

  const isSearchOpen = Boolean(search?.isOpen);
  // A closed field tells what it would search
  const isAddonField = isSearchOpen ? Boolean(search.isAddonSearch) : activeSection === 'addon';
  // While the results fade out, the panel stays the one of the search that closed
  const isAddonPanel = useCurrentOrPrev(search && Boolean(search.isAddonSearch), true);
  // The panel of the addon's items stays mounted under the page of an opened one, so it keeps the matches and scroll
  const isAddonPanelKept = Boolean(search?.isAddonSearch && !isSearchOpen);
  const shouldShowResultsAtOnce = !isPortrait && Boolean(search?.isResumed);
  const requestedLook = useRequestedHomeToolbarLook();
  const look: HomeToolbarLook = isPortrait || isSearchOpen ? 'field' : requestedLook;
  const isCollapsed = look !== 'field';
  // In portrait the open search covers the screen, whose background matches the capsules, so they get a frame
  const searchCapsuleClassName = isPortrait
    ? (isSearchOpen ? styles.frostedCapsule : undefined)
    : styles.glassCapsule;
  const [searchQuery, setSearchQuery] = useSearchQuery(isPortrait, search);
  // The field empties as the search closes, and the fading results keep showing the query they were found for
  const searchPanelQuery = useCurrentOrPrev(isSearchOpen ? searchQuery : search?.query, true);
  const [isSearchLoading, setIsSearchLoading] = useState(false);
  const [searchAutocomplete, setSearchAutocomplete] = useState<SearchAutocomplete>();
  const searchResultsId = useUniqueId('search-results-');
  const [selectedSearchResultId, setSelectedSearchResultId] = useState<string>();

  useHideBottomBar(isSearchOpen);
  useSearchSuspension(isSearchResultScreenOpen, otherSearchResultScreenCount, searchInputRef, search, activeSection);

  useEffect(() => (isSearchOpen ? captureEscKeyListener(closeSearch) : undefined), [isSearchOpen]);

  // A press beside the open search, as on the background around its landscape results, closes it. The menus and
  // modals the search opens show in the portals, outside the toolbar, and the lock screen covers the search without
  // closing it. Pointer events rather than mouse ones, as WebKit on a touch screen sends no `mousedown` for a tap on an
  // element without a click handler, such as that background. A touch or a pen closes it only as it lifts, since one
  // that scrolls the left column ends in `pointercancel` instead.
  useEffect(() => {
    if (!isSearchOpen) return undefined;

    const closeOnPressOutside = (e: PointerEvent) => {
      if (getGlobal().isAppLockActive) return;

      const target = e.target as Element;
      if (!rootRef.current!.contains(target) && !target.closest(DEFAULT_PORTAL_CONTAINER_SELECTOR)) closeSearch();
    };
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') closeOnPressOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') closeOnPressOutside(e);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('pointerup', handlePointerUp);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isSearchOpen]);

  // The search may close without the field, e.g. on an account switch, and the keyboard must close with it
  useEffect(() => {
    if (!isSearchOpen) searchInputRef.current!.blur();
  }, [isSearchOpen]);

  const hasStartPill = CAN_TOGGLE_APP_LAYOUT || IS_TELEGRAM_APP || isQrScannerSupported;
  const hasStartGroup = isPortrait && (isTemporaryAccount || hasStartPill);
  const hasEndGroup = isPortrait && (isAppLockEnabled || Boolean(currentAccount));

  const { shouldRender: shouldRenderStartGroup, ref: startGroupRef } = useShowTransition<HTMLDivElement>({
    isOpen: !isSearchOpen, ...SEARCH_SWAP_TRANSITION,
  });
  const { shouldRender: shouldRenderEndGroup, ref: endGroupRef } = useShowTransition<HTMLDivElement>({
    isOpen: !isSearchOpen, ...SEARCH_SWAP_TRANSITION,
  });
  const { shouldRender: shouldRenderCloseButton, ref: closeButtonRef } = useShowTransition<HTMLDivElement>({
    isOpen: isSearchOpen, ...SEARCH_SWAP_TRANSITION,
  });
  const { shouldRender: shouldRenderSearchPanel, ref: searchPanelRef } = useShowTransition<HTMLDivElement>({
    isOpen: isSearchOpen, ...SEARCH_SWAP_TRANSITION, noOpenTransition: shouldShowResultsAtOnce,
  });
  const hasSearchPanel = shouldRenderSearchPanel || isAddonPanelKept;

  // The row takes its final layout at once. The capsules that leave it fade out at their old places, and the field
  // plays out the move of both its edges. Every leaving and coming capsule is in the row at this moment, so their
  // widths are measured rather than remembered, whatever opens or closes the search.
  useLayoutEffectWithPrevDeps(([wasSearchOpen, prevLook]) => {
    if (wasSearchOpen === undefined || (wasSearchOpen === isSearchOpen && prevLook === look)) return;
    if (wasSearchOpen === isSearchOpen && prevLook !== 'field' && isCollapsed) return;

    requestForcedReflow(() => {
      const rowStyle = getComputedStyle(rowRef.current!);
      const gap = parseFloat(rowStyle.columnGap);
      const closeButtonWidth = closeButtonRef.current?.offsetWidth ?? 0;
      const fieldLayerStyle = isPortrait ? undefined : getComputedStyle(searchRef.current!, '::before');
      const startLeftBehind = fieldLayerStyle ? parseFloat(fieldLayerStyle.insetInlineStart) : 0;
      const endLeftBehind = fieldLayerStyle ? parseFloat(fieldLayerStyle.insetInlineEnd) : 0;
      const {
        startChange, endChange, startShift, endShift, raiseShift,
      } = isPortrait ? {
        ...getSearchFieldMotion(isSearchOpen, {
          startGroupWidth: hasStartGroup ? startGroupRef.current!.offsetWidth : 0,
          endGroupWidth: hasEndGroup ? endGroupRef.current!.offsetWidth : 0,
          closeButtonWidth,
          gap,
        }, lang.isRtl),
        raiseShift: 0,
      } : getLandscapeSearchFieldMotion(
        { look: prevLook!, isSearchOpen: wasSearchOpen },
        { look, isSearchOpen },
        {
          contentWidth: getContentWidth(rootRef.current!),
          maxRowWidth: parseFloat(rowStyle.maxWidth),
          closeButtonWidth,
          gap,
          circleInset: CIRCLE_INSET,
          circleSize: rowRef.current!.offsetHeight,
        },
        lang.isRtl,
      );

      return () => {
        if (isPortrait) {
          animateCapsuleWidth(searchRef.current!, startChange, endChange, SEARCH_TRANSITION_DURATION_MS, lang.isRtl);
        } else {
          animateCapsuleEdges(
            searchRef.current!, startChange + startLeftBehind, endChange + endLeftBehind, SEARCH_TRANSITION_DURATION_MS,
          );
        }
        animateShift(searchStartContentRef.current!, startShift, 0, SEARCH_TRANSITION_DURATION_MS);
        animateShift(searchClearAreaRef.current!, endShift, 0, SEARCH_TRANSITION_DURATION_MS);
        animateShift(microphoneRef.current!, endShift, 0, SEARCH_TRANSITION_DURATION_MS);
        if (raiseShift) animateShift(rowRef.current!, 0, raiseShift, SEARCH_TRANSITION_DURATION_MS);
      };
    });
  }, [
    isSearchOpen, look, isCollapsed, isPortrait, hasStartGroup, hasEndGroup, lang.isRtl, startGroupRef, endGroupRef,
    closeButtonRef,
  ]);

  useToggleClass({
    className: 'with-landscape-search-circle',
    isActive: !isPortrait && requestedLook === 'circle',
  });

  const handleAvatarClick = useLastCallback(() => {
    switchToSettings();
  });

  const handleSearchFocus = useLastCallback(() => {
    if (!isSearchOpen) openSearch();
  });

  const handleOpenAppClick = useLastCallback((e: React.MouseEvent) => {
    e.preventDefault();
    tryOpenNativeApp(SELF_UNIVERSAL_HOST_URL);
  });

  function renderStartGroup() {
    return (
      <div ref={startGroupRef} className={buildClassName(styles.group, styles.toggled, styles.toggledAtStart)}>
        {isTemporaryAccount && renderPill(<BackButton isIconOnly />)}
        {hasStartPill && (
          <div className={styles.pill}>
            {CAN_TOGGLE_APP_LAYOUT && <ToggleLayoutButton />}
            {IS_TELEGRAM_APP && <ToggleFullscreenButton isFullscreen={isFullscreen} />}
            <QrScannerButton isViewMode={isViewMode} />
          </div>
        )}
      </div>
    );
  }

  function renderEndGroup() {
    return (
      <div ref={endGroupRef} className={buildClassName(styles.group, styles.toggled, styles.toggledAtEnd)}>
        {isAppLockEnabled && renderPill(<AppLockButton />)}
        {currentAccount && (
          <button
            type="button"
            className={styles.avatarButton}
            aria-label={lang('Settings')}
            data-testid={getTestId('tab_settings_button')}
            onClick={handleAvatarClick}
          >
            <WalletAvatar
              className={styles.avatar}
              title={getAccountTitle(currentAccount)}
              accountId={currentAccountId}
              imageUrl={getTelegramAvatarUrlFromDomain(currentAccount.byChain.ton?.domain)}
            />
          </button>
        )}
      </div>
    );
  }

  function renderCloseButton() {
    return (
      <div
        ref={closeButtonRef}
        className={buildClassName(
          styles.pill,
          styles.toggled,
          styles.toggledAtEnd,
          searchCapsuleClassName,
          isCollapsed && styles.closeButtonGone,
        )}
      >
        <Button
          className={buttonStyles.button}
          isText
          isSimple
          kind="transparent"
          ariaLabel={lang('Close')}
          onClick={closeSearch}
        >
          <i className="icon-close" aria-hidden />
        </Button>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={buildClassName(
        styles.root,
        isPortrait ? styles.portrait : styles.landscape,
        isCollapsed && styles.landscapeOverAgent,
        isHidden && styles.hidden,
        isOnFirstBackground && styles.onFirstBackground,
        isPortrait && hasSearchPanel && styles.portraitSearchLayout,
        isPortrait && isSearchOpen && styles.portraitSearchOpen,
        isPortrait && isAddonPanel && styles.portraitAddonSearch,
      )}
    >
      {isPortrait && IS_EXPLORER && (
        <a href={SELF_UNIVERSAL_HOST_URL} className={styles.openApp} onClick={handleOpenAppClick}>
          <img src={logoSrc} alt="" className={styles.openAppLogo} />
          {lang('Open in %app_name%', { app_name: APP_NAME })}
        </a>
      )}
      <div
        ref={rowRef}
        className={buildClassName(
          styles.row,
          isPortrait ? styles.rowPortrait : styles.rowLandscape,
          isCollapsed && styles.rowCircle,
          (isCollapsed || (!isPortrait && isSearchOpen)) && styles.rowRaised,
          look === 'hidden' && styles.rowHidden,
        )}
      >
        {shouldRenderStartGroup && hasStartGroup && renderStartGroup()}
        <HomeSearchField
          ref={searchRef}
          inputRef={searchInputRef}
          startContentRef={searchStartContentRef}
          clearAreaRef={searchClearAreaRef}
          microphoneRef={microphoneRef}
          placeholder={lang(isAddonField ? getUiAddon()?.search?.placeholder ?? '' : 'Search or Ask')}
          value={searchQuery}
          autocomplete={searchAutocomplete}
          resultsId={searchResultsId}
          selectedResultId={selectedSearchResultId}
          isSearchOpen={isSearchOpen}
          isCollapsed={isCollapsed}
          isLoading={isSearchLoading}
          className={searchCapsuleClassName}
          onChange={setSearchQuery}
          onFocus={handleSearchFocus}
        />
        {shouldRenderEndGroup && hasEndGroup && renderEndGroup()}
        {shouldRenderCloseButton && renderCloseButton()}
      </div>
      {hasSearchPanel && (
        <SearchPanelAsync
          ref={searchPanelRef}
          isAddonSearch={isAddonPanel}
          query={searchPanelQuery!}
          inputRef={searchInputRef}
          resultsId={searchResultsId}
          className={buildClassName(
            styles.searchPanel,
            isPortrait ? styles.searchPanelPortrait : styles.searchPanelLandscape,
            !isPortrait && isAddonPanel && styles.landscapeAddonSearch,
            shouldShowResultsAtOnce && styles.searchPanelAtOnce,
          )}
          onLoadingChange={setIsSearchLoading}
          onAutocompleteChange={setSearchAutocomplete}
          onSelectedResultIdChange={setSelectedSearchResultId}
        />
      )}
    </div>
  );
}

export default memo(withGlobal<OwnProps>(
  (global): StateProps => {
    const {
      isFullscreen,
      currentTemporaryViewAccountId,
      search,
      settings: {
        isAppLockEnabled,
      },
    } = global;
    // Only a suspended search has the screen of its result
    const resultScreen = search?.resultScreen;

    return {
      currentAccountId: selectCurrentAccountId(global),
      currentAccount: selectCurrentAccount(global),
      isViewMode: selectIsCurrentAccountReadOnly(global),
      isAppLockEnabled: Boolean(isAppLockEnabled && selectHasPassword(global)),
      isFullscreen: Boolean(isFullscreen),
      // Explorer shows only the wallet of its link, so there is no wallet to go back to
      isTemporaryAccount: !IS_EXPLORER && Boolean(currentTemporaryViewAccountId),
      search,
      isSearchResultScreenOpen: Boolean(resultScreen && selectIsSearchResultScreenOpen(global, resultScreen)),
      otherSearchResultScreenCount: resultScreen ? selectOtherSearchResultScreenCount(global, resultScreen) : 0,
      activeSection: selectOpenSection(global),
    };
  },
)(HomeToolbar));

function renderPill(content: TeactNode) {
  return <div className={styles.pill}>{content}</div>;
}

function getContentWidth(element: HTMLElement) {
  const { paddingInlineStart, paddingInlineEnd } = getComputedStyle(element);

  return element.clientWidth - parseFloat(paddingInlineStart) - parseFloat(paddingInlineEnd);
}
