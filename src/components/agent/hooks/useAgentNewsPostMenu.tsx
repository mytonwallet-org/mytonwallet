import React, { type ElementRef, useRef } from '../../../lib/teact/teact';

import type { AgentNewsFeedLocaleV2 } from '../../../api/agentV2/protocol/types';
import type { Layout } from '../../../hooks/useMenuPosition';
import type { AgentNewsMenuHandler, AgentNewsMenuNews } from './useAgentNewsMenu';

import { getAgentBubbleMenuLayout, getAgentPointerMenuLayout } from '../helpers/bubbleMenuLayout';
import formatAgentChatDate from '../helpers/formatAgentChatDate';
import useAgentNewsMenu from './useAgentNewsMenu';

import useContextMenuHandlers from '../../../hooks/useContextMenuHandlers';
import { useDeviceScreen } from '../../../hooks/useDeviceScreen';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import DropdownMenu from '../../ui/DropdownMenu';
import MenuBackdrop from '../../ui/MenuBackdrop';

import bubbleStyles from '../MessageBubble.module.scss';

export default function useAgentNewsPostMenu(
  ref: ElementRef<HTMLDivElement>,
  timestamp: number,
  news: AgentNewsMenuNews,
  locale?: AgentNewsFeedLocaleV2,
) {
  const lang = useLang();
  const menuRef = useRef<HTMLDivElement>();
  const { isPortrait } = useDeviceScreen();
  const menuDate = formatAgentChatDate(lang, timestamp);
  const { menuItems, sourceItems, handleMenuItemSelect, resetMenu } = useAgentNewsMenu(news, locale);

  const {
    isContextMenuOpen,
    contextMenuAnchor,
    isContextMenuFromPointer,
    handleBeforeContextMenu,
    handleContextMenu,
    handleContextMenuClose,
    handleContextMenuHide,
  } = useContextMenuHandlers({
    elementRef: ref,
    shouldDisableOnLink: true,
    shouldDisablePropagation: true,
  });

  const getRootElement = useLastCallback(() => document.body);
  const getMenuElement = useLastCallback(() => menuRef.current);
  const getMenuLayout = useLastCallback((): Layout => (
    isContextMenuFromPointer
      ? getAgentPointerMenuLayout(contextMenuAnchor)
      : getAgentBubbleMenuLayout(ref.current?.getBoundingClientRect(), contextMenuAnchor, Boolean(lang.isRtl))
  ));

  // The menu opens again at its actions, not at the sources it showed last
  const handleMenuHide = useLastCallback(() => {
    handleContextMenuHide();
    resetMenu();
  });

  const backdrop = isPortrait && <MenuBackdrop isMenuOpen={isContextMenuOpen} contentRef={ref} />;
  const menu = contextMenuAnchor && (
    <DropdownMenu<AgentNewsMenuHandler>
      ref={menuRef}
      isOpen={isContextMenuOpen}
      withPortal
      shouldTranslateOptions
      header={`${menuDate.day}, ${menuDate.time}`}
      items={menuItems}
      bubbleClassName={bubbleStyles.menu}
      subMenuBubbleClassName={bubbleStyles.subMenu}
      menuAnchor={contextMenuAnchor}
      getRootElement={getRootElement}
      getMenuElement={getMenuElement}
      getLayout={getMenuLayout}
      onSelect={handleMenuItemSelect}
      onClose={handleContextMenuClose}
      onCloseAnimationEnd={handleMenuHide}
    />
  );

  return {
    backdrop, menu, isContextMenuOpen, handleBeforeContextMenu, handleContextMenu, sourceItems, handleMenuItemSelect,
  };
}
