import React, { memo, useMemo, useRef } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import type { AddonId, NavigationTab, Theme } from '../../../../global/types';
import { ContentTab } from '../../../../global/types';

import { ANIMATED_STICKER_ICON_SPEED } from '../../../../config';
import {
  selectCurrentAccountSettings, selectIsFuturesEnabled,
} from '../../../../global/selectors';
import { ACCENT_COLORS } from '../../../../util/accentColor/constants';
import buildClassName from '../../../../util/buildClassName';
import getTestId from '../../../../util/getTestId';
import { getNavigationTabShift, resolveNavigationTabOrder } from '../../../../util/navigationTabOrder';
import { IS_TOUCH_ENV } from '../../../../util/windowEnvironment';
import { getUiAddon, isAddonTab, selectIsAddonEnabled } from '../../../../addons';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';

import useAppTheme from '../../../../hooks/useAppTheme';
import useFlag from '../../../../hooks/useFlag';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import useNavigationTabDrag from '../../../../hooks/useNavigationTabDrag';

import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';

import styles from './LandscapeNavBar.module.scss';

const ANIMATED_ICON_SIZE_PX = 34;

type IconKey = 'iconWallet' | 'iconMarket' | 'iconNews' | 'iconFutures' | 'iconAgent' | 'iconExplore' | 'iconSettings';
type BuiltInTab = Exclude<NavigationTab, AddonId>;

interface StateProps {
  areSettingsOpen?: boolean;
  isAgentOpen?: boolean;
  isNewsOpen?: boolean;
  isExploreOpen?: boolean;
  isMarketOpen?: boolean;
  isFuturesOpen?: boolean;
  isAddonOpen?: boolean;
  theme: Theme;
  accentColorIndex?: number;
  isFuturesEnabled: boolean;
  isAddonEnabled: boolean;
  navigationTabOrder?: NavigationTab[];
}

const TAB_LABELS: Record<BuiltInTab, string> = {
  wallet: 'Wallet',
  market: 'Market',
  news: 'News',
  futures: 'Futures',
  agent: 'Agent',
  explore: 'Explore',
  settings: 'Settings',
};

const TAB_ICON_KEYS: Record<BuiltInTab, IconKey> = {
  wallet: 'iconWallet',
  market: 'iconMarket',
  news: 'iconNews',
  futures: 'iconFutures',
  agent: 'iconAgent',
  explore: 'iconExplore',
  settings: 'iconSettings',
};

function LandscapeNavBar({
  areSettingsOpen, isAgentOpen, isNewsOpen, isExploreOpen, isMarketOpen, isFuturesOpen, isAddonOpen, theme,
  accentColorIndex, isFuturesEnabled, isAddonEnabled, navigationTabOrder,
}: StateProps) {
  const {
    switchToWallet, switchToAgent, switchToNews, switchToExplore, switchToMarket, switchToFutures, switchToAddon,
    switchToSettings, closeNftCollection, selectToken, setActiveContentTab, setNavigationTabOrder, closeSearch,
  } = getActions();

  const rootRef = useRef<HTMLDivElement>();

  const lang = useLang();
  const appTheme = useAppTheme(theme);
  const stickerPaths = ANIMATED_STICKERS_PATHS[appTheme];
  const accentColor = accentColorIndex !== undefined ? ACCENT_COLORS[appTheme][accentColorIndex] : undefined;
  const order = useMemo(
    () => resolveNavigationTabOrder(navigationTabOrder, isFuturesEnabled, isAddonEnabled),
    [navigationTabOrder, isFuturesEnabled, isAddonEnabled],
  );
  const {
    drag, isSettling, consumeDragEndClick, pointerHandlers,
  } = useNavigationTabDrag({
    rootRef,
    tabClassName: styles.button,
    axis: 'y',
    order,
    onReorder: (newOrder) => setNavigationTabOrder({ order: newOrder }),
  });

  const isWalletActive = !areSettingsOpen && !isAgentOpen && !isNewsOpen && !isExploreOpen && !isMarketOpen
    && !isFuturesOpen && !isAddonOpen;
  const activeTabs: Record<BuiltInTab, boolean | undefined> = {
    wallet: isWalletActive,
    market: isMarketOpen,
    news: isNewsOpen,
    futures: isFuturesOpen,
    agent: isAgentOpen,
    explore: isExploreOpen,
    settings: areSettingsOpen,
  };

  const handleWalletClick = useLastCallback(() => {
    switchToWallet();
    closeNftCollection();
    selectToken({ tokenId: undefined });
    setActiveContentTab({ tab: ContentTab.Overview });
  });

  const handleTabClick = useLastCallback((tab: NavigationTab) => {
    if (consumeDragEndClick()) return;

    // A section picked beside the search replaces it, as a bottom-bar tab does in portrait
    closeSearch();

    const openTab: Record<BuiltInTab, NoneToVoidFunction> = {
      wallet: handleWalletClick,
      market: switchToMarket,
      news: switchToNews,
      futures: switchToFutures,
      agent: switchToAgent,
      explore: switchToExplore,
      settings: switchToSettings,
    };
    if (isAddonTab(tab)) switchToAddon();
    else openTab[tab]();
  });

  return (
    <div
      ref={rootRef}
      className={styles.root}
      {...pointerHandlers}
    >
      {order.map((tab, index) => {
        const addonTab = isAddonTab(tab) ? getUiAddon()?.tab : undefined;
        const isActive = addonTab ? isAddonOpen : activeTabs[tab as BuiltInTab];
        const iconKey = TAB_ICON_KEYS[tab as BuiltInTab];
        const variant = isActive ? `${iconKey}Solid` as const : iconKey;
        const addonIcons = addonTab?.icons[appTheme];

        return (
          <NavButton
            key={tab}
            tab={tab}
            isActive={isActive}
            isDragged={drag?.fromIndex === index}
            shouldAnimateShift={!isSettling}
            shift={getNavigationTabShift(index, drag)}
            label={lang(addonTab ? addonTab.label : TAB_LABELS[tab as BuiltInTab])}
            tgsUrl={addonIcons ? (isActive ? addonIcons.solid : addonIcons.icon) : stickerPaths[variant]}
            previewUrl={addonIcons
              ? (isActive ? addonIcons.previewSolid : addonIcons.preview)
              : stickerPaths.preview[variant]}
            accentColor={accentColor}
            onClick={handleTabClick}
          />
        );
      })}
    </div>
  );
}

