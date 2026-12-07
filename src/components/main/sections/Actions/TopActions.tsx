import React, { memo, useRef } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import type { ApiChain } from '../../../../api/types';
import type { Theme } from '../../../../global/types';
import type { StakingStateStatus } from '../../../../util/staking';

import { ANIMATED_STICKER_ICON_PX, ANIMATED_STICKER_ICON_SPEED } from '../../../../config';
import {
  selectAccountStakingState,
  selectAccountStakingStateForToken,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountTokenBalance,
  selectDefaultOffRampChain,
  selectDefaultOnRampChain,
  selectHasAccountAddresses,
  selectIsCurrentAccountReadOnly,
  selectIsOffRampAllowed,
  selectIsStakingDisabled,
  selectIsSwapDisabled,
} from '../../../../global/selectors';
import { ACCENT_COLORS } from '../../../../util/accentColor/constants';
import buildClassName from '../../../../util/buildClassName';
import { getIsSupportedChain } from '../../../../util/chain';
import getTestId from '../../../../util/getTestId';
import { vibrate } from '../../../../util/haptics';
import { getIsActiveStakingState, getIsNewStakeAllowed, getStakingStateStatus } from '../../../../util/staking';
import { SWIPE_DISABLED_CLASS_NAME } from '../../../../util/swipeController';
import { getChainByTokenId } from '../../../../util/tokens';
import { IS_TOUCH_ENV } from '../../../../util/windowEnvironment';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';
import { STAKING_TAB_TEXT_VARIANTS } from './helpers/stakingLabels';

import useAppTheme from '../../../../hooks/useAppTheme';
import useFlag from '../../../../hooks/useFlag';
import useHorizontalScroll from '../../../../hooks/useHorizontalScroll';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';

import styles from './TopActions.module.scss';

interface ActionButtonProps {
  label: string;
  className?: string;
  tgsUrl: string;
  previewUrl: string;
  accentColor?: string;
  testId?: string;
  onClick: NoneToVoidFunction;
}

interface OwnProps {
  /** Not taken from the global state, so a screen fading out keeps its own actions */
  tokenId?: string;
  isActive?: boolean;
  className?: string;
}

interface StateProps {
  isViewMode: boolean;
  hasAddresses: boolean;
  isSwapDisabled?: boolean;
  isEarnHidden: boolean;
  isOnRampDisabled?: boolean;
  isOffRampDisabled?: boolean;
  onRampChain?: ApiChain;
  receiveChain?: ApiChain;
  /** Set on a token screen whose token can be bought and sold through the swap */
  tradeTokenId?: string;
  hasTradeTokenBalance?: boolean;
  stakingStatus: StakingStateStatus;
  theme: Theme;
  accentColorIndex?: number;
}

