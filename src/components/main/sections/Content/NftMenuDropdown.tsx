import type { ElementRef } from '../../../../lib/teact/teact';
import React, { memo, useMemo, useRef } from '../../../../lib/teact/teact';
import { withGlobal } from '../../../../global';

import type { ApiNft } from '../../../../api/types';
import type { IAnchorPosition } from '../../../../global/types';
import type { Layout } from '../../../../hooks/useMenuPosition';

import {
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectIsCurrentAccountReadOnly,
  selectTestCardReturnExpiry,
  selectTonDnsLinkedAddress,
} from '../../../../global/selectors';

import useLastCallback from '../../../../hooks/useLastCallback';
import { usePrevDuringAnimationSimple } from '../../../../hooks/usePrevDuringAnimationSimple';
import useNftMenu from '../../../mediaViewer/hooks/useNftMenu';

import DropdownMenu from '../../../ui/DropdownMenu';
import { ANIMATION_DURATION } from '../../../ui/Menu';

import styles from './NftMenu.module.scss';

interface OwnProps {
  nft: ApiNft;
  isOpen: boolean;
  triggerRef: ElementRef<HTMLButtonElement>;
  isWidget?: boolean;
  isContextMenuMode?: boolean;
  dnsExpireInDays?: number;
  menuAnchor?: IAnchorPosition;
  onClose: NoneToVoidFunction;
  onCloseAnimationEnd: NoneToVoidFunction;
}

interface StateProps {
  isViewMode: boolean;
  testCardReturnExpiresAt?: number;
  isTestnet?: boolean;
  selectedExplorerId?: string;
  blacklistedNftAddresses?: string[];
  whitelistedNftAddresses?: string[];
  cardBackgroundNft?: ApiNft;
  accentColorNft?: ApiNft;
  linkedAddress?: string;
}

const CONTEXT_MENU_VERTICAL_SHIFT_PX = 4;

function NftMenuDropdown({
  nft,
  isOpen,
  triggerRef,
  isWidget,
  isContextMenuMode,
  dnsExpireInDays,
  menuAnchor,
  isViewMode,
  testCardReturnExpiresAt,
  isTestnet,
  selectedExplorerId,
  blacklistedNftAddresses,
  whitelistedNftAddresses,
  cardBackgroundNft,
  accentColorNft,
  linkedAddress,
  onClose,
  onCloseAnimationEnd,
}: OwnProps & StateProps) {
  const isNftBlacklisted = useMemo(() => {
    return blacklistedNftAddresses?.includes(nft.address);
  }, [nft, blacklistedNftAddresses]);
  const isNftWhitelisted = useMemo(() => {
    return whitelistedNftAddresses?.includes(nft.address);
  }, [nft, whitelistedNftAddresses]);
  const isNftInstalled = usePrevDuringAnimationSimple(
    nft && nft.address === cardBackgroundNft?.address, ANIMATION_DURATION,
  );
  const isNftAccentColorInstalled = usePrevDuringAnimationSimple(
    nft && nft.address === accentColorNft?.address, ANIMATION_DURATION,
  );

  const { menuItems, handleMenuItemSelect } = useNftMenu({
    nft,
    isViewMode,
    testCardReturnExpiresAt,
    isWidget,
    dnsExpireInDays,
    linkedAddress,
    isNftBlacklisted,
    isNftWhitelisted,
    isNftInstalled,
    isNftAccentColorInstalled,
    isTestnet,
    selectedExplorerId,
  });

  const menuRef = useRef<HTMLDivElement>();

  const getTriggerElement = useLastCallback(() => triggerRef.current);
  const getRootElement = useLastCallback(() => document.body);
  const getMenuElement = useLastCallback(() => menuRef.current);
  const getLayout = useLastCallback((): Layout => ({
    withPortal: true,
    topShiftY: isContextMenuMode ? CONTEXT_MENU_VERTICAL_SHIFT_PX : 0,
    preferredPositionX: isContextMenuMode ? 'left' : 'right',
  }));

  return (
    <DropdownMenu
      isOpen={isOpen}
      ref={menuRef}
      withPortal
      menuAnchor={menuAnchor}
      menuPositionX="right"
      getTriggerElement={!isContextMenuMode ? getTriggerElement : undefined}
      getRootElement={getRootElement}
      getMenuElement={getMenuElement}
      getLayout={getLayout}
      items={menuItems}
      shouldTranslateOptions
      className={isContextMenuMode ? styles.contextMenu : styles.menu}
      bubbleClassName={styles.menuBubble}
      buttonClassName={styles.item}
      itemDescriptionClassName={styles.menuItemDescription}
      shouldCleanup
      onClose={onClose}
      onCloseAnimationEnd={onCloseAnimationEnd}
      onSelect={handleMenuItemSelect}
    />
  );
}

export default memo(withGlobal<OwnProps>((global, { nft }): StateProps => {
  const { blacklistedNftAddresses, whitelistedNftAddresses } = selectCurrentAccountState(global) || {};
  const { cardBackgroundNft, accentColorNft } = selectCurrentAccountSettings(global) || {};
  const linkedAddress = selectTonDnsLinkedAddress(global, nft);

  return {
    blacklistedNftAddresses,
    whitelistedNftAddresses,
    cardBackgroundNft,
    accentColorNft,
    isViewMode: selectIsCurrentAccountReadOnly(global),
    testCardReturnExpiresAt: selectTestCardReturnExpiry(global, nft),
    isTestnet: global.settings.isTestnet,
    selectedExplorerId: global.settings.selectedExplorerIds?.[nft.chain],
    linkedAddress,
  };
})(NftMenuDropdown));
