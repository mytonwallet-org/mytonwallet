import React, { type ElementRef, memo } from '../../../../lib/teact/teact';
import { getActions } from '../../../../global';

import type { StakingStateStatus } from '../../../../util/staking';

import buildClassName from '../../../../util/buildClassName';
import getTestId from '../../../../util/getTestId';
import { vibrate } from '../../../../util/haptics';
import {
  handleSendMenuItemClick, SEND_CONTEXT_MENU_ITEMS, SEND_CONTEXT_MENU_ITEMS_WITHOUT_SELL,
} from './helpers/sendMenu';
import { STAKING_TAB_TEXT_VARIANTS } from './helpers/stakingLabels';

import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import Button from '../../../ui/Button';
import WithContextMenu from '../../../ui/WithContextMenu';

import styles from './PortraitActions.module.scss';

interface OwnProps {
  isTestnet?: boolean;
  isReadOnly?: boolean;
  isLedger?: boolean;
  stakingStatus: StakingStateStatus;
  isSwapDisabled?: boolean;
  isStakingDisabled?: boolean;
  isOnRampDisabled?: boolean;
  isOffRampDisabled?: boolean;
  containerRef: ElementRef<HTMLDivElement>;
  onEarnClick: NoneToVoidFunction;
}

function PortraitActions({
  isTestnet,
  isReadOnly,
  stakingStatus,
  isStakingDisabled,
  isSwapDisabled,
  isOnRampDisabled,
  isOffRampDisabled,
  containerRef,
  onEarnClick,
}: OwnProps) {
  const {
    startTransfer, startSwap, openReceiveModal,
  } = getActions();

  const lang = useLang();

  const isOnRampAllowed = !isTestnet && !isOnRampDisabled;
  const addBuyButtonName = !isSwapDisabled || isOnRampAllowed
    ? lang('Fund')
    : lang('Add');
  const sendButtonName = isOffRampDisabled || lang.code !== 'en'
    ? lang('Send')
    : <span className={styles.name}>{lang('Send')}<span className={styles.divider}>/</span>{lang('Sell')}</span>;

  const handleStartSwap = useLastCallback(() => {
    vibrate();

    startSwap();
  });

  const handleStartTransfer = useLastCallback(() => {
    vibrate();

    startTransfer();
  });

  const handleAddBuyClick = useLastCallback(() => {
    vibrate();

    openReceiveModal();
  });

  const handleEarnClick = useLastCallback(() => {
    vibrate();

    onEarnClick();
  });

  return (
    <div className={styles.container}>
      <div className={styles.buttons}>
        <Button
          isSimple
          className={styles.button}
          testId={getTestId('header_action_fund')}
          onClick={handleAddBuyClick}
        >
          <i className={buildClassName(styles.buttonIcon, 'icon-action-add')} aria-hidden />
          {addBuyButtonName}
        </Button>
        {!isReadOnly && (
          <>
            <WithContextMenu
              rootRef={containerRef}
              items={isOffRampDisabled ? SEND_CONTEXT_MENU_ITEMS_WITHOUT_SELL : SEND_CONTEXT_MENU_ITEMS}
              withBackdrop
              menuClassName={styles.menu}
              onItemClick={handleSendMenuItemClick}
            >
              {(buttonProps, isMenuOpen) => (
                <Button
                  {...buttonProps}
                  isSimple
                  className={buildClassName(styles.button, isMenuOpen && styles.buttonActive)}
                  testId={getTestId('header_action_send')}
                  onClick={handleStartTransfer}
                  ref={buttonProps.ref as ElementRef<HTMLButtonElement>}
                >
                  <i className={buildClassName(styles.buttonIcon, 'icon-action-send')} aria-hidden />
                  {sendButtonName}
                </Button>
              )}
            </WithContextMenu>
            {!isSwapDisabled && (
              <Button
                isSimple
                className={styles.button}
                testId={getTestId('header_action_swap')}
                onClick={handleStartSwap}
              >
                <i className={buildClassName(styles.buttonIcon, 'icon-action-swap')} aria-hidden />
                {lang('Trade')}
              </Button>
            )}
            {!isStakingDisabled && (
              <Button
                isSimple
                className={buildClassName(styles.button, stakingStatus !== 'inactive' && styles.button_purple)}
                testId={getTestId('header_action_earn')}
                onClick={handleEarnClick}
              >
                <i className={buildClassName(styles.buttonIcon, 'icon-action-earn')} aria-hidden />
                {lang(STAKING_TAB_TEXT_VARIANTS[stakingStatus])}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default memo(PortraitActions);