function TopActions({
  tokenId,
  isViewMode,
  hasAddresses,
  isSwapDisabled,
  isEarnHidden,
  isOnRampDisabled,
  isOffRampDisabled,
  onRampChain,
  receiveChain,
  tradeTokenId,
  hasTradeTokenBalance,
  stakingStatus,
  theme,
  accentColorIndex,
  className,
  isActive,
}: OwnProps & StateProps) {
  const {
    startTransfer,
    startSwap,
    startTokenSwap,
    startTokenTrade,
    openReceiveModal,
    openOnRampWidgetModal,
    openOffRampWidgetModal,
    openStakingInfoOrStart,
  } = getActions();

  const lang = useLang();
  const appTheme = useAppTheme(theme);
  const stickerPaths = ANIMATED_STICKERS_PATHS[appTheme];
  const accentColor = accentColorIndex !== undefined ? ACCENT_COLORS[appTheme][accentColorIndex] : undefined;

  const containerRef = useRef<HTMLDivElement>();
  useHorizontalScroll({ containerRef, shouldPreventDefault: true });

  const isBuyShown = Boolean(tradeTokenId) || !isOnRampDisabled;
  const isSellShown = tradeTokenId ? hasTradeTokenBalance : !isOffRampDisabled;

  const handleBuyClick = useLastCallback(() => {
    if (tradeTokenId) {
      vibrate();
      startTokenTrade({ tokenId: tradeTokenId, direction: 'buy' });
      return;
    }

    if (!onRampChain) return;

    vibrate();
    openOnRampWidgetModal({ chain: onRampChain });
  });

  const handleDepositClick = useLastCallback(() => {
    vibrate();
    openReceiveModal(receiveChain ? { chain: receiveChain } : undefined);
  });

  const handleTradeClick = useLastCallback(() => {
    vibrate();
    if (tradeTokenId) {
      startTokenSwap({ tokenId: tradeTokenId });
    } else {
      startSwap();
    }
  });

  const handleEarnClick = useLastCallback(() => {
    vibrate();
    openStakingInfoOrStart();
  });

  const handleSellClick = useLastCallback(() => {
    vibrate();

    if (tradeTokenId) {
      startTokenTrade({ tokenId: tradeTokenId, direction: 'sell' });
    } else {
      openOffRampWidgetModal();
    }
  });

  const handleSendClick = useLastCallback(() => {
    vibrate();
    startTransfer();
  });

  // Home shares its action ids with the portrait header, a token screen has its own
  function getActionTestId(homeId?: string, tokenScreenId?: string) {
    const id = tokenId ? tokenScreenId : homeId;

    return isActive && id ? getTestId(id) : undefined;
  }

  const depositButton = (
    <ActionButton
      label={lang('Fund')}
      tgsUrl={stickerPaths.iconAdd}
      previewUrl={stickerPaths.preview.iconAdd}
      accentColor={accentColor}
      testId={getActionTestId('header_action_fund', 'token_receive')}
      onClick={handleDepositClick}
    />
  );

  if (isViewMode) {
    if (!hasAddresses) return undefined;

    return (
      <div className={buildClassName(styles.root, SWIPE_DISABLED_CLASS_NAME, className)}>{depositButton}</div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={buildClassName(styles.root, 'no-scrollbar', SWIPE_DISABLED_CLASS_NAME, className)}
    >
      {isBuyShown && (
        <ActionButton
          label={lang('Buy')}
          tgsUrl={stickerPaths.iconBuy}
          previewUrl={stickerPaths.preview.iconBuy}
          accentColor={accentColor}
          testId={getActionTestId(undefined, 'token_buy')}
          onClick={handleBuyClick}
        />
      )}
      {isSellShown && (
        <ActionButton
          label={lang('Sell')}
          tgsUrl={stickerPaths.iconSell}
          previewUrl={stickerPaths.preview.iconSell}
          accentColor={accentColor}
          onClick={handleSellClick}
        />
      )}
      {depositButton}
      <ActionButton
        label={lang('Send')}
        tgsUrl={stickerPaths.iconSend}
        previewUrl={stickerPaths.preview.iconSend}
        accentColor={accentColor}
        testId={getActionTestId('header_action_send', 'token_send')}
        onClick={handleSendClick}
      />
      {!isSwapDisabled && (
        <ActionButton
          label={lang('Trade')}
          tgsUrl={stickerPaths.iconSwap}
          previewUrl={stickerPaths.preview.iconSwap}
          accentColor={accentColor}
          testId={getActionTestId('header_action_swap', 'token_swap')}
          onClick={handleTradeClick}
        />
      )}
      {!isEarnHidden && (
        <ActionButton
          label={lang(STAKING_TAB_TEXT_VARIANTS[stakingStatus])}
          className={stakingStatus !== 'inactive' ? styles.button_purple : undefined}
          tgsUrl={stickerPaths[stakingStatus !== 'inactive' ? 'iconEarnPurple' : 'iconEarn']}
          previewUrl={stickerPaths.preview[stakingStatus !== 'inactive' ? 'iconEarnPurple' : 'iconEarn']}
          accentColor={stakingStatus === 'inactive' ? accentColor : undefined}
          testId={getActionTestId('header_action_earn', 'token_earn')}
          onClick={handleEarnClick}
        />
      )}
    </div>
  );
}

export default memo(
  withGlobal<OwnProps>(
    (global, { tokenId }): StateProps => {
      const accountId = selectCurrentAccountId(global);
      const stakingState = accountId ? selectAccountStakingState(global, accountId) : undefined;
      const tokenChain = tokenId ? getChainByTokenId(tokenId) : undefined;
      const receiveChain = getIsSupportedChain(tokenChain) ? tokenChain : undefined;
      const tokenStakingState = accountId && tokenId !== undefined
        ? selectAccountStakingStateForToken(global, accountId, tokenId)
        : undefined;
      const isEarnHidden = selectIsStakingDisabled(global)
        || (tokenId !== undefined && !tokenStakingState)
        || Boolean(
          tokenStakingState
          && !getIsNewStakeAllowed(tokenId)
          && !getIsActiveStakingState(tokenStakingState),
        );

      // Neither button carries a chain of its own, so each is answered for the very chain its click will open
      const onRampChain = selectDefaultOnRampChain(global);
      const isSwapDisabled = selectIsSwapDisabled(global);

      // On a token screen, Buy and Sell trade that token; LP tokens and tokens the swap does not know stay with the card widgets
      const canTradeToken = tokenId !== undefined
        && !isSwapDisabled
        && global.tokenInfo.byTokenId[tokenId]?.type !== 'lp_token'
        && Boolean(global.swapTokenInfo.byTokenId[tokenId]);
      const tradeTokenId = canTradeToken ? tokenId : undefined;

      return {
        isViewMode: selectIsCurrentAccountReadOnly(global),
        hasAddresses: accountId ? selectHasAccountAddresses(global, accountId) : false,
        isSwapDisabled,
        isEarnHidden,
        isOnRampDisabled: !onRampChain,
        isOffRampDisabled: !selectIsOffRampAllowed(global, selectDefaultOffRampChain(global)),
        onRampChain,
        receiveChain,
        tradeTokenId,
        hasTradeTokenBalance: tradeTokenId
          ? selectCurrentAccountTokenBalance(global, tradeTokenId) > 0n
          : undefined,
        stakingStatus: stakingState ? getStakingStateStatus(stakingState) : 'inactive',
        theme: global.settings.theme,
        accentColorIndex: selectCurrentAccountSettings(global)?.accentColorIndex,
      };
    },
    (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
  )(TopActions),
);

function ActionButtonInternal({
  label, className, tgsUrl, previewUrl, accentColor, testId, onClick,
}: ActionButtonProps) {
  const [isAnimating, play, stop] = useFlag();

  const handleClick = useLastCallback(() => {
    if (IS_TOUCH_ENV) {
      play();
    }
    onClick();
  });

  return (
    <Button
      isSimple
      className={buildClassName(styles.button, className)}
      testId={testId}
      onClick={handleClick}
      onMouseEnter={!IS_TOUCH_ENV ? play : undefined}
    >
      <AnimatedIconWithPreview
        play={isAnimating}
        size={ANIMATED_STICKER_ICON_PX}
        speed={ANIMATED_STICKER_ICON_SPEED}
        className={styles.icon}
        color={accentColor}
        nonInteractive
        forceOnHeavyAnimation
        tgsUrl={tgsUrl}
        previewUrl={previewUrl}
        onEnded={stop}
      />
      <span className={styles.label}>{label}</span>
    </Button>
  );
}

const ActionButton = memo(ActionButtonInternal);
