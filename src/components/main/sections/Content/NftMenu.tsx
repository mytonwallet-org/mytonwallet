import type { ElementRef } from '../../../../lib/teact/teact';
import React, { memo, useRef } from '../../../../lib/teact/teact';

import type { ApiNft } from '../../../../api/types';
import type { IAnchorPosition } from '../../../../global/types';

import buildClassName from '../../../../util/buildClassName';
import { stopEvent } from '../../../../util/domEvents';
import { vibrate } from '../../../../util/haptics';

import useForceUpdate from '../../../../hooks/useForceUpdate';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import NftMenuDropdown from './NftMenuDropdown';

import styles from './NftMenu.module.scss';

interface OwnProps {
  nft: ApiNft;
  ref?: ElementRef<HTMLButtonElement>;
  isWidget?: boolean;
  isContextMenuMode?: boolean;
  dnsExpireInDays?: number;
  menuAnchor?: IAnchorPosition;
  className?: string;
  onOpen: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
  onCloseAnimationEnd?: NoneToVoidFunction;
}

function NftMenu({
  isWidget,
  isContextMenuMode,
  nft,
  ref,
  dnsExpireInDays,
  menuAnchor,
  className,
  onOpen,
  onClose,
  onCloseAnimationEnd,
}: OwnProps) {
  let buttonRef = useRef<HTMLButtonElement>();
  if (ref) {
    buttonRef = ref;
  }

  const isOpen = Boolean(menuAnchor);
  const forceUpdate = useForceUpdate();
  // A list shows a menu button on every tile, and only the menu that opens needs the account state and its items.
  // The menu mounts with the opening and stays until its closing animation ends.
  const isMenuMountedRef = useRef(false);
  if (isOpen) isMenuMountedRef.current = true;

  const handleCloseAnimationEnd = useLastCallback(() => {
    isMenuMountedRef.current = false;
    forceUpdate();
    onCloseAnimationEnd?.();
  });

  const lang = useLang();

  const handleButtonClick = (e: React.MouseEvent) => {
    stopEvent(e);

    if (isOpen) {
      onClose();
    } else {
      vibrate();
      onOpen();
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={buildClassName(styles.button, className)}
        aria-label={lang('NFT Menu')}
        onClick={handleButtonClick}
      >
        <i className={buildClassName(styles.icon, 'icon-menu-dots')} aria-hidden />
      </button>
      {isMenuMountedRef.current && (
        <NftMenuDropdown
          nft={nft}
          isOpen={isOpen}
          triggerRef={buttonRef}
          isWidget={isWidget}
          isContextMenuMode={isContextMenuMode}
          dnsExpireInDays={dnsExpireInDays}
          menuAnchor={menuAnchor}
          onClose={onClose}
          onCloseAnimationEnd={handleCloseAnimationEnd}
        />
      )}
    </>
  );
}

export default memo(NftMenu);
