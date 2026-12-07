import React, { memo } from '../../../../lib/teact/teact';
import { withGlobal } from '../../../../global';

import { IS_EXPLORER, IS_TELEGRAM_APP } from '../../../../config';
import {
  selectCurrentAccountId,
  selectHasPassword,
  selectIsCurrentAccountReadOnly,
} from '../../../../global/selectors';
import buildClassName from '../../../../util/buildClassName';

import AccountSelector from './AccountSelector';
import AppLockButton from './actionButtons/AppLockButton';
import BackButton from './actionButtons/BackButton';
import QrScannerButton from './actionButtons/QrScannerButton';
import ToggleFullscreenButton from './actionButtons/ToggleFullscreenButton';
import ToggleLayoutButton, { CAN_TOGGLE_APP_LAYOUT } from './actionButtons/ToggleLayoutButton';
import ToggleSensitiveDataButton from './actionButtons/ToggleSensitiveDataButton';

import styles from './Header.module.scss';

export const HEADER_HEIGHT_REM = 3;

interface StateProps {
  isViewMode: boolean;
  isAppLockEnabled: boolean;
  isSensitiveDataHidden: boolean;
  isFullscreen: boolean;
  isTemporaryAccount: boolean;
}

function Header({
  isViewMode,
  isAppLockEnabled,
  isSensitiveDataHidden,
  isFullscreen,
  isTemporaryAccount,
}: StateProps) {
  return (
    <div className={styles.header}>
      <div className={styles.actions}>
        {isTemporaryAccount && <BackButton isIconOnly />}
        {!IS_EXPLORER && <ToggleSensitiveDataButton isSensitiveDataHidden={isSensitiveDataHidden} />}
        {isAppLockEnabled && <AppLockButton />}
      </div>
      <AccountSelector />
      <div className={buildClassName(styles.actions, styles.actionsEnd)}>
        <QrScannerButton isViewMode={isViewMode} />
        {IS_TELEGRAM_APP && <ToggleFullscreenButton isFullscreen={isFullscreen} />}
        {CAN_TOGGLE_APP_LAYOUT && <ToggleLayoutButton />}
      </div>
    </div>
  );
}

export default memo(withGlobal(
  (global): StateProps => {
    const {
      isFullscreen,
      currentTemporaryViewAccountId,
      settings: {
        isAppLockEnabled,
        isSensitiveDataHidden,
      },
    } = global;

    return {
      isViewMode: selectIsCurrentAccountReadOnly(global),
      isAppLockEnabled: Boolean(isAppLockEnabled && selectHasPassword(global)),
      isSensitiveDataHidden: Boolean(isSensitiveDataHidden),
      isFullscreen: Boolean(isFullscreen),
      isTemporaryAccount: !IS_EXPLORER && Boolean(currentTemporaryViewAccountId),
    };
  },
  (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
)(Header));
