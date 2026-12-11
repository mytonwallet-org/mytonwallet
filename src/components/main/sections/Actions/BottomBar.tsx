import React, {
  memo, useMemo,
} from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import type { AddonId, NavigationTab, Theme } from '../../../../global/types';

import { ANIMATED_STICKER_ICON_SPEED } from '../../../../config';
import {
  selectCurrentAccountSettings, selectIsFuturesEnabled, selectIsFuturesTabActive,
} from '../../../../global/selectors';
import { ACCENT_COLORS } from '../../../../util/accentColor/constants';
import buildClassName from '../../../../util/buildClassName';
import buildStyle from '../../../../util/buildStyle';
import getTestId from '../../../../util/getTestId';
import { getNavigationTabShift, resolveNavigationTabOrder } from '../../../../util/navigationTabOrder';
import { getUiAddon, isAddonTab, selectIsAddonEnabled } from '../../../../addons';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';

import useAppTheme from '../../../../hooks/useAppTheme';
import useDraggablePill from '../../../../hooks/useDraggablePill';
import useFlag from '../../../../hooks/useFlag';
import { useIsBottomBarHidden } from '../../../../hooks/useHideBottomBar';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import useNavigationTabDrag from '../../../../hooks/useNavigationTabDrag';

import Pill from '../../../common/Pill';
import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';

import styles from './BottomBar.module.scss';

interface OwnProps {
  onTabReselect: (tab: NavigationTab) => void;
}

interface StateProps {
  theme: Theme;
  areSettingsOpen?: boolean;
  isAgentOpen?: boolean;
  isNewsOpen?: boolean;
  isExploreOpen?: boolean;
  isMarketOpen?: boolean;
  isFuturesOpen?: boolean;
  isAddonOpen?: boolean;
  accentColorIndex?: number;
  isFuturesEnabled: boolean;
  isAddonEnabled: boolean;
  navigationTabOrder?: NavigationTab[];
}

type IconKey = 'iconWallet' | 'iconMarket' | 'iconNews' | 'iconFutures' | 'iconAgent' | 'iconExplore' | 'iconSettings';

interface TabConfig {
  tab: NavigationTab;
  label: string;
  /** None for the addon's tab, which brings its own icons */
  iconKey?: IconKey;
  onClick: NoneToVoidFunction;
}

const ICON_SIZE_PX = 38;