export default memo(withGlobal((global): StateProps => {
  const {
    areSettingsOpen, isAgentOpen, isNewsOpen, isExploreOpen, isMarketOpen, isFuturesOpen, isAddonOpen,
  } = global;

  return {
    areSettingsOpen,
    isAgentOpen,
    isNewsOpen,
    isExploreOpen,
    isMarketOpen,
    isFuturesOpen,
    isAddonOpen,
    theme: global.settings.theme,
    accentColorIndex: selectCurrentAccountSettings(global)?.accentColorIndex,
    isFuturesEnabled: selectIsFuturesEnabled(global),
    isAddonEnabled: selectIsAddonEnabled(global),
    navigationTabOrder: global.settings.navigationTabOrder,
  };
})(LandscapeNavBar));

function NavButtonInternal({
  tab, label, tgsUrl, previewUrl, isActive, isDragged, shouldAnimateShift, shift, accentColor, onClick,
}: {
  tab: NavigationTab;
  isActive?: boolean;
  isDragged?: boolean;
  shouldAnimateShift?: boolean;
  shift: number;
  label: string;
  tgsUrl: string;
  previewUrl: string;
  accentColor?: string;
  onClick: (tab: NavigationTab) => void;
}) {
  const [isAnimating, startAnimation, stopAnimation] = useFlag();

  const handleClick = useLastCallback(() => {
    if (IS_TOUCH_ENV) startAnimation();
    onClick(tab);
  });

  return (
    <Button
      isSimple
      className={buildClassName(
        styles.button,
        isActive && styles.active,
        isDragged && styles.dragged,
        !isDragged && shouldAnimateShift && styles.shifting,
      )}
      style={shift ? `transform: translateY(${shift}px)` : undefined}
      testId={getTestId(tab === 'settings' ? 'tab_settings_button' : `tab_${tab}`)}
      onClick={handleClick}
      onMouseEnter={!IS_TOUCH_ENV ? startAnimation : undefined}
    >
      <AnimatedIconWithPreview
        play={isAnimating}
        size={ANIMATED_ICON_SIZE_PX}
        speed={ANIMATED_STICKER_ICON_SPEED}
        nonInteractive
        forceOnHeavyAnimation
        className={styles.icon}
        color={accentColor}
        tgsUrl={tgsUrl}
        previewUrl={previewUrl}
        onEnded={stopAnimation}
      />
      <span className={styles.label}>{label}</span>
    </Button>
  );
}

const NavButton = memo(NavButtonInternal);
