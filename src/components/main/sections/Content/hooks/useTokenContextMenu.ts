import { type ElementRef, useMemo } from '../../../../../lib/teact/teact';
import { getActions } from '../../../../../global';

import type { ApiStakingState } from '../../../../../api/types';
import type { UserToken } from '../../../../../global/types';
import type { DropdownItem } from '../../../../ui/Dropdown';
import { SettingsState } from '../../../../../global/types';

import {
  DEFAULT_SWAP_FIRST_TOKEN_ID,
  DEFAULT_SWAP_SECOND_TOKEN_ID,
} from '../../../../../config';
import getTestId from '../../../../../util/getTestId';
import { vibrate } from '../../../../../util/haptics';
import { compact } from '../../../../../util/iteratees';
import { getIsNewStakeAllowed, getIsStakingUnstakeable, getStakingStateStatus } from '../../../../../util/staking';
import { getTokenItemId } from '../../../../../util/tokens';
import { getIsServiceToken } from '../../../../../util/tokens';

import useContextMenuHandlers from '../../../../../hooks/useContextMenuHandlers';
import useLastCallback from '../../../../../hooks/useLastCallback';

export type MenuHandler = 'add' | 'send' | 'swap' | 'stake' | 'pin' | 'settings'
  | 'unstake' | 'stakeMore' | 'claimRewards';

function useTokenContextMenu(ref: ElementRef<HTMLButtonElement>, options: {
  isPortrait?: boolean;
  withContextMenu?: boolean;
  token: UserToken;
  isSwapDisabled?: boolean;
  isStakingAvailable?: boolean;
  isViewMode?: boolean;
  stakingState?: ApiStakingState;
  isPinned?: boolean;
}) {
  const {
    openReceiveModal,
    startTransfer,
    startSwap,
    startStaking,
    openSettingsWithState,
    pinToken,
    unpinToken,
    startUnstaking,
    startStakingClaim,
  } = getActions();

  const {
    token,
    isPortrait,
    withContextMenu,
    isStakingAvailable,
    isSwapDisabled,
    isViewMode,
    stakingState,
    isPinned,
  } = options;

  const {
    isContextMenuOpen, contextMenuAnchor,
    handleBeforeContextMenu, handleContextMenu,
    handleContextMenuClose, handleContextMenuHide,
  } = useContextMenuHandlers({
    elementRef: ref,
    isMenuDisabled: !withContextMenu,
  });
  const isServiceToken = getIsServiceToken(token);
  const stakingId = stakingState?.id;
  const baseTokenId = token.tokenId;
  const isStakeMoreAllowed = getIsNewStakeAllowed(baseTokenId);
  const isContextMenuShown = contextMenuAnchor !== undefined;
  const canBeClaimed = stakingState ? getStakingStateStatus(stakingState) === 'readyToClaim' : undefined;
  const canBeUnstaked = stakingState ? getIsStakingUnstakeable(stakingState) : undefined;
  const hasUnclaimedRewards = stakingState?.type === 'jetton'
    ? !!stakingState.unclaimedRewards
    : undefined;

  const items: DropdownItem<MenuHandler>[] = useMemo(() => {
    const mandatoryItems: (false | DropdownItem<MenuHandler>)[] = [
      {
        name: isPinned ? 'Unpin' : 'Pin',
        fontIcon: isPinned ? 'menu-unpin' : 'menu-pin',
        value: 'pin',
        withDelimiter: true,
        testId: getTestId(isPinned ? 'token_menu_unpin' : 'token_menu_pin'),
      } satisfies DropdownItem<MenuHandler>, {
        name: 'Manage Tokens',
        fontIcon: 'menu-params',
        value: 'settings',
        testId: getTestId('token_menu_manage_assets'),
      } satisfies DropdownItem<MenuHandler>,
    ];

    if (isViewMode) {
      return compact(mandatoryItems);
    }

    const result: (false | undefined | DropdownItem<MenuHandler>)[] = stakingId
      ? [isStakeMoreAllowed && {
        name: 'Stake More',
        fontIcon: 'menu-send',
        value: 'stakeMore',
      } satisfies DropdownItem<MenuHandler>,
      canBeUnstaked && (stakingState?.type !== 'ethena' || !canBeClaimed) && {
        name: stakingState?.type === 'ethena' ? 'Request Unstaking' : 'Unstake',
        fontIcon: 'menu-receive',
        value: 'unstake',
      } satisfies DropdownItem<MenuHandler>,
      (canBeClaimed || hasUnclaimedRewards) && {
        name: 'Claim Rewards',
        fontIcon: 'menu-gem',
        value: 'claimRewards',
      } satisfies DropdownItem<MenuHandler>]
      : [!isServiceToken && {
        name: 'Fund',
        fontIcon: 'menu-plus',
        value: 'add',
        testId: getTestId('token_menu_add'),
      } satisfies DropdownItem<MenuHandler>, {
        name: 'Send',
        fontIcon: 'menu-send',
        value: 'send',
        testId: getTestId('token_menu_send'),
      } satisfies DropdownItem<MenuHandler>,
      !isSwapDisabled && {
        name: 'Swap',
        fontIcon: 'menu-swap',
        value: 'swap',
        testId: getTestId('token_menu_trade'),
      } satisfies DropdownItem<MenuHandler>,
      isStakingAvailable && {
        name: 'Stake',
        fontIcon: 'menu-percent',
        value: 'stake',
        testId: getTestId('token_menu_stake'),
      } satisfies DropdownItem<MenuHandler>];

    return compact(result.concat(mandatoryItems));
  }, [
    canBeClaimed, canBeUnstaked, hasUnclaimedRewards, isStakingAvailable, isStakeMoreAllowed, isSwapDisabled,
    isViewMode, stakingId, stakingState?.type, isServiceToken, isPinned,
  ]);

  const handleMenuItemSelect = useLastCallback((value: MenuHandler) => {
    vibrate();

    switch (value) {
      case 'add':
        openReceiveModal({ chain: token.chain });
        break;

      case 'send':
        startTransfer({
          tokenId: token.tokenId,
        });
        break;

      case 'swap':
        startSwap({
          tokenInId: token.tokenId,
          tokenOutId: token.tokenId === DEFAULT_SWAP_FIRST_TOKEN_ID
            ? DEFAULT_SWAP_SECOND_TOKEN_ID
            : DEFAULT_SWAP_FIRST_TOKEN_ID,
        });
        break;

      case 'stake':
      case 'stakeMore': {
        const tokenId = token.tokenId;
        startStaking({ tokenId });
        break;
      }

      case 'settings':
        openSettingsWithState({ state: SettingsState.Assets });
        break;

      case 'pin':
        if (isPinned) {
          unpinToken({ tokenId: getTokenItemId(token) });
        } else {
          pinToken({ tokenId: getTokenItemId(token) });
        }
        break;

      case 'unstake':
        startUnstaking({ stakingId: stakingId! });
        break;

      case 'claimRewards':
        startStakingClaim({ stakingId: stakingId! });
        break;
    }

    handleContextMenuClose();
  });

  return {
    isContextMenuOpen,
    isContextMenuShown,
    contextMenuAnchor,
    items,
    isBackdropRendered: isPortrait && isContextMenuOpen,
    handleBeforeContextMenu,
    handleContextMenu,
    handleContextMenuClose,
    handleContextMenuHide,
    handleMenuItemSelect,
  };
}

export default useTokenContextMenu;