function BottomBar({
  theme, areSettingsOpen, isAgentOpen, isNewsOpen, isExploreOpen, isMarketOpen, isFuturesOpen, isAddonOpen,
  accentColorIndex, isFuturesEnabled, isAddonEnabled, navigationTabOrder, onTabReselect,
}: OwnProps & StateProps) {
  const {
    switchToWallet, switchToMarket, switchToNews, switchToFutures, switchToAddon, switchToAgent, switchToExplore,
    switchToSettings, setNavigationTabOrder, closeSearch,
  } = getActions();

  const lang = useLang();
  const isHidden = useIsBottomBarHidden();
  const appTheme = useAppTheme(theme);
  const stickerPaths = ANIMATED_STICKERS_PATHS[appTheme];
  const accentColor = accentColorIndex !== undefined ? ACCENT_COLORS[appTheme][accentColorIndex] : undefined;

  const order = useMemo(
    () => resolveNavigationTabOrder(navigationTabOrder, isFuturesEnabled, isAddonEnabled),
    [navigationTabOrder, isFuturesEnabled, isAddonEnabled],
  );
  // Settings opens from the avatar button of the toolbar
  const visibleOrder = useMemo<NavigationTab[]>(() => order.filter((tab) => tab !== 'settings'), [order]);
  const activeTab = getActiveTab({
    isAgentOpen, isNewsOpen, isExploreOpen, isMarketOpen, isFuturesOpen, isAddonOpen, areSettingsOpen,
  });
  const activeIndex = visibleOrder.indexOf(activeTab);

  const addonTab = getUiAddon()?.tab;
  const tabConfigs: Record<Exclude<NavigationTab, AddonId>, TabConfig> = {
    wallet: { tab: 'wallet', label: 'Wallet', iconKey: 'iconWallet', onClick: switchToWallet },
    market: { tab: 'market', label: 'Market', iconKey: 'iconMarket', onClick: switchToMarket },
    news: { tab: 'news', label: 'News', iconKey: 'iconNews', onClick: switchToNews },
    futures: { tab: 'futures', label: 'Futures', iconKey: 'iconFutures', onClick: switchToFutures },
    agent: { tab: 'agent', label: 'Agent', iconKey: 'iconAgent', onClick: switchToAgent },
    explore: { tab: 'explore', label: 'Explore', iconKey: 'iconExplore', onClick: switchToExplore },
    settings: { tab: 'settings', label: 'Settings', iconKey: 'iconSettings', onClick: switchToSettings },
  };
  const tabs = visibleOrder.map<TabConfig>((tab) => (isAddonTab(tab)
    ? { tab, label: addonTab!.label, onClick: switchToAddon }
    : tabConfigs[tab]));

  // A hidden tab keeps its place in the order, which the landscape bar shows in full
  const handleReorder = useLastCallback((newOrder: NavigationTab[]) => {
    let visibleIndex = 0;
    setNavigationTabOrder({
      order: order.map((tab) => (visibleOrder.includes(tab) ? newOrder[visibleIndex++] : tab)),
    });
  });

  const switchToTabByIndex = useLastCallback((index: number) => {
    tabs[index]?.onClick();
  });

  const {
    capsuleRef,
    isDragging,
    squeeze,
    renderedActiveIndex,
    cancelDrag,
    pointerHandlers,
  } = useDraggablePill({
    tabCount: tabs.length,
    activeIndex,
    onCommit: switchToTabByIndex,
  });

  // A tab held still lifts for reordering; a finger that slides the pill first only switches tabs
  const {
    drag, isSettling, consumeDragEndClick, pointerHandlers: reorderPointerHandlers,
  } = useNavigationTabDrag({
    rootRef: capsuleRef,
    tabClassName: styles.button,
    axis: 'x',
    order: visibleOrder,
    isLiftBlocked: isDragging,
    onLift: cancelDrag,
    onReorder: handleReorder,
  });

  const handlePointerDown = useLastCallback((e: React.PointerEvent<HTMLDivElement>) => {
    reorderPointerHandlers.onPointerDown(e);
    pointerHandlers.onPointerDown(e);
  });

  const handlePointerMove = useLastCallback((e: React.PointerEvent<HTMLDivElement>) => {
    reorderPointerHandlers.onPointerMove(e);
    pointerHandlers.onPointerMove(e);
  });

  const handlePointerUp = useLastCallback((e: React.PointerEvent<HTMLDivElement>) => {
    reorderPointerHandlers.onPointerUp(e);
    pointerHandlers.onPointerUp(e);
  });

  const handlePointerCancel = useLastCallback((e: React.PointerEvent<HTMLDivElement>) => {
    reorderPointerHandlers.onPointerCancel(e);
    pointerHandlers.onPointerCancel(e);
  });

  const handleTabClick = useLastCallback((tab: NavigationTab) => {
    if (consumeDragEndClick()) return;

    const isReselected = tab === activeTab;
    // The tab of the section that a search result opened in leads to its home, not back to the search
    closeSearch();
    if (isAddonTab(tab)) {
      switchToAddon();
    } else {
      tabConfigs[tab].onClick();
    }

    if (isReselected) onTabReselect(tab);
  });

  // The pill stays with the active tab while tabs move: under the pointer when it is the dragged one
  const isActiveTabDragged = drag?.fromIndex === activeIndex;
  const pillShift = drag ? getNavigationTabShift(activeIndex, drag) * Math.sign(drag.step) : 0;

  const rootStyle = buildStyle(
    `--tab-count: ${tabs.length}`,
    `--active-index: ${activeIndex}`,
    Boolean(pillShift) && `--drag-offset-px: ${pillShift}px`,
  );

  return (
    <div
      className={buildClassName(styles.root, isHidden && styles.hidden)}
      style={rootStyle}
      // The hidden bar slides off the screen, and its tabs must not stay reachable with the keyboard
      inert={isHidden}
    >
      <div
        ref={capsuleRef}
        className={buildClassName(styles.capsule, isDragging && styles.dragging)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={reorderPointerHandlers.onContextMenu}
      >
        {activeIndex !== -1 && <Pill isDragging={isDragging || isActiveTabDragged} squeeze={squeeze} />}
        {tabs.map(({ tab, label, iconKey }, index) => {
          const isActive = renderedActiveIndex === index;
          const variant = isActive ? `${iconKey!}Solid` as const : iconKey!;
          const addonIcons = iconKey ? undefined : addonTab?.icons[appTheme];

          return (
            <TabButton
              key={tab}
              tab={tab}
              isActive={isActive}
              isDragged={drag?.fromIndex === index}
              shouldAnimateShift={!isSettling}
              shift={getNavigationTabShift(index, drag)}
              label={lang(label)}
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
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const {
    areSettingsOpen, isAgentOpen, isNewsOpen, isExploreOpen, isMarketOpen, isAddonOpen,
  } = global;

  return {
    theme: global.settings.theme,
    areSettingsOpen,
    isAgentOpen,
    isNewsOpen,
    isExploreOpen,
    isMarketOpen,
    isFuturesOpen: selectIsFuturesTabActive(global),
    isAddonOpen,
    accentColorIndex: selectCurrentAccountSettings(global)?.accentColorIndex,
    isFuturesEnabled: selectIsFuturesEnabled(global),
    isAddonEnabled: selectIsAddonEnabled(global),
    navigationTabOrder: global.settings.navigationTabOrder,
  };
})(BottomBar));

const TabButton = memo(({
  tab, isActive, isDragged, shouldAnimateShift, shift, label, tgsUrl, previewUrl, accentColor, onClick,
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
}) => {
  const [isAnimating, startAnimation, stopAnimation] = useFlag();

  const handleClick = useLastCallback(() => {
    startAnimation();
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
      style={shift ? `transform: translateX(${shift}px)` : undefined}
      testId={getTestId(tab === 'settings' ? 'tab_settings_button' : `tab_${tab}`)}
      onClick={handleClick}
    >
      <AnimatedIconWithPreview
        play={isAnimating}
        size={ICON_SIZE_PX}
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
});

function getActiveTab({
  isAgentOpen, isNewsOpen, isExploreOpen, isMarketOpen, isFuturesOpen, isAddonOpen, areSettingsOpen,
}: Pick<StateProps, (
  'isAgentOpen' | 'isNewsOpen' | 'isExploreOpen' | 'isMarketOpen' | 'isFuturesOpen' | 'isAddonOpen'
  | 'areSettingsOpen'
)>,
): NavigationTab {
  if (isAgentOpen) return 'agent';
  if (isNewsOpen) return 'news';
  if (isExploreOpen) return 'explore';
  if (isMarketOpen) return 'market';
  if (isFuturesOpen) return 'futures';
  if (isAddonOpen) return getUiAddon()!.id;
  if (areSettingsOpen) return 'settings';

  return 'wallet';
}
